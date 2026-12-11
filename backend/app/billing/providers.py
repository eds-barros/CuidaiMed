"""Adaptadores de gateway.

- SimulatedBillingProvider: SOMENTE desenvolvimento/testes. Gera PIX/boleto fictícios e uma página de
  checkout simulada (/pagamento-simulado/<id>) onde o pagamento é "aprovado". Bloqueado em produção.
- GatewayProvider: esqueleto para o gateway a ser contratado (Asaas, Mercado Pago, Pagar.me, Stripe...).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Mapping

from ..config import settings
from .base import BillingProvider, ChargeRequest, ChargeResult, Customer, InvalidWebhook, WebhookEvent

SIGNATURE_HEADER = "x-billing-signature"


def _secret() -> bytes:
    return hashlib.sha256(("cuidaimed-billing:" + (settings.billing_webhook_secret or settings.jwt_secret)).encode()).digest()


def sign_payload(body: bytes) -> str:
    return hmac.new(_secret(), body, hashlib.sha256).hexdigest()


class SimulatedBillingProvider(BillingProvider):
    name = "simulado"
    simulated = True

    async def ensure_customer(self, customer: Customer) -> str:
        return customer.gateway_customer_id or f"simcus_{customer.account_id[:8]}"

    async def create_charge(self, request: ChargeRequest) -> ChargeResult:
        charge_id = f"simchg_{uuid.uuid4().hex[:16]}"
        valor = f"{request.amount:.2f}"
        result = ChargeResult(
            provider_charge_id=charge_id,
            checkout_url=f"{settings.public_app_url}/pagamento-simulado/{charge_id}",
            expires_at=datetime.now(timezone.utc) + timedelta(days=3),
        )
        if request.method == "PIX":
            result.pix_code = f"00020126SIMULADO-CUIDAIMED-FATURA{request.invoice_number}-VALOR{valor}-NAO-PAGAR6304"
            result.expires_at = datetime.now(timezone.utc) + timedelta(hours=24)
        elif request.method == "BOLETO":
            digits = f"{request.invoice_number:010d}{int(request.amount * 100):010d}"
            result.boleto_line = f"00190.00009 {digits[:5]}.{digits[5:10]} {digits[10:15]}.{digits[15:20]} 9 00000000000000 (SIMULADO)"
        return result

    async def cancel_charge(self, provider_charge_id: str) -> None:
        return None

    def parse_webhook(self, headers: Mapping[str, str], body: bytes) -> WebhookEvent:
        sig = headers.get(SIGNATURE_HEADER, "")
        if not sig or not hmac.compare_digest(sign_payload(body), sig):
            raise InvalidWebhook("assinatura inválida")
        try:
            data = json.loads(body)
            return WebhookEvent(
                event_id=str(data["event_id"]),
                type=str(data["type"]),
                provider_charge_id=str(data["charge_id"]),
                paid_amount=Decimal(str(data["amount"])) if data.get("amount") is not None else None,
                paid_at=datetime.fromisoformat(data["paid_at"]) if data.get("paid_at") else None,
                method=data.get("method"),
                raw=data,
            )
        except (KeyError, ValueError, TypeError) as exc:
            raise InvalidWebhook("conteúdo inválido") from exc


class GatewayProvider(BillingProvider):  # pragma: no cover - depende do gateway contratado
    """Ponto de extensão para o gateway real. Ao escolher o fornecedor:
      1. ensure_customer(): criar/atualizar o cliente (CNPJ, razão social, e-mail de cobrança).
      2. create_charge(): criar a cobrança no método escolhido (PIX dinâmico, boleto registrado, ou link
         de checkout hospedado para cartão de crédito/débito — o CuidaiMed nunca recebe dados de cartão).
      3. cancel_charge(): cancelar cobrança em aberto (ao cancelar a fatura).
      4. parse_webhook(): validar a assinatura/token do webhook do gateway e mapear os status para
         PAGO | FALHOU | CANCELADO | ESTORNADO.
    Credenciais via variáveis de ambiente do fornecedor; BILLING_WEBHOOK_SECRET para validar webhooks.
    """

    name = "gateway"

    async def ensure_customer(self, customer: Customer) -> str:
        raise NotImplementedError("Gateway de pagamento ainda não configurado")

    async def create_charge(self, request: ChargeRequest) -> ChargeResult:
        raise NotImplementedError("Gateway de pagamento ainda não configurado")

    async def cancel_charge(self, provider_charge_id: str) -> None:
        raise NotImplementedError("Gateway de pagamento ainda não configurado")

    def parse_webhook(self, headers: Mapping[str, str], body: bytes) -> WebhookEvent:
        raise InvalidWebhook("Gateway de pagamento ainda não configurado")


_PROVIDERS = {"simulado": SimulatedBillingProvider, "gateway": GatewayProvider}


def get_billing_provider(name: str | None = None) -> BillingProvider:
    key = name or settings.billing_provider
    if key not in _PROVIDERS:
        raise RuntimeError(f"BILLING_PROVIDER desconhecido: {key}")
    return _PROVIDERS[key]()
