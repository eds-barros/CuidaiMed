"""Prontuário eletrônico (RN-60..64): registro clínico versionado, lista de problemas, alergias e histórico.

Todo acesso e alteração gera auditoria (RN-01). Conteúdo clínico é criptografado em repouso (RN-02).
"""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..audit import audit
from ..crypto import decrypt_json, decrypt_str, encrypt_json, encrypt_str
from ..db import db
from ..deps import Ctx, http_error, need, not_found, require_doctor
from ..permissions import Perm
from ..serializers import appointment_out, date_str, doctor_brief, iso, patient_brief
from ..utils import bmi, date_to_db, now_utc

router = APIRouter(prefix="/clinical", tags=["Prontuário"])


# ---------------------------------------------------------------- conteúdo do registro

class Vitals(BaseModel):
    pa_sistolica: Optional[int] = Field(default=None, ge=40, le=300)
    pa_diastolica: Optional[int] = Field(default=None, ge=20, le=200)
    frequencia_cardiaca: Optional[int] = Field(default=None, ge=20, le=250)
    frequencia_respiratoria: Optional[int] = Field(default=None, ge=5, le=80)
    temperatura: Optional[float] = Field(default=None, ge=30, le=45)
    saturacao_o2: Optional[int] = Field(default=None, ge=50, le=100)
    peso_kg: Optional[float] = Field(default=None, gt=0, le=400)
    altura_cm: Optional[float] = Field(default=None, gt=20, le=250)
    glicemia_capilar: Optional[int] = Field(default=None, ge=10, le=1000)
    imc: Optional[float] = None


class RecordContent(BaseModel):
    """Anamnese, exame objetivo, variáveis clínicas, avaliação e conduta (estrutura SOAP)."""
    queixa_principal: Optional[str] = Field(default=None, max_length=2000)
    historia_doenca_atual: Optional[str] = Field(default=None, max_length=10000)
    antecedentes_pessoais: Optional[str] = Field(default=None, max_length=5000)
    antecedentes_familiares: Optional[str] = Field(default=None, max_length=5000)
    habitos_vida: Optional[str] = Field(default=None, max_length=3000)
    medicamentos_em_uso: Optional[str] = Field(default=None, max_length=3000)
    revisao_sistemas: Optional[str] = Field(default=None, max_length=5000)
    exame_fisico: Optional[str] = Field(default=None, max_length=10000)
    sinais_vitais: Vitals = Field(default_factory=Vitals)
    hipotese_diagnostica: Optional[str] = Field(default=None, max_length=3000)
    cid10: Optional[str] = Field(default=None, max_length=10)
    conduta: Optional[str] = Field(default=None, max_length=10000)
    observacoes: Optional[str] = Field(default=None, max_length=5000)


class RecordCreate(BaseModel):
    content: RecordContent


class RecordUpdate(BaseModel):
    content: RecordContent
    change_reason: Optional[str] = Field(default=None, max_length=500)


def _normalize(content: RecordContent) -> dict:
    data = content.model_dump()
    v = data["sinais_vitais"]
    v["imc"] = bmi(v.get("peso_kg"), v.get("altura_cm"))
    if data.get("cid10"):
        data["cid10"] = data["cid10"].upper().strip()
    return data


# ---------------------------------------------------------------- helpers

async def _patient(ctx: Ctx, patient_id: str):
    p = await db.patient.find_first(where={"id": patient_id, "clinic_id": ctx.clinic_id})
    if not p:
        raise not_found("Paciente")
    return p


async def _appointment(ctx: Ctx, appt_id: str):
    a = await db.appointment.find_first(
        where={"id": appt_id, "clinic_id": ctx.clinic_id},
        include={"patient": True, "doctor": {"include": {"specialty": True}}, "procedure": True, "health_plan": True, "record_entry": True},
    )
    if not a:
        raise not_found("Agendamento")
    return a


def _version_out(v) -> dict:
    return {
        "version": v.version,
        "content": decrypt_json(v.content_enc),
        "author_name": v.author_name,
        "author_user_id": v.author_user_id,
        "change_reason": v.change_reason,
        "created_at": iso(v.created_at),
    }


