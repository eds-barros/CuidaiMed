"""Pacientes (RN-30..32) e endereços múltiplos."""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, EmailStr, Field, field_validator

from ..audit import audit
from ..db import db
from ..deps import Ctx, http_error, need, not_found
from ..permissions import Perm
from ..serializers import address_out, patient_out
from ..utils import UFS, date_to_db, is_valid_cpf, only_digits, today

router = APIRouter(prefix="/patients", tags=["Pacientes"])

SEXES = Literal["MASCULINO", "FEMININO", "OUTRO", "NAO_INFORMADO"]


class AddressIn(BaseModel):
    type: Literal["RESIDENCIAL", "TRABALHO", "OUTRO"] = "RESIDENCIAL"
    cep: str
    street: str = Field(min_length=2, max_length=150)
    number: str = Field(min_length=1, max_length=20)
    complement: Optional[str] = Field(default=None, max_length=80)
    district: str = Field(min_length=2, max_length=80)
    city: str = Field(min_length=2, max_length=80)
    uf: str
    is_primary: bool = False

    @field_validator("cep")
    @classmethod
    def _cep(cls, v: str) -> str:
        d = only_digits(v)
        if len(d) != 8:
            raise ValueError("CEP deve ter 8 dígitos")
        return f"{d[:5]}-{d[5:]}"

    @field_validator("uf")
    @classmethod
    def _uf(cls, v: str) -> str:
        v = v.upper().strip()
        if v not in UFS:
            raise ValueError("UF inválida")
        return v


class PatientIn(BaseModel):
    name: str = Field(min_length=3, max_length=150)
    cpf: str
    birth_date: date
    sex: SEXES = "NAO_INFORMADO"
    phone: str = Field(min_length=8, max_length=20)
    email: Optional[EmailStr] = None
    health_plan_id: Optional[str] = None
    health_plan_card: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=2000)
    addresses: list[AddressIn] = Field(default_factory=list)

    @field_validator("cpf")
    @classmethod
    def _cpf(cls, v: str) -> str:
        if not is_valid_cpf(v):
            raise ValueError("CPF inválido")
        return only_digits(v)

    @field_validator("birth_date")
    @classmethod
    def _birth(cls, v: date) -> date:
        if v > today():
            raise ValueError("data de nascimento no futuro")
        if v.year < 1900:
            raise ValueError("data de nascimento inválida")
        return v


class PatientUpdate(PatientIn):
    addresses: list[AddressIn] = Field(default_factory=list, exclude=True)


async def _get(ctx: Ctx, patient_id: str, include: dict | None = None):
    p = await db.patient.find_first(where={"id": patient_id, "clinic_id": ctx.clinic_id}, include=include)
    if not p:
        raise not_found("Paciente")
    return p


async def _check_plan(ctx: Ctx, plan_id: Optional[str]) -> None:
    if plan_id and not await db.healthplan.find_first(where={"id": plan_id, "clinic_id": ctx.clinic_id}):
        raise http_error(422, "Convênio inválido")


FULL = {"addresses": True, "health_plan": True}


