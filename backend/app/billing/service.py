"""Regras de cobrança dos planos.

- Período: começa no vencimento atual do plano (renovação sem buraco) ou hoje, se a empresa não tem
  vencimento ou já está bloqueada; dura 1 mês (MENSAL) ou 12 meses (ANUAL). Vencimento da fatura = início.
- Uma fatura em aberto por empresa por vez. Faturas nunca são excluídas (cancelamento guarda o motivo).
- Pagamento confirmado (webhook ou baixa manual) estende plan_expires_on até o fim do período pago.
- Rotina periódica gera a fatura do próximo período INVOICE_ADVANCE_DAYS antes do vencimento.
"""
from __future__ import annotations

import calendar
import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Optional

from prisma import Json
from prisma.errors import UniqueViolationError

from ..audit import audit
from ..config import settings
from ..db import db
from ..deps import http_error
from ..tenancy import access_cutoff
from ..serializers import iso as iso_or_none
from ..utils import as_date, date_to_db, money, now_utc, today
from .base import METHODS, ChargeRequest, Customer, WebhookEvent
from .providers import get_billing_provider

log = logging.getLogger("cuidaimed.billing")

METHOD_LABEL = {"PIX": "PIX", "BOLETO": "Boleto", "CARTAO_CREDITO": "Cartão de crédito", "CARTAO_DEBITO": "Cartão de débito", "MANUAL": "Baixa manual"}


def add_months(d: date, months: int) -> date:
    y, m = divmod(d.month - 1 + months, 12)
    year, month = d.year + y, m + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def price_for(plan, cycle: str) -> Optional[Decimal]:
    return plan.annual_price if cycle == "ANUAL" else plan.monthly_price


def next_period(account, cycle: str) -> tuple[date, date]:
    exp = as_date(account.plan_expires_on)
    start = exp if exp and exp >= access_cutoff() else today()
    return start, add_months(start, 12 if cycle == "ANUAL" else 1)


def invoice_out(inv, with_account: bool = False) -> dict[str, Any]:
    out = {
        "id": inv.id,
        "number": inv.number,
        "plan_name": inv.plan_name,
        "cycle": str(inv.cycle),
        "period_start": as_date(inv.period_start).isoformat(),
        "period_end": as_date(inv.period_end).isoformat(),
        "amount": money(inv.amount),
        "due_date": as_date(inv.due_date).isoformat(),
        "status": str(inv.status),
        "overdue": str(inv.status) == "ABERTA" and as_date(inv.due_date) < today(),
        "payment_method": str(inv.payment_method) if inv.payment_method else None,
        "checkout_url": inv.checkout_url if str(inv.status) == "ABERTA" else None,
        "pix_code": inv.pix_code if str(inv.status) == "ABERTA" else None,
        "boleto_line": inv.boleto_line if str(inv.status) == "ABERTA" else None,
        "charge_expires_at": iso_or_none(inv.charge_expires_at),
        "paid_at": iso_or_none(inv.paid_at),
        "paid_amount": money(inv.paid_amount),
        "canceled_reason": inv.canceled_reason,
        "provider": inv.provider,
        "created_at": iso_or_none(inv.created_at),
    }
    if with_account and getattr(inv, "account", None):
        out["account"] = {"id": inv.account.id, "name": inv.account.name}
    return out


async def open_invoice(account_id: str):
    return await db.invoice.find_first(where={"account_id": account_id, "status": "ABERTA"})


