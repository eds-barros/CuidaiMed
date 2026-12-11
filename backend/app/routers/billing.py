"""Assinatura da empresa cliente: faturas e pagamento (gestor), webhook do gateway e checkout simulado.

Estas rotas não dependem de clínica (X-Clinic-Id): ficam acessíveis ao gestor mesmo com o plano
vencido e o acesso às filiais bloqueado, para que ele consiga regularizar o pagamento.
Empresa SUSPENSA pela plataforma não acessa (suspensão é decisão manual do suporte).
"""
from __future__ import annotations

import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from ..audit import audit
from ..billing import service as billing
from ..billing.base import METHODS, InvalidWebhook
from ..billing.providers import SIGNATURE_HEADER, get_billing_provider, sign_payload
from ..config import settings
from ..db import db
from ..deps import AuthUser, client_ip, current_user, http_error, not_found
from ..tenancy import block_date, plan_status
from ..utils import as_date, money, now_utc

router = APIRouter(prefix="/billing", tags=["Assinatura e cobrança"])


async def _managed_account(account_id: str, user: AuthUser):
    """O usuário precisa ser GESTOR (vínculo ativo, filial ativa) de alguma filial da empresa."""
    m = await db.membership.find_first(
        where={"user_id": user.id, "active": True, "roles": {"has": "GESTOR"}, "clinic": {"is": {"active": True, "account_id": account_id}}}
    )
    if not m:
        raise not_found("Empresa")
    account = await db.account.find_unique(where={"id": account_id}, include={"plan": True})
    if not account.active:
        raise http_error(403, "O acesso da sua empresa está suspenso. Entre em contato com o suporte da plataforma.")
    return account


def _account_billing_out(acc) -> dict:
    bd = block_date(acc)
    return {
        "id": acc.id,
        "name": acc.name,
        "plan": {
            "name": acc.plan.name,
            "monthly_price": money(acc.plan.monthly_price),
            "annual_price": money(acc.plan.annual_price),
            "max_clinics": acc.plan.max_clinics,
            "max_users": acc.plan.max_users,
        } if acc.plan else None,
        "billing_cycle": str(acc.billing_cycle),
        "plan_expires_on": as_date(acc.plan_expires_on).isoformat() if acc.plan_expires_on else None,
        "plan_status": plan_status(acc),
        "block_on": bd.isoformat() if bd else None,
        "grace_days": settings.plan_grace_days,
        "methods": list(METHODS),
        "simulated": get_billing_provider().simulated,
    }


@router.get("/accounts")
async def my_accounts(user: AuthUser = Depends(current_user)):
    """Empresas em que o usuário é gestor (para o seletor da tela de assinatura)."""
    rows = await db.membership.find_many(
        where={"user_id": user.id, "active": True, "roles": {"has": "GESTOR"}, "clinic": {"is": {"active": True}}},
        include={"clinic": {"include": {"account": {"include": {"plan": True}}}}},
    )
    seen: dict[str, dict] = {}
    for m in rows:
        acc = m.clinic.account
        if acc.active and acc.id not in seen:
            seen[acc.id] = _account_billing_out(acc)
    return list(seen.values())


@router.get("/accounts/{account_id}")
async def account_billing(account_id: str, user: AuthUser = Depends(current_user)):
    acc = await _managed_account(account_id, user)
    invoices = await db.invoice.find_many(where={"account_id": account_id}, order=[{"due_date": "desc"}, {"number": "desc"}], take=36)
    return {**_account_billing_out(acc), "invoices": [billing.invoice_out(i) for i in invoices]}


class CycleIn(BaseModel):
    cycle: Literal["MENSAL", "ANUAL"]


@router.put("/accounts/{account_id}/cycle")
async def change_cycle(account_id: str, body: CycleIn, request: Request, user: AuthUser = Depends(current_user)):
    """Vale para as próximas faturas; a fatura em aberto (se houver) não muda."""
    acc = await _managed_account(account_id, user)
    if not acc.plan:
        raise http_error(422, "A empresa não tem plano contratado")
    if billing.price_for(acc.plan, body.cycle) is None:
        raise http_error(422, f"O plano {acc.plan.name} não tem preço {'anual' if body.cycle == 'ANUAL' else 'mensal'}")
    await db.account.update(where={"id": account_id}, data={"billing_cycle": body.cycle})
    await audit(None, "ALTERAR_CICLO_COBRANCA", "Account", account_id, {"cycle": body.cycle}, user_id=user.id, user_name=user.name, ip=client_ip(request))
    return _account_billing_out(await db.account.find_unique(where={"id": account_id}, include={"plan": True}))


