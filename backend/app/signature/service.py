"""Orquestra a assinatura de receitas e documentos clínicos usando o provedor configurado."""
from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import dataclass
from typing import Any, Optional

from ..crypto import decrypt_json, decrypt_str, encrypt_json, encrypt_str
from ..db import db
from ..utils import access_code, now_utc, verification_code
from .base import SignatureRequest, SignatureResult, SignatureState, Signer
from .providers import get_provider


def canonical_bytes(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")


def content_hash(payload: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_bytes(payload)).hexdigest()


@dataclass
class SignOutcome:
    state: SignatureState
    signature_id: Optional[str] = None
    provider_ref: Optional[str] = None
    error: Optional[str] = None


def build_request(doc_id: str, kind: str, payload: dict[str, Any], signer: Signer, credential: str | None) -> SignatureRequest:
    return SignatureRequest(
        document_id=doc_id,
        document_kind=kind,
        content_hash=content_hash(payload),
        content=canonical_bytes(payload),
        signer=signer,
        credential=credential,
    )


async def _store(clinic_id: str, kind: str, doc_id: str, payload: dict, req: SignatureRequest, result: SignatureResult, provider) -> str:
    # Gera código de verificação único (colisão é improvável; repete se ocorrer).
    for _ in range(5):
        code = verification_code()
        if not await db.signaturerecord.find_unique(where={"verification_code": code}):
            break
    record = await db.signaturerecord.create(
        data={
            "clinic_id": clinic_id,
            "doc_kind": kind,
            "doc_id": doc_id,
            "verification_code": code,
            "access_code_enc": encrypt_str(access_code()),
            "content_hash": req.content_hash,
            "payload_enc": encrypt_json(payload),
            "signature": result.signature or "",
            "provider": provider.name,
            "provider_ref": result.provider_ref,
            "is_simulated": provider.simulated,
            "signer_name": req.signer.name,
            "signer_crm": req.signer.crm,
            "signer_crm_uf": req.signer.crm_uf,
            "certificate_subject": result.certificate_subject,
            "signed_at": result.signed_at or now_utc(),
        }
    )
    return record.id


async def request_signature(
    *, clinic_id: str, kind: str, doc_id: str, payload: dict, signer: Signer, credential: str | None, pending_ref: str | None = None
) -> SignOutcome:
    provider = get_provider()
    req = build_request(doc_id, kind, payload, signer, credential)
    result = await (provider.status(pending_ref, req) if pending_ref else provider.sign(req))
    if result.state == SignatureState.COMPLETED:
        # Confere a assinatura devolvida antes de aceitá-la (RN-53).
        if not result.signature or not await provider.verify(req.content_hash, result.signature, signer):
            return SignOutcome(state=SignatureState.FAILED, error="Assinatura devolvida pelo provedor é inválida")
        sig_id = await _store(clinic_id, kind, doc_id, payload, req, result, provider)
        return SignOutcome(state=SignatureState.COMPLETED, signature_id=sig_id, provider_ref=result.provider_ref)
    if result.state == SignatureState.PENDING:
        return SignOutcome(state=SignatureState.PENDING, provider_ref=result.provider_ref)
    return SignOutcome(state=SignatureState.FAILED, error=result.error or "Falha na assinatura")


async def signature_info(signature_id: str | None) -> dict | None:
    if not signature_id:
        return None
    rec = await db.signaturerecord.find_unique(where={"id": signature_id})
    if not rec:
        return None
    return {
        "verification_code": rec.verification_code,
        "access_code": decrypt_str(rec.access_code_enc),
        "content_hash": rec.content_hash,
        "provider": rec.provider,
        "is_simulated": rec.is_simulated,
        "signer_name": rec.signer_name,
        "signer_crm": rec.signer_crm,
        "signer_crm_uf": rec.signer_crm_uf,
        "certificate_subject": rec.certificate_subject,
        "signed_at": rec.signed_at.isoformat(),
    }


async def verify_public(code: str, access: str) -> dict | None:
    """Verificação de autenticidade pelo paciente/farmácia (RN-55): código + código de acesso."""
    rec = await db.signaturerecord.find_unique(where={"verification_code": code.strip().upper()})
    if not rec or not hmac.compare_digest(decrypt_str(rec.access_code_enc).encode(), access.strip().encode()):
        return None
    payload = decrypt_json(rec.payload_enc)
    provider = get_provider(rec.provider)
    signer = Signer(user_id="", name=rec.signer_name, crm=rec.signer_crm, crm_uf=rec.signer_crm_uf)
    hash_ok = content_hash(payload) == rec.content_hash
    sig_ok = hash_ok and await provider.verify(rec.content_hash, rec.signature, signer)
    return {
        "valid": bool(hash_ok and sig_ok),
        "is_simulated": rec.is_simulated,
        "doc_kind": rec.doc_kind,
        "verification_code": rec.verification_code,
        "content_hash": rec.content_hash,
        "signer_name": rec.signer_name,
        "signer_crm": rec.signer_crm,
        "signer_crm_uf": rec.signer_crm_uf,
        "certificate_subject": rec.certificate_subject,
        "signed_at": rec.signed_at.isoformat(),
        "document": payload,
    }