async def generate_invoice(account_id: str, *, actor_id: Optional[str] = None, actor_name: Optional[str] = None, ip: Optional[str] = None):
    account = await db.account.find_unique(where={"id": account_id}, include={"plan": True})
    if not account:
        raise http_error(404, "Empresa não encontrada")
    if not account.active:
        raise http_error(422, "Empresa suspensa: reative antes de gerar faturas")
    if not account.plan:
        raise http_error(422, "A empresa não tem plano contratado")
    cycle = str(account.billing_cycle)
    amount = price_for(account.plan, cycle)
    if amount is None or amount <= 0:
        raise http_error(422, f"O plano {account.plan.name} não tem preço {'anual' if cycle == 'ANUAL' else 'mensal'} definido")
    if await open_invoice(account_id):
        raise http_error(409, "Já existe uma fatura em aberto para esta empresa")
    start, end = next_period(account, cycle)
    try:
        inv = await db.invoice.create(
            data={
                "account_id": account_id,
                "plan_id": account.plan.id,
                "plan_name": account.plan.name,
                "cycle": cycle,
                "period_start": date_to_db(start),
                "period_end": date_to_db(end),
                "amount": amount,
                "due_date": date_to_db(start),
            }
        )
    except UniqueViolationError:
        raise http_error(409, "Já existe uma fatura para este período")
    await audit(None, "GERAR_FATURA", "Invoice", inv.id, {"account_id": account_id, "amount": str(amount), "period_start": start.isoformat()},
                user_id=actor_id, user_name=actor_name or "Rotina de cobrança", ip=ip)
    return inv


async def checkout(invoice, method: str, *, actor_id: str, actor_name: str, ip: Optional[str]):
    """Gera (ou reaproveita) a cobrança da fatura no meio escolhido."""
    if method not in METHODS:
        raise http_error(422, "Forma de pagamento inválida")
    if str(invoice.status) != "ABERTA":
        raise http_error(409, "Esta fatura não está em aberto")
    reusable = (
        invoice.provider_charge_id
        and invoice.provider == settings.billing_provider
        and str(invoice.payment_method) == method
        and (invoice.charge_expires_at is None or invoice.charge_expires_at > now_utc())
    )
    if reusable:
        return invoice
    provider = get_billing_provider()
    if invoice.provider_charge_id and invoice.provider == provider.name:
        try:
            await provider.cancel_charge(invoice.provider_charge_id)
        except Exception:  # noqa: BLE001 - a cobrança antiga pode já ter expirado no gateway
            log.warning("Falha ao cancelar cobrança anterior %s", invoice.provider_charge_id)
    account = await db.account.find_unique(where={"id": invoice.account_id})
    customer_ref = await provider.ensure_customer(
        Customer(account.id, account.name, account.legal_name, account.cnpj, account.billing_email or account.email, account.gateway_customer_id)
    )
    if customer_ref != account.gateway_customer_id:
        await db.account.update(where={"id": account.id}, data={"gateway_customer_id": customer_ref})
    result = await provider.create_charge(
        ChargeRequest(
            invoice_id=invoice.id,
            invoice_number=invoice.number,
            description=f"CuidaiMed - plano {invoice.plan_name} ({as_date(invoice.period_start):%d/%m/%Y} a {as_date(invoice.period_end):%d/%m/%Y})",
            amount=invoice.amount,
            due_date=max(as_date(invoice.due_date), today()),
            method=method,
            customer_ref=customer_ref,
        )
    )
    inv = await db.invoice.update(
        where={"id": invoice.id},
        data={
            "provider": provider.name,
            "provider_charge_id": result.provider_charge_id,
            "payment_method": method,
            "checkout_url": result.checkout_url,
            "pix_code": result.pix_code,
            "boleto_line": result.boleto_line,
            "charge_expires_at": result.expires_at,
        },
    )
    await audit(None, "GERAR_COBRANCA", "Invoice", inv.id, {"method": method, "provider": provider.name},
                user_id=actor_id, user_name=actor_name, ip=ip)
    return inv


async def _confirm_payment(invoice, *, amount: Decimal, paid_at: datetime, method: str, actor: str, actor_id: Optional[str] = None, ip: Optional[str] = None):
    inv = await db.invoice.update(
        where={"id": invoice.id},
        data={"status": "PAGA", "paid_at": paid_at, "paid_amount": amount, "payment_method": method},
    )
    account = await db.account.find_unique(where={"id": invoice.account_id})
    current = as_date(account.plan_expires_on)
    new_exp = as_date(invoice.period_end)
    if not current or new_exp > current:
        await db.account.update(where={"id": account.id}, data={"plan_expires_on": date_to_db(new_exp)})
    await audit(None, "PAGAMENTO_CONFIRMADO", "Invoice", inv.id,
                {"account_id": account.id, "amount": str(amount), "method": method, "plan_expires_on": new_exp.isoformat()},
                user_id=actor_id, user_name=actor, ip=ip)
    return inv