@router.post("/accounts/{account_id}/invoices", status_code=201)
async def request_invoice(account_id: str, request: Request, user: AuthUser = Depends(current_user)):
    """O gestor pode antecipar a fatura do próximo período (ex.: pagar antes do vencimento)."""
    await _managed_account(account_id, user)
    inv = await billing.generate_invoice(account_id, actor_id=user.id, actor_name=user.name, ip=client_ip(request))
    return billing.invoice_out(inv)


class CheckoutIn(BaseModel):
    method: Literal["PIX", "BOLETO", "CARTAO_CREDITO", "CARTAO_DEBITO"]


@router.post("/invoices/{invoice_id}/checkout")
async def pay_invoice(invoice_id: str, body: CheckoutIn, request: Request, user: AuthUser = Depends(current_user)):
    inv = await db.invoice.find_unique(where={"id": invoice_id})
    if not inv:
        raise not_found("Fatura")
    await _managed_account(inv.account_id, user)
    inv = await billing.checkout(inv, body.method, actor_id=user.id, actor_name=user.name, ip=client_ip(request))
    return billing.invoice_out(inv)


@router.post("/webhook/{provider}")
async def webhook(provider: str, request: Request):
    """Notificação do gateway. Sem autenticação de usuário: a autenticidade vem da assinatura do gateway."""
    if provider != settings.billing_provider:
        raise not_found("Gateway")
    body = await request.body()
    try:
        event = get_billing_provider(provider).parse_webhook({k.lower(): v for k, v in request.headers.items()}, body)
    except InvalidWebhook:
        raise http_error(401, "Notificação inválida")
    return {"result": await billing.apply_webhook(provider, event)}


# ---------------------------------------------------------------- checkout simulado (somente desenvolvimento)

class SimulatedPayIn(BaseModel):
    outcome: Literal["PAGO", "FALHOU"] = "PAGO"


@router.get("/simulated/{charge_id}")
async def simulated_charge(charge_id: str, user: AuthUser = Depends(current_user)):
    """Dados mínimos para a página de checkout simulada (equivale à página do gateway)."""
    if not get_billing_provider().simulated or settings.is_production:
        raise not_found("Cobrança")
    inv = await db.invoice.find_unique(where={"provider_charge_id": charge_id}, include={"account": True})
    if not inv:
        raise not_found("Cobrança")
    await _managed_account(inv.account_id, user)
    return {
        "charge_id": charge_id, "company": inv.account.name, "number": inv.number, "amount": money(inv.amount),
        "method": str(inv.payment_method) if inv.payment_method else None, "status": str(inv.status), "pix_code": inv.pix_code,
        "boleto_line": inv.boleto_line,
    }


@router.post("/simulated/{charge_id}/pay")
async def simulated_pay(charge_id: str, body: SimulatedPayIn, user: AuthUser = Depends(current_user)):
    """Simula o gateway: monta e assina o webhook e o entrega pelo mesmo caminho de um gateway real."""
    provider = get_billing_provider()
    if not provider.simulated or settings.is_production:
        raise not_found("Cobrança")
    inv = await db.invoice.find_unique(where={"provider_charge_id": charge_id})
    if not inv:
        raise not_found("Cobrança")
    await _managed_account(inv.account_id, user)
    payload = json.dumps({
        "event_id": f"simevt_{uuid.uuid4().hex[:16]}", "type": body.outcome, "charge_id": charge_id,
        "amount": str(inv.amount) if body.outcome == "PAGO" else None, "paid_at": now_utc().isoformat() if body.outcome == "PAGO" else None,
        "method": str(inv.payment_method) if inv.payment_method else None,
    }).encode()
    event = provider.parse_webhook({SIGNATURE_HEADER: sign_payload(payload)}, payload)
    return {"result": await billing.apply_webhook(provider.name, event)}
