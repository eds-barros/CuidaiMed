"""Contrato do gateway de pagamento. Dados de cartão NUNCA passam pelo CuidaiMed:
cartão de crédito/débito é pago na página segura do gateway (checkout_url)."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Mapping, Optional

METHODS = ("PIX", "BOLETO", "CARTAO_CREDITO", "CARTAO_DEBITO")


@dataclass
class Customer:
    account_id: str
    name: str
    legal_name: Optional[str]
    cnpj: Optional[str]
    email: Optional[str]
    gateway_customer_id: Optional[str]


@dataclass
class ChargeRequest:
    invoice_id: str
    invoice_number: int
    description: str
    amount: Decimal
    due_date: date
    method: str  # PIX | BOLETO | CARTAO_CREDITO | CARTAO_DEBITO
    customer_ref: str


@dataclass
class ChargeResult:
    provider_charge_id: str
    checkout_url: Optional[str] = None
    pix_code: Optional[str] = None  # PIX copia e cola
    boleto_line: Optional[str] = None  # linha digitável
    expires_at: Optional[datetime] = None


@dataclass
class WebhookEvent:
    event_id: str
    type: str  # PAGO | FALHOU | CANCELADO | ESTORNADO
    provider_charge_id: str
    paid_amount: Optional[Decimal] = None
    paid_at: Optional[datetime] = None
    method: Optional[str] = None
    raw: Optional[dict] = None


class InvalidWebhook(Exception):
    """Assinatura/conteúdo do webhook inválido."""


class BillingProvider(ABC):
    name: str = "base"
    simulated: bool = False

    @abstractmethod
    async def ensure_customer(self, customer: Customer) -> str:
        """Cria (ou atualiza) o cliente no gateway e devolve o identificador dele."""

    @abstractmethod
    async def create_charge(self, request: ChargeRequest) -> ChargeResult:
        """Cria a cobrança da fatura no meio de pagamento escolhido."""

    @abstractmethod
    async def cancel_charge(self, provider_charge_id: str) -> None:
        """Cancela uma cobrança ainda não paga."""

    @abstractmethod
    def parse_webhook(self, headers: Mapping[str, str], body: bytes) -> WebhookEvent:
        """Valida a autenticidade da notificação e a converte; levanta InvalidWebhook se inválida."""