async def apply_webhook(provider_name: str, event: WebhookEvent) -> str:
    """Processa a notificação do gateway. Idempotente: o mesmo event_id é ignorado na segunda vez."""
    invoice = await db.invoice.find_unique(where={"provider_charge_id": event.provider_charge_id})
    try:
        await db.billingevent.create(
            data={
                "provider": provider_name,
                "event_id": event.event_id,
                "invoice_id": invoice.id if invoice else None,
                "type": event.type,
                "payload": Json(event.raw or {}),
            }
        )
    except UniqueViolationError:
        return "duplicado"
    if not invoice:
        log.warning("Webhook %s para cobrança desconhecida %s", event.event_id, event.provider_charge_id)
        return "cobranca_desconhecida"
    if invoice.provider and invoice.provider != provider_name:
        log.warning("Webhook %s do provedor %s para cobrança do provedor %s", event.event_id, provider_name, invoice.provider)
        return "provedor_divergente"
    if event.type == "PAGO" and str(invoice.status) != "PAGA":
        paid = event.paid_amount if event.paid_amount is not None else invoice.amount
        if str(invoice.status) != "ABERTA" or paid < invoice.amount:
            # Pagamento parcial ou de fatura cancelada: não libera acesso; fica registrado para conferência.
            log.warning("Webhook %s: pagamento de %s não confirmado (fatura %s, status %s, valor %s)",
                        event.event_id, paid, invoice.id, invoice.status, invoice.amount)
            return "pendente_conferencia"
        await _confirm_payment(
            invoice,
            amount=paid,
            paid_at=event.paid_at or now_utc(),
            method=event.method if event.method in METHODS else str(invoice.payment_method or "PIX"),
            actor=f"Gateway ({provider_name})",
        )
        return "pago"
    return "registrado"


async def mark_paid_manually(invoice, *, note: str, paid_at: Optional[datetime], actor_id: str, actor_name: str, ip: Optional[str]):
    if str(invoice.status) != "ABERTA":
        raise http_error(409, "Somente faturas em aberto podem receber baixa manual")
    inv = await _confirm_payment(invoice, amount=invoice.amount, paid_at=paid_at or now_utc(), method="MANUAL",
                                 actor=actor_name, actor_id=actor_id, ip=ip)
    await audit(None, "BAIXA_MANUAL", "Invoice", inv.id, {"note": note}, user_id=actor_id, user_name=actor_name, ip=ip)
    return inv


async def cancel_invoice(invoice, *, reason: str, actor_id: str, actor_name: str, ip: Optional[str]):
    if str(invoice.status) != "ABERTA":
        raise http_error(409, "Somente faturas em aberto podem ser canceladas")
    if invoice.provider_charge_id and invoice.provider:
        try:
            await get_billing_provider(invoice.provider).cancel_charge(invoice.provider_charge_id)
        except Exception:  # noqa: BLE001
            log.warning("Falha ao cancelar cobrança %s no gateway", invoice.provider_charge_id)
    inv = await db.invoice.update(where={"id": invoice.id}, data={"status": "CANCELADA", "canceled_reason": reason})
    await audit(None, "CANCELAR_FATURA", "Invoice", inv.id, {"reason": reason}, user_id=actor_id, user_name=actor_name, ip=ip)
    return inv


async def run_billing_cycle() -> int:
    """Gera as faturas que vencem nos próximos INVOICE_ADVANCE_DAYS. Seguro para rodar várias vezes."""
    limit = date_to_db(today() + timedelta(days=settings.invoice_advance_days))
    accounts = await db.account.find_many(
        where={"active": True, "plan_id": {"not": None}, "plan_expires_on": {"lte": limit}},
        include={"plan": True},
    )
    created = 0
    for acc in accounts:
        if await open_invoice(acc.id):
            continue
        amount = price_for(acc.plan, str(acc.billing_cycle))
        if amount is None or amount <= 0:
            continue
        try:
            await generate_invoice(acc.id)
            created += 1
        except Exception as exc:  # noqa: BLE001 - uma empresa com problema não interrompe as demais
            log.warning("Fatura não gerada para %s: %s", acc.id, getattr(exc, "detail", exc))
    return created
