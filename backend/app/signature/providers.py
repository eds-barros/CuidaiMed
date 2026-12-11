"""Adaptadores de assinatura.

- SimulatedProvider: SOMENTE desenvolvimento/testes. Assina com HMAC-SHA256 usando SIGNATURE_SECRET.
  Não é ICP-Brasil. Bloqueado em produção (ver config.validate) e documentos impressos saem com
  a marca "ASSINATURA SIMULADA — SEM VALIDADE JURÍDICA".
- CloudIcpBrasilProvider: esqueleto para o provedor ICP-Brasil em nuvem ainda não escolhido.
"""
from __future__ import annotations

import base64
import hashlib
import hmac

from ..config import settings
from ..utils import now_utc
from .base import SignatureProvider, SignatureRequest, SignatureResult, SignatureState, Signer


class SimulatedProvider(SignatureProvider):
    name = "simulado"
    simulated = True

    def _key(self) -> bytes:
        secret = settings.signature_secret or settings.jwt_secret
        return hashlib.sha256(("cuidaimed-sign:" + secret).encode()).digest()

    def _sign(self, content_hash: str, signer: Signer) -> str:
        msg = f"{content_hash}|{signer.crm}|{signer.crm_uf}".encode()
        return base64.b64encode(hmac.new(self._key(), msg, hashlib.sha256).digest()).decode()

    async def sign(self, request: SignatureRequest) -> SignatureResult:
        return SignatureResult(
            state=SignatureState.COMPLETED,
            provider_ref=f"sim-{request.document_id}",
            signature=self._sign(request.content_hash, request.signer),
            certificate_subject=f"CN={request.signer.name}:CRM {request.signer.crm}/{request.signer.crm_uf} (SIMULADO - NAO ICP-Brasil)",
            signed_at=now_utc(),
        )

    async def status(self, provider_ref: str, request: SignatureRequest) -> SignatureResult:
        return await self.sign(request)

    async def verify(self, content_hash: str, signature: str, signer: Signer) -> bool:
        return hmac.compare_digest(self._sign(content_hash, signer), signature)


class CloudIcpBrasilProvider(SignatureProvider):  # pragma: no cover - depende do fornecedor
    """Ponto de extensão para o provedor ICP-Brasil em nuvem (PSC credenciado).

    Fluxo típico a implementar quando o fornecedor for escolhido:
      1. sign(): autenticar o médico no PSC (OAuth2 / PIN / OTP em `request.credential`), enviar o hash
         (ou o PDF para assinatura PAdES) e receber a assinatura ou um identificador de transação (PENDING).
      2. status(): consultar a transação até a conclusão.
      3. verify(): validar a cadeia do certificado ICP-Brasil e a assinatura (CMS/PAdES).
    Configure via variáveis de ambiente específicas do fornecedor.
    """

    name = "icp_nuvem"

    async def sign(self, request: SignatureRequest) -> SignatureResult:
        return SignatureResult(state=SignatureState.FAILED, error="Provedor ICP-Brasil em nuvem ainda não configurado")

    async def status(self, provider_ref: str, request: SignatureRequest) -> SignatureResult:
        return SignatureResult(state=SignatureState.FAILED, error="Provedor ICP-Brasil em nuvem ainda não configurado")

    async def verify(self, content_hash: str, signature: str, signer: Signer) -> bool:
        return False


_PROVIDERS: dict[str, type[SignatureProvider]] = {
    SimulatedProvider.name: SimulatedProvider,
    CloudIcpBrasilProvider.name: CloudIcpBrasilProvider,
}


def get_provider(name: str | None = None) -> SignatureProvider:
    key = name or settings.signature_provider
    try:
        return _PROVIDERS[key]()
    except KeyError as exc:
        raise RuntimeError(f"Provedor de assinatura desconhecido: {key}") from exc