async def _entry_out(entry, ctx: Ctx) -> dict:
    current = await db.recordentryversion.find_unique(where={"entry_id_version": {"entry_id": entry.id, "version": entry.current_version}})
    return {
        "id": entry.id,
        "appointment_id": entry.appointment_id,
        "doctor_id": entry.doctor_id,
        "current_version": entry.current_version,
        "created_at": iso(entry.created_at),
        "updated_at": iso(entry.updated_at),
        "can_edit": ctx.doctor_id == entry.doctor_id and entry.author_user_id == ctx.user.id,
        "current": _version_out(current) if current else None,
    }


def _problem_out(p) -> dict:
    return {
        "id": p.id,
        "description": decrypt_str(p.description_enc),
        "cid10": p.cid10,
        "status": str(p.status),
        "onset_date": date_str(p.onset_date),
        "resolved_at": iso(p.resolved_at),
        "created_by_name": p.created_by_name,
        "created_at": iso(p.created_at),
    }


def _allergy_out(a) -> dict:
    return {
        "id": a.id,
        "substance": decrypt_str(a.substance_enc),
        "reaction": decrypt_str(a.reaction_enc),
        "severity": str(a.severity),
        "active": a.active,
        "created_by_name": a.created_by_name,
        "created_at": iso(a.created_at),
    }


# ---------------------------------------------------------------- resumo e histórico