@router.get("")
async def list_patients(
    ctx: Ctx = Depends(need(Perm.PATIENT_READ)),
    q: Optional[str] = None,
    include_inactive: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    where: dict = {"clinic_id": ctx.clinic_id}
    if not include_inactive:
        where["active"] = True
    if q:
        digits = only_digits(q)
        ors: list[dict] = [{"name": {"contains": q.strip(), "mode": "insensitive"}}]
        if digits:
            ors += [{"cpf": {"contains": digits}}, {"phone": {"contains": digits}}]
        where["OR"] = ors
    total = await db.patient.count(where=where)
    items = await db.patient.find_many(
        where=where, include={"health_plan": True}, order={"name": "asc"}, skip=(page - 1) * page_size, take=page_size
    )
    return {"total": total, "items": [patient_out(p) for p in items]}


@router.get("/check-duplicate")
async def check_duplicate(cpf: str, ctx: Ctx = Depends(need(Perm.PATIENT_READ))):
    """RN-31: verificação de duplicidade dentro da clínica pelo CPF."""
    existing = await db.patient.find_unique(where={"clinic_id_cpf": {"clinic_id": ctx.clinic_id, "cpf": only_digits(cpf)}}, include=FULL)
    return {"duplicate": bool(existing), "patient": patient_out(existing) if existing else None}


@router.post("", status_code=201)
async def create_patient(body: PatientIn, ctx: Ctx = Depends(need(Perm.PATIENT_WRITE))):
    existing = await db.patient.find_unique(where={"clinic_id_cpf": {"clinic_id": ctx.clinic_id, "cpf": body.cpf}}, include=FULL)
    if existing:
        # RN-31: bloqueia a duplicação e devolve o cadastro existente.
        raise http_error(409, {"message": "Já existe paciente com este CPF nesta clínica", "patient": patient_out(existing)})
    await _check_plan(ctx, body.health_plan_id)
    data = body.model_dump(exclude={"addresses"})
    data["birth_date"] = date_to_db(body.birth_date)
    async with db.tx() as tx:
        p = await tx.patient.create(data={"clinic_id": ctx.clinic_id, **data})
        has_primary = any(a.is_primary for a in body.addresses)
        for i, a in enumerate(body.addresses):
            ad = a.model_dump()
            ad["is_primary"] = a.is_primary or (not has_primary and i == 0)
            await tx.patientaddress.create(data={"patient_id": p.id, "clinic_id": ctx.clinic_id, **ad})
    await audit(ctx, "CRIAR", "Patient", p.id)
    return patient_out(await _get(ctx, p.id, FULL))


@router.get("/{patient_id}")
async def get_patient(patient_id: str, ctx: Ctx = Depends(need(Perm.PATIENT_READ))):
    p = await _get(ctx, patient_id, FULL)
    out = patient_out(p)
    out["stats"] = {
        "appointments": await db.appointment.count(where={"patient_id": p.id}),
        "no_shows": await db.appointment.count(where={"patient_id": p.id, "status": "FALTOU"}),
    }
    return out


@router.put("/{patient_id}")
async def update_patient(patient_id: str, body: PatientUpdate, ctx: Ctx = Depends(need(Perm.PATIENT_WRITE))):
    p = await _get(ctx, patient_id)
    if body.cpf != p.cpf:
        other = await db.patient.find_unique(where={"clinic_id_cpf": {"clinic_id": ctx.clinic_id, "cpf": body.cpf}})
        if other:
            raise http_error(409, "Já existe outro paciente com este CPF nesta clínica")
    await _check_plan(ctx, body.health_plan_id)
    data = body.model_dump(exclude={"addresses"})
    data["birth_date"] = date_to_db(body.birth_date)
    await db.patient.update(where={"id": p.id}, data=data)
    await audit(ctx, "ATUALIZAR", "Patient", p.id)
    return patient_out(await _get(ctx, p.id, FULL))


class ActiveIn(BaseModel):
    active: bool


@router.patch("/{patient_id}/active")
async def set_active(patient_id: str, body: ActiveIn, ctx: Ctx = Depends(need(Perm.PATIENT_WRITE))):
    """RN-32: paciente nunca é excluído, apenas inativado."""
    p = await _get(ctx, patient_id)
    await db.patient.update(where={"id": p.id}, data={"active": body.active})
    await audit(ctx, "ATIVAR" if body.active else "INATIVAR", "Patient", p.id)
    return patient_out(await _get(ctx, p.id, FULL))


# ---------------------------------------------------------------- endereços

async def _unset_primary(patient_id: str, keep_id: str | None = None) -> None:
    where: dict = {"patient_id": patient_id, "is_primary": True}
    if keep_id:
        where["id"] = {"not": keep_id}
    await db.patientaddress.update_many(where=where, data={"is_primary": False})


@router.post("/{patient_id}/addresses", status_code=201)
async def add_address(patient_id: str, body: AddressIn, ctx: Ctx = Depends(need(Perm.PATIENT_WRITE))):
    p = await _get(ctx, patient_id)
    count = await db.patientaddress.count(where={"patient_id": p.id, "active": True})
    data = body.model_dump()
    data["is_primary"] = body.is_primary or count == 0
    a = await db.patientaddress.create(data={"patient_id": p.id, "clinic_id": ctx.clinic_id, **data})
    if a.is_primary:
        await _unset_primary(p.id, a.id)
    await audit(ctx, "CRIAR", "PatientAddress", a.id, {"patient_id": p.id})
    return address_out(a)


async def _address(ctx: Ctx, patient_id: str, address_id: str):
    a = await db.patientaddress.find_first(where={"id": address_id, "patient_id": patient_id, "clinic_id": ctx.clinic_id})
    if not a:
        raise not_found("Endereço")
    return a


@router.put("/{patient_id}/addresses/{address_id}")
async def update_address(patient_id: str, address_id: str, body: AddressIn, ctx: Ctx = Depends(need(Perm.PATIENT_WRITE))):
    a = await _address(ctx, patient_id, address_id)
    a = await db.patientaddress.update(where={"id": a.id}, data=body.model_dump())
    if a.is_primary:
        await _unset_primary(patient_id, a.id)
    await audit(ctx, "ATUALIZAR", "PatientAddress", a.id, {"patient_id": patient_id})
    return address_out(a)


@router.delete("/{patient_id}/addresses/{address_id}", status_code=200)
async def remove_address(patient_id: str, address_id: str, ctx: Ctx = Depends(need(Perm.PATIENT_WRITE))):
    """Endereço é inativado (não excluído fisicamente)."""
    a = await _address(ctx, patient_id, address_id)
    a = await db.patientaddress.update(where={"id": a.id}, data={"active": False, "is_primary": False})
    if not await db.patientaddress.find_first(where={"patient_id": patient_id, "active": True, "is_primary": True}):
        first = await db.patientaddress.find_first(where={"patient_id": patient_id, "active": True}, order={"created_at": "asc"})
        if first:
            await db.patientaddress.update(where={"id": first.id}, data={"is_primary": True})
    await audit(ctx, "INATIVAR", "PatientAddress", a.id, {"patient_id": patient_id})
    return address_out(a)


@router.get("/{patient_id}/appointments")
async def patient_appointments(patient_id: str, ctx: Ctx = Depends(need(Perm.AGENDA_READ))):
    """Histórico administrativo de agendamentos (sem conteúdo clínico)."""
    from ..serializers import appointment_out

    p = await _get(ctx, patient_id)
    items = await db.appointment.find_many(
        where={"patient_id": p.id, "clinic_id": ctx.clinic_id},
        include={"patient": True, "doctor": {"include": {"specialty": True}}, "procedure": True, "health_plan": True, "record_entry": True},
        order={"start_at": "desc"},
        take=200,
    )
    return [appointment_out(a) for a in items]
