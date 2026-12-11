"""Camada de integração isolada de assinatura digital (RN-52).

O restante do sistema só conhece `SignatureProvider`. Trocar o fornecedor ICP-Brasil em nuvem
significa escrever um novo adaptador e configurar SIGNATURE_PROVIDER — nada mais muda.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from enum import Enum
from typing import Optional


class SignatureState(str, Enum):
    COMPLETED = "COMPLETED"   # assinatura concluída
    PENDING = "PENDING"       # aguardando autorização do médico no app do provedor (fluxo em nuvem)
    FAILED = "FAILED"


@dataclass(frozen=True)
class Signer:
    user_id: str
    name: str
    crm: str
    crm_uf: str
    email: Optional[str] = None


@dataclass(frozen=True)
class SignatureRequest:
    document_id: str
    document_kind: str
    content_hash: str          # SHA-256 (hex) do conteúdo canônico
    content: bytes             # conteúdo canônico (JSON UTF-8)
    signer: Signer
    credential: Optional[str] = None  # PIN/OTP do certificado em nuvem, quando o provedor exigir


@dataclass(frozen=True)
class SignatureResult:
    state: SignatureState
    provider_ref: Optional[str] = None
    signature: Optional[str] = None            # assinatura (base64) ou envelope do provedor
    certificate_subject: Optional[str] = None
    signed_at: Optional[datetime] = None
    error: Optional[str] = None


class SignatureProvider(ABC):
    """Contrato que todo adaptador de assinatura deve cumprir."""

    name: str = "abstract"
    #: True apenas para o provedor de desenvolvimento: documentos saem marcados como sem validade jurídica.
    simulated: bool = False

    @abstractmethod
    async def sign(self, request: SignatureRequest) -> SignatureResult:
        """Solicita a assinatura. Pode concluir na hora ou devolver PENDING com provider_ref."""

    @abstractmethod
    async def status(self, provider_ref: str, request: SignatureRequest) -> SignatureResult:
        """Consulta uma solicitação pendente."""

    @abstractmethod
    async def verify(self, content_hash: str, signature: str, signer: Signer) -> bool:
        """Verifica a assinatura sobre o hash do conteúdo."""
