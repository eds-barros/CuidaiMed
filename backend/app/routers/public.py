"""Verificação pública de autenticidade de receitas e documentos (RN-55)."""
from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..audit import audit
from ..db import db
from ..deps import client_ip, http_error
from ..ratelimit import RateLimiter
from ..signature.service import verify_public

router = APIRouter(prefix="/public", tags=["Verificação pública"])
_by_ip = RateLimiter(20, 60)
# O código de acesso tem só 6 dígitos: após 10 erros num mesmo documento, trava por 15 minutos.
_fail_by_code = RateLimiter(10, 15 * 60)


class VerifyIn(BaseModel):
    code: str = Field(min_length=6, max_length=20)
    access_code: str = Field(min_length=6, max_length=6)


@router.post("/verify")
async def verify(body: VerifyIn, request: Request):
    ip = client_ip(request) or "?"
    code_key = body.code.strip().upper()
    if _by_ip.hit(ip):
        raise http_error(429, "Muitas consultas. Aguarde um minuto.")
    if _fail_by_code.blocked(code_key):
        raise http_error(429, "Muitas tentativas para este documento. Aguarde 15 minutos.")
    result = await verify_public(body.code, body.access_code)
    if not result:
        _fail_by_code.hit(code_key)
        raise http_error(404, "Documento não encontrado. Confira o código e o código de acesso.")
    # Indica se o documento foi substituído por correção (RN-54).
    model = db.prescription if result["doc_kind"] == "RECEITA" else db.clinicaldocument
    doc_id = result["document"].get("document_id")
    replaced = await model.find_first(where={"replaces_id": doc_id, "status": "ASSINADO"}) if doc_id else None
    result["replaced"] = bool(replaced)
    rec = await db.signaturerecord.find_unique(where={"verification_code": result["verification_code"]})
    await audit(None, "VERIFICACAO_PUBLICA", "SignatureRecord", rec.id if rec else None, clinic_id=rec.clinic_id if rec else None, ip=ip)
    return result
