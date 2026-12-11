"""Receita digital (RN-50..55) e documentos clínicos (atestado, declaração, solicitação de exames,
encaminhamento) com o mesmo fluxo: rascunho → assinatura → imutável → correção gera novo documento.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, ValidationError, model_validator

from ..audit import audit
from ..config import settings
from ..crypto import decrypt_json, decrypt_str, encrypt_json, encrypt_str
from ..db import db
from ..deps import Ctx, http_error, need, not_found, require_doctor
from ..permissions import Perm
from ..serializers import iso
from ..signature.base import SignatureState, Signer
from ..signature.service import request_signature, signature_info
from ..utils import age_on, as_date, format_cpf, local, now_utc, today

router = APIRouter(prefix="/clinical", tags=["Receitas e documentos"])


# ---------------------------------------------------------------- conteúdos

class PrescriptionItem(BaseModel):
    medication: str = Field(min_length=2, max_length=300)
    dosage: str = Field(min_length=2, max_length=1000, description="Posologia")
    quantity: str = Field(min_length=1, max_length=100, description="Quantidade, ex.: 1 caixa")


class PrescriptionIn(BaseModel):
    items: list[PrescriptionItem] = Field(min_length=1, max_length=30)
    notes: Optional[str] = Field(default=None, max_length=2000, description="Orientações gerais")


class AtestadoContent(BaseModel):
    days: int = Field(ge=1, le=365)
    start_date: Optional[date] = None
    include_cid: bool = False
    cid10: Optional[str] = Field(default=None, max_length=10)
    observation: Optional[str] = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _cid(self):
        if self.include_cid and not self.cid10:
            raise ValueError("Informe o CID ou desmarque a inclusão")
        if not self.include_cid:
            self.cid10 = None
        return self


class DeclaracaoContent(BaseModel):
    date: date
    start_time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    end_time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    observation: Optional[str] = Field(default=None, max_length=1000)


class ExamItem(BaseModel):
    procedure_id: Optional[str] = None
    name: str = Field(min_length=2, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=500)


class ExamRequestContent(BaseModel):
    items: list[ExamItem] = Field(min_length=1, max_length=40)
    clinical_indication: str = Field(min_length=2, max_length=2000)


class ReferralContent(BaseModel):
    specialty_id: Optional[str] = None
    specialty_name: str = Field(min_length=2, max_length=120)
    professional: Optional[str] = Field(default=None, max_length=150)
    reason: str = Field(min_length=2, max_length=2000)
    clinical_summary: Optional[str] = Field(default=None, max_length=5000)
    priority: Literal["ELETIVO", "PRIORITARIO", "URGENTE"] = "ELETIVO"


DOC_MODELS: dict[str, type[BaseModel]] = {
    "ATESTADO": AtestadoContent,
    "DECLARACAO_COMPARECIMENTO": DeclaracaoContent,
    "SOLICITACAO_EXAME": ExamRequestContent,
    "ENCAMINHAMENTO": ReferralContent,
}


class DocumentIn(BaseModel):
    type: Literal["ATESTADO", "DECLARACAO_COMPARECIMENTO", "SOLICITACAO_EXAME", "ENCAMINHAMENTO"]
    content: dict[str, Any]


class DocumentUpdate(BaseModel):
    content: dict[str, Any]


class SignIn(BaseModel):
    credential: Optional[str] = Field(default=None, max_length=200, description="PIN/OTP do certificado em nuvem, se exigido")


class CorrectIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


def _validate_content(doc_type: str, content: dict) -> dict:
    try:
        return DOC_MODELS[doc_type](**content).model_dump(mode="json")
    except ValidationError as exc:
        msg = "; ".join(e["msg"].replace("Value error, ", "") for e in exc.errors())
        raise http_error(422, f"Conteúdo inválido: {msg}")


# ---------------------------------------------------------------- helpers comuns

KIND_RX = "RECEITA"


class Store:
    """Abstrai as duas tabelas (receita e documento clínico) para o fluxo comum."""

    def __init__(self, is_rx: bool):
        self.is_rx = is_rx
        self.model = db.prescription if is_rx else db.clinicaldocument
        self.entity = "Prescription" if is_rx else "ClinicalDocument"
        self.label = "Receita" if is_rx else "Documento"

    def kind(self, doc) -> str:
        return KIND_RX if self.is_rx else str(doc.type)

    def content(self, doc) -> dict:
        if self.is_rx:
            return {"items": decrypt_json(doc.items_enc), "notes": decrypt_str(doc.notes_enc)}
        return decrypt_json(doc.content_enc)


RX = Store(True)
DOC = Store(False)


async def _encounter_for_doctor(ctx: Ctx, appt_id: str):
    """RN-51: só o médico autor, vinculado a uma consulta da agenda (realizada)."""
    doctor_id = require_doctor(ctx)
    a = await db.appointment.find_first(where={"id": appt_id, "clinic_id": ctx.clinic_id})
    if not a:
        raise not_found("Agendamento")
    if a.doctor_id != doctor_id:
        raise http_error(403, "Somente o médico da consulta pode emitir documentos para ela (RN-51)")
    if str(a.status) != "REALIZADA":
        raise http_error(422, "Documentos são emitidos para consultas com status 'realizada'")
    return a, doctor_id


async def _get(store: Store, ctx: Ctx, doc_id: str):
    doc = await store.model.find_first(where={"id": doc_id, "clinic_id": ctx.clinic_id})
    if not doc:
        raise not_found(store.label)
    return doc


def _ensure_author(ctx: Ctx, doc) -> None:
    if ctx.doctor_id != doc.doctor_id or doc.author_user_id != ctx.user.id:
        raise http_error(403, "Somente o médico autor pode alterar ou assinar este documento (RN-51)")


def _ensure_editable(doc) -> None:
    if str(doc.status) not in {"RASCUNHO", "FALHA_ASSINATURA"}:
        raise http_error(422, "Documento assinado ou em assinatura é imutável. Use 'corrigir' para gerar um novo (RN-54)")


async def build_payload(store: Store, doc, ctx_clinic_id: str, signed_on: date | None = None) -> dict:
    """Conteúdo canônico do documento — exatamente o que é assinado e impresso."""
    clinic = await db.clinic.find_unique(where={"id": ctx_clinic_id})
    doctor = await db.doctor.find_unique(where={"id": doc.doctor_id}, include={"specialty": True})
    patient = await db.patient.find_unique(where={"id": doc.patient_id})
    appt = await db.appointment.find_unique(where={"id": doc.appointment_id})
    issued = signed_on or today()
    birth = as_date(patient.birth_date)
    replaces_code = None
    if doc.replaces_id:
        prev = await store.model.find_unique(where={"id": doc.replaces_id})
        if prev and prev.signature_id:
            rec = await db.signaturerecord.find_unique(where={"id": prev.signature_id})
            replaces_code = rec.verification_code if rec else None
    address = ", ".join(
        x for x in [
            " ".join(x for x in [clinic.street, clinic.number] if x),
            clinic.complement, clinic.district,
            " - ".join(x for x in [clinic.city, clinic.uf] if x),
            f"CEP {clinic.cep}" if clinic.cep else None,
        ] if x
    )
    return {
        "kind": store.kind(doc),
        "document_id": doc.id,
        "issued_date": issued.isoformat(),
        "appointment_date": local(appt.start_at).date().isoformat(),
        "clinic": {"name": clinic.name, "cnpj": clinic.cnpj, "phone": clinic.phone, "email": clinic.email, "address": address, "city": clinic.city, "uf": clinic.uf},
        "doctor": {"name": doctor.name, "crm": doctor.crm, "crm_uf": doctor.crm_uf, "specialty": doctor.specialty.name, "rqe": doctor.rqe},
        "patient": {
            "name": patient.name,
            "cpf": format_cpf(patient.cpf),
            "birth_date": birth.isoformat(),
            "age": age_on(birth, issued),
            "sex": str(patient.sex),
        },
        "content": store.content(doc),
        "replaces_verification_code": replaces_code,
        "correction_reason": doc.correction_reason,
    }


async def _out(store: Store, ctx: Ctx, doc) -> dict:
    sig = await signature_info(doc.signature_id)
    if sig:
        rec = await db.signaturerecord.find_unique(where={"id": doc.signature_id})
        payload = decrypt_json(rec.payload_enc)
        sig["verify_url"] = f"{settings.public_app_url}/verificar?codigo={sig['verification_code']}"
    else:
        payload = await build_payload(store, doc, ctx.clinic_id)
    replaced_by = await store.model.find_first(where={"replaces_id": doc.id})
    return {
        "id": doc.id,
        "kind": store.kind(doc),
        "status": str(doc.status),
        "appointment_id": doc.appointment_id,
        "patient_id": doc.patient_id,
        "doctor_id": doc.doctor_id,
        "content": store.content(doc),
        "replaces_id": doc.replaces_id,
        "replaced_by_id": replaced_by.id if replaced_by else None,
        "correction_reason": doc.correction_reason,
        "signature_error": doc.signature_error,
        "issued_at": iso(doc.issued_at),
        "created_at": iso(doc.created_at),
        "can_edit": ctx.doctor_id == doc.doctor_id and doc.author_user_id == ctx.user.id,
        "signature": sig,
        "payload": payload,
        "available_to_patient": str(doc.status) == "ASSINADO" and sig is not None,  # RN-53
    }


async def _sign(store: Store, ctx: Ctx, doc, credential: str | None, poll: bool = False) -> dict:
    _ensure_author(ctx, doc)
    if poll:
        if str(doc.status) != "AGUARDANDO_ASSINATURA" or not doc.pending_provider_ref:
            raise http_error(422, "Não há assinatura pendente para este documento")
    else:
        _ensure_editable(doc)
    doctor = await db.doctor.find_unique(where={"id": doc.doctor_id})
    signer = Signer(user_id=ctx.user.id, name=doctor.name, crm=doctor.crm, crm_uf=doctor.crm_uf, email=doctor.email)
    payload = await build_payload(store, doc, ctx.clinic_id)
    outcome = await request_signature(
        clinic_id=ctx.clinic_id,
        kind=store.kind(doc),
        doc_id=doc.id,
        payload=payload,
        signer=signer,
        credential=credential,
        pending_ref=doc.pending_provider_ref if poll else None,
    )
    if outcome.state == SignatureState.COMPLETED:
        data = {"status": "ASSINADO", "signature_id": outcome.signature_id, "issued_at": now_utc(), "signature_error": None, "pending_provider_ref": None}
        action = "ASSINAR"
    elif outcome.state == SignatureState.PENDING:
        data = {"status": "AGUARDANDO_ASSINATURA", "pending_provider_ref": outcome.provider_ref, "signature_error": None}
        action = "ASSINATURA_PENDENTE"
    else:
        data = {"status": "FALHA_ASSINATURA", "signature_error": outcome.error, "pending_provider_ref": None}
        action = "ASSINATURA_FALHOU"
    doc = await store.model.update(where={"id": doc.id}, data=data)
    await audit(ctx, action, store.entity, doc.id, {"error": outcome.error} if outcome.error else None)
    return await _out(store, ctx, doc)


async def _discard(store: Store, ctx: Ctx, doc) -> dict:
    _ensure_author(ctx, doc)
    _ensure_editable(doc)
    doc = await store.model.update(where={"id": doc.id}, data={"status": "DESCARTADO"})
    await audit(ctx, "DESCARTAR", store.entity, doc.id)
    return await _out(store, ctx, doc)


async def _check_correctable(store: Store, ctx: Ctx, doc) -> None:
    _ensure_author(ctx, doc)
    if str(doc.status) != "ASSINADO":
        raise http_error(422, "Somente documentos assinados são corrigidos por novo documento; rascunhos podem ser editados")
    if await store.model.find_first(where={"replaces_id": doc.id}):
        raise http_error(409, "Este documento já possui uma correção")


# ---------------------------------------------------------------- listagem por atendimento

@router.get("/appointments/{appt_id}/documents")
async def encounter_documents(appt_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    a = await db.appointment.find_first(where={"id": appt_id, "clinic_id": ctx.clinic_id})
    if not a:
        raise not_found("Agendamento")
    rxs = await db.prescription.find_many(where={"appointment_id": a.id, "status": {"not": "DESCARTADO"}}, order={"created_at": "asc"})
    docs = await db.clinicaldocument.find_many(where={"appointment_id": a.id, "status": {"not": "DESCARTADO"}}, order={"created_at": "asc"})
    await audit(ctx, "LISTAR", "Prescription", None, {"appointment_id": a.id})
    return {
        "prescriptions": [await _out(RX, ctx, r) for r in rxs],
        "documents": [await _out(DOC, ctx, d) for d in docs],
    }


# ---------------------------------------------------------------- receitas

@router.post("/appointments/{appt_id}/prescriptions", status_code=201)
async def create_prescription(appt_id: str, body: PrescriptionIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    a, doctor_id = await _encounter_for_doctor(ctx, appt_id)
    rx = await db.prescription.create(
        data={
            "clinic_id": ctx.clinic_id,
            "appointment_id": a.id,
            "patient_id": a.patient_id,
            "doctor_id": doctor_id,
            "author_user_id": ctx.user.id,
            "items_enc": encrypt_json([i.model_dump() for i in body.items]),
            "notes_enc": encrypt_str(body.notes) if body.notes else None,
        }
    )
    await audit(ctx, "CRIAR", "Prescription", rx.id, {"appointment_id": a.id})
    return await _out(RX, ctx, rx)


@router.get("/prescriptions/{rx_id}")
async def get_prescription(rx_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    rx = await _get(RX, ctx, rx_id)
    await audit(ctx, "LER", "Prescription", rx.id)
    return await _out(RX, ctx, rx)


@router.put("/prescriptions/{rx_id}")
async def update_prescription(rx_id: str, body: PrescriptionIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    rx = await _get(RX, ctx, rx_id)
    _ensure_author(ctx, rx)
    _ensure_editable(rx)
    rx = await db.prescription.update(
        where={"id": rx.id},
        data={
            "items_enc": encrypt_json([i.model_dump() for i in body.items]),
            "notes_enc": encrypt_str(body.notes) if body.notes else None,
            "status": "RASCUNHO",
        },
    )
    await audit(ctx, "ATUALIZAR", "Prescription", rx.id)
    return await _out(RX, ctx, rx)


@router.post("/prescriptions/{rx_id}/sign")
async def sign_prescription(rx_id: str, body: SignIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    return await _sign(RX, ctx, await _get(RX, ctx, rx_id), body.credential)


@router.post("/prescriptions/{rx_id}/sign/status")
async def poll_prescription(rx_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    return await _sign(RX, ctx, await _get(RX, ctx, rx_id), None, poll=True)


@router.post("/prescriptions/{rx_id}/discard")
async def discard_prescription(rx_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    return await _discard(RX, ctx, await _get(RX, ctx, rx_id))


@router.post("/prescriptions/{rx_id}/correct", status_code=201)
async def correct_prescription(rx_id: str, body: CorrectIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    """RN-54: receita assinada é imutável; a correção cria nova receita (rascunho) vinculada à anterior."""
    rx = await _get(RX, ctx, rx_id)
    await _check_correctable(RX, ctx, rx)
    new = await db.prescription.create(
        data={
            "clinic_id": ctx.clinic_id,
            "appointment_id": rx.appointment_id,
            "patient_id": rx.patient_id,
            "doctor_id": rx.doctor_id,
            "author_user_id": ctx.user.id,
            "items_enc": rx.items_enc,
            "notes_enc": rx.notes_enc,
            "replaces_id": rx.id,
            "correction_reason": body.reason,
        }
    )
    await audit(ctx, "CORRIGIR", "Prescription", new.id, {"substitui": rx.id})
    return await _out(RX, ctx, new)


# ---------------------------------------------------------------- documentos clínicos

@router.post("/appointments/{appt_id}/documents", status_code=201)
async def create_document(appt_id: str, body: DocumentIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    a, doctor_id = await _encounter_for_doctor(ctx, appt_id)
    content = _validate_content(body.type, body.content)
    doc = await db.clinicaldocument.create(
        data={
            "clinic_id": ctx.clinic_id,
            "appointment_id": a.id,
            "patient_id": a.patient_id,
            "doctor_id": doctor_id,
            "author_user_id": ctx.user.id,
            "type": body.type,
            "content_enc": encrypt_json(content),
        }
    )
    await audit(ctx, "CRIAR", "ClinicalDocument", doc.id, {"type": body.type, "appointment_id": a.id})
    return await _out(DOC, ctx, doc)


@router.get("/documents/{doc_id}")
async def get_document(doc_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    doc = await _get(DOC, ctx, doc_id)
    await audit(ctx, "LER", "ClinicalDocument", doc.id)
    return await _out(DOC, ctx, doc)


@router.put("/documents/{doc_id}")
async def update_document(doc_id: str, body: DocumentUpdate, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    doc = await _get(DOC, ctx, doc_id)
    _ensure_author(ctx, doc)
    _ensure_editable(doc)
    content = _validate_content(str(doc.type), body.content)
    doc = await db.clinicaldocument.update(where={"id": doc.id}, data={"content_enc": encrypt_json(content), "status": "RASCUNHO"})
    await audit(ctx, "ATUALIZAR", "ClinicalDocument", doc.id)
    return await _out(DOC, ctx, doc)


@router.post("/documents/{doc_id}/sign")
async def sign_document(doc_id: str, body: SignIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    return await _sign(DOC, ctx, await _get(DOC, ctx, doc_id), body.credential)


@router.post("/documents/{doc_id}/sign/status")
async def poll_document(doc_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    return await _sign(DOC, ctx, await _get(DOC, ctx, doc_id), None, poll=True)


@router.post("/documents/{doc_id}/discard")
async def discard_document(doc_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    return await _discard(DOC, ctx, await _get(DOC, ctx, doc_id))


@router.post("/documents/{doc_id}/correct", status_code=201)
async def correct_document(doc_id: str, body: CorrectIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    doc = await _get(DOC, ctx, doc_id)
    await _check_correctable(DOC, ctx, doc)
    new = await db.clinicaldocument.create(
        data={
            "clinic_id": ctx.clinic_id,
            "appointment_id": doc.appointment_id,
            "patient_id": doc.patient_id,
            "doctor_id": doc.doctor_id,
            "author_user_id": ctx.user.id,
            "type": str(doc.type),
            "content_enc": doc.content_enc,
            "replaces_id": doc.id,
            "correction_reason": body.reason,
        }
    )
    await audit(ctx, "CORRIGIR", "ClinicalDocument", new.id, {"substitui": doc.id})
    return await _out(DOC, ctx, new)