@router.get("/patients/{patient_id}/summary")
async def patient_summary(patient_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    """Acesso rápido: problemas ativos, alergias, últimos sinais vitais e medicamentos da última receita."""
    p = await _patient(ctx, patient_id)
    problems = await db.patientproblem.find_many(where={"patient_id": p.id, "clinic_id": ctx.clinic_id}, order={"created_at": "desc"})
    allergies = await db.patientallergy.find_many(where={"patient_id": p.id, "clinic_id": ctx.clinic_id, "active": True}, order={"created_at": "desc"})
    last_entry = await db.recordentry.find_first(where={"patient_id": p.id, "clinic_id": ctx.clinic_id}, order={"created_at": "desc"})
    last_vitals = None
    if last_entry:
        v = await db.recordentryversion.find_unique(where={"entry_id_version": {"entry_id": last_entry.id, "version": last_entry.current_version}})
        if v:
            content = decrypt_json(v.content_enc)
            last_vitals = {"date": iso(last_entry.created_at), **(content.get("sinais_vitais") or {})}
    last_rx = await db.prescription.find_first(
        where={"patient_id": p.id, "clinic_id": ctx.clinic_id, "status": "ASSINADO", "replaced_by": {"is": None}},
        order={"issued_at": "desc"},
    )
    current_meds = []
    if last_rx:
        current_meds = [{"medication": i["medication"], "dosage": i["dosage"], "issued_at": iso(last_rx.issued_at)} for i in decrypt_json(last_rx.items_enc)]
    await audit(ctx, "LER_RESUMO", "Prontuario", p.id)
    return {
        "patient": patient_brief(p),
        "problems": [_problem_out(x) for x in problems],
        "allergies": [_allergy_out(x) for x in allergies],
        "last_vitals": last_vitals,
        "current_medications": current_meds,
    }


@router.get("/patients/{patient_id}/timeline")
async def patient_timeline(patient_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    """RN-61: histórico em ordem cronológica com consultas, registros, receitas e documentos."""
    p = await _patient(ctx, patient_id)
    appts = await db.appointment.find_many(
        where={"patient_id": p.id, "clinic_id": ctx.clinic_id},
        include={"doctor": {"include": {"specialty": True}}, "procedure": True, "health_plan": True, "record_entry": True},
        order={"start_at": "asc"},
    )
    rxs = await db.prescription.find_many(where={"patient_id": p.id, "clinic_id": ctx.clinic_id, "status": {"not": "DESCARTADO"}})
    docs = await db.clinicaldocument.find_many(where={"patient_id": p.id, "clinic_id": ctx.clinic_id, "status": {"not": "DESCARTADO"}})
    by_appt_rx: dict[str, list] = {}
    for r in rxs:
        by_appt_rx.setdefault(r.appointment_id, []).append(
            {"id": r.id, "status": str(r.status), "issued_at": iso(r.issued_at), "items": decrypt_json(r.items_enc), "replaces_id": r.replaces_id}
        )
    by_appt_doc: dict[str, list] = {}
    for d in docs:
        by_appt_doc.setdefault(d.appointment_id, []).append({"id": d.id, "type": str(d.type), "status": str(d.status), "issued_at": iso(d.issued_at)})
    items = []
    for a in appts:
        entry = None
        if a.record_entry:
            entry = await _entry_out(a.record_entry, ctx)
        items.append(
            {
                "appointment": appointment_out(a, has_record=a.record_entry is not None),
                "record": entry,
                "prescriptions": by_appt_rx.get(a.id, []),
                "documents": by_appt_doc.get(a.id, []),
            }
        )
    await audit(ctx, "LER_HISTORICO", "Prontuario", p.id)
    return {"patient": patient_brief(p), "items": items}


# ---------------------------------------------------------------- atendimento (registro da consulta)

@router.get("/appointments/{appt_id}")
async def encounter(appt_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    a = await _appointment(ctx, appt_id)
    entry = await _entry_out(a.record_entry, ctx) if a.record_entry else None
    await audit(ctx, "LER", "RecordEntry", a.record_entry.id if a.record_entry else None, {"appointment_id": a.id})
    return {
        "appointment": appointment_out(a),
        "record": entry,
        "is_my_appointment": ctx.doctor_id is not None and ctx.doctor_id == a.doctor_id,
    }


@router.post("/appointments/{appt_id}/record", status_code=201)
async def create_record(appt_id: str, body: RecordCreate, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    doctor_id = require_doctor(ctx)
    a = await _appointment(ctx, appt_id)
    if str(a.status) != "REALIZADA":
        raise http_error(422, "O registro do prontuário exige consulta com status 'realizada' (RN-60)")
    if a.doctor_id != doctor_id:
        raise http_error(403, "Somente o médico da consulta pode registrar o prontuário (RN-12)")
    if a.record_entry:
        raise http_error(409, "Esta consulta já possui registro; edite-o para criar nova versão")
    async with db.tx() as tx:
        entry = await tx.recordentry.create(
            data={
                "clinic_id": ctx.clinic_id,
                "patient_id": a.patient_id,
                "appointment_id": a.id,
                "doctor_id": doctor_id,
                "author_user_id": ctx.user.id,
                "current_version": 1,
            }
        )
        await tx.recordentryversion.create(
            data={
                "entry_id": entry.id,
                "version": 1,
                "content_enc": encrypt_json(_normalize(body.content)),
                "author_user_id": ctx.user.id,
                "author_name": ctx.user.name,
            }
        )
    await audit(ctx, "CRIAR", "RecordEntry", entry.id, {"appointment_id": a.id, "patient_id": a.patient_id})
    return await _entry_out(entry, ctx)


@router.put("/records/{entry_id}")
async def update_record(entry_id: str, body: RecordUpdate, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    """RN-62/63: somente o autor edita; cada alteração cria nova versão e preserva as anteriores."""
    doctor_id = require_doctor(ctx)
    entry = await db.recordentry.find_first(where={"id": entry_id, "clinic_id": ctx.clinic_id})
    if not entry:
        raise not_found("Registro")
    if entry.doctor_id != doctor_id or entry.author_user_id != ctx.user.id:
        raise http_error(403, "Somente o médico autor pode editar este registro (RN-62)")
    new_version = entry.current_version + 1
    async with db.tx() as tx:
        await tx.recordentryversion.create(
            data={
                "entry_id": entry.id,
                "version": new_version,
                "content_enc": encrypt_json(_normalize(body.content)),
                "author_user_id": ctx.user.id,
                "author_name": ctx.user.name,
                "change_reason": body.change_reason,
            }
        )
        entry = await tx.recordentry.update(where={"id": entry.id}, data={"current_version": new_version})
    await audit(ctx, "ATUALIZAR", "RecordEntry", entry.id, {"version": new_version})
    return await _entry_out(entry, ctx)


@router.get("/records/{entry_id}/versions")
async def record_versions(entry_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_READ))):
    entry = await db.recordentry.find_first(where={"id": entry_id, "clinic_id": ctx.clinic_id})
    if not entry:
        raise not_found("Registro")
    versions = await db.recordentryversion.find_many(where={"entry_id": entry.id}, order={"version": "desc"})
    await audit(ctx, "LER_VERSOES", "RecordEntry", entry.id)
    return [_version_out(v) for v in versions]


# ---------------------------------------------------------------- problemas e alergias

class ProblemIn(BaseModel):
    description: str = Field(min_length=2, max_length=500)
    cid10: Optional[str] = Field(default=None, max_length=10)
    onset_date: Optional[date] = None


class ProblemUpdate(BaseModel):
    description: Optional[str] = Field(default=None, min_length=2, max_length=500)
    cid10: Optional[str] = Field(default=None, max_length=10)
    status: Optional[Literal["ATIVO", "RESOLVIDO"]] = None


class AllergyIn(BaseModel):
    substance: str = Field(min_length=2, max_length=200)
    reaction: Optional[str] = Field(default=None, max_length=500)
    severity: Literal["LEVE", "MODERADA", "GRAVE", "NAO_INFORMADA"] = "NAO_INFORMADA"


@router.post("/patients/{patient_id}/problems", status_code=201)
async def add_problem(patient_id: str, body: ProblemIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    require_doctor(ctx)
    p = await _patient(ctx, patient_id)
    pr = await db.patientproblem.create(
        data={
            "clinic_id": ctx.clinic_id,
            "patient_id": p.id,
            "description_enc": encrypt_str(body.description.strip()),
            "cid10": body.cid10.upper().strip() if body.cid10 else None,
            "onset_date": date_to_db(body.onset_date),
            "created_by_id": ctx.user.id,
            "created_by_name": ctx.user.name,
        }
    )
    await audit(ctx, "CRIAR", "PatientProblem", pr.id, {"patient_id": p.id})
    return _problem_out(pr)


@router.patch("/problems/{problem_id}")
async def update_problem(problem_id: str, body: ProblemUpdate, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    require_doctor(ctx)
    pr = await db.patientproblem.find_first(where={"id": problem_id, "clinic_id": ctx.clinic_id})
    if not pr:
        raise not_found("Problema")
    data: dict = {}
    if body.description is not None:
        data["description_enc"] = encrypt_str(body.description.strip())
    if body.cid10 is not None:
        data["cid10"] = body.cid10.upper().strip() or None
    if body.status is not None:
        data["status"] = body.status
        data["resolved_at"] = now_utc() if body.status == "RESOLVIDO" else None
    pr = await db.patientproblem.update(where={"id": pr.id}, data=data)
    await audit(ctx, "ATUALIZAR", "PatientProblem", pr.id, {"status": body.status} if body.status else None)
    return _problem_out(pr)


@router.post("/patients/{patient_id}/allergies", status_code=201)
async def add_allergy(patient_id: str, body: AllergyIn, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    require_doctor(ctx)
    p = await _patient(ctx, patient_id)
    al = await db.patientallergy.create(
        data={
            "clinic_id": ctx.clinic_id,
            "patient_id": p.id,
            "substance_enc": encrypt_str(body.substance.strip()),
            "reaction_enc": encrypt_str(body.reaction.strip()) if body.reaction else None,
            "severity": body.severity,
            "created_by_id": ctx.user.id,
            "created_by_name": ctx.user.name,
        }
    )
    await audit(ctx, "CRIAR", "PatientAllergy", al.id, {"patient_id": p.id})
    return _allergy_out(al)


@router.patch("/allergies/{allergy_id}/inactivate")
async def inactivate_allergy(allergy_id: str, ctx: Ctx = Depends(need(Perm.CLINICAL_WRITE))):
    require_doctor(ctx)
    al = await db.patientallergy.find_first(where={"id": allergy_id, "clinic_id": ctx.clinic_id})
    if not al:
        raise not_found("Alergia")
    al = await db.patientallergy.update(where={"id": al.id}, data={"active": False})
    await audit(ctx, "INATIVAR", "PatientAllergy", al.id)
    return _allergy_out(al)
