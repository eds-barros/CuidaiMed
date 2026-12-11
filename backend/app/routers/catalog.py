"""Cadastros: especialidades, médicos (RN-20..23), procedimentos e convênios."""
from __future__ import annotations

from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, EmailStr, Field, field_validator
from prisma.errors import UniqueViolationError

from ..audit import audit
from ..db import db
from ..deps import Ctx, http_error, need, not_found
from ..permissions import Perm
from ..tenancy import clinic_account_id
from ..serializers import doctor_out, health_plan_out, procedure_out, specialty_out
from ..utils import UFS, only_digits, parse_hhmm

router = APIRouter(tags=["Cadastros"])


# ---------------------------------------------------------------- especialidades

class SpecialtyIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)


def _spec_where(ctx: Ctx) -> dict:
    return {"OR": [{"clinic_id": None}, {"clinic_id": ctx.clinic_id}]}


@router.get("/specialties")
async def list_specialties(ctx: Ctx = Depends(need(Perm.CATALOG_READ)), include_inactive: bool = False, with_counts: bool = False):
    where = _spec_where(ctx)
    if not include_inactive:
        where = {"AND": [where, {"active": True}]}
    specs = await db.specialty.find_many(where=where, order={"name": "asc"})
    counts: dict[str, int] = {}
    if with_counts:
        rows = await db.query_raw(
            """
            SELECT d.specialty_id AS id, COUNT(*)::int AS n
              FROM doctors d JOIN doctor_clinics dc ON dc.doctor_id = d.id
             WHERE dc.clinic_id = $1 AND dc.active = true AND d.active = true
             GROUP BY d.specialty_id
            """,
            ctx.clinic_id,
        )
        counts = {r["id"]: r["n"] for r in rows}
    return [specialty_out(s, counts.get(s.id, 0) if with_counts else None) for s in specs]


async def _ensure_unique_specialty(ctx: Ctx, name: str, exclude_id: str | None = None) -> None:
    same = await db.specialty.find_first(
        where={"AND": [_spec_where(ctx), {"name": {"equals": name.strip(), "mode": "insensitive"}}]}
    )
    if same and same.id != exclude_id:
        raise http_error(409, "Já existe uma especialidade com este nome")


@router.post("/specialties", status_code=201)
async def create_specialty(body: SpecialtyIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    await _ensure_unique_specialty(ctx, body.name)
    s = await db.specialty.create(data={"clinic_id": ctx.clinic_id, "name": body.name.strip()})
    await audit(ctx, "CRIAR", "Specialty", s.id)
    return specialty_out(s)


class SpecialtyUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    active: Optional[bool] = None


@router.patch("/specialties/{spec_id}")
async def update_specialty(spec_id: str, body: SpecialtyUpdate, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    s = await db.specialty.find_first(where={"id": spec_id, "clinic_id": ctx.clinic_id})
    if not s:
        raise http_error(403, "Especialidades padrão do sistema não podem ser alteradas") if await db.specialty.find_first(
            where={"id": spec_id, "clinic_id": None}
        ) else not_found("Especialidade")
    data = body.model_dump(exclude_none=True)
    if "name" in data:
        await _ensure_unique_specialty(ctx, data["name"], exclude_id=s.id)
    s = await db.specialty.update(where={"id": s.id}, data=data)
    await audit(ctx, "ATUALIZAR", "Specialty", s.id, data)
    return specialty_out(s)


# ---------------------------------------------------------------- médicos

class DoctorIn(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    crm: str = Field(min_length=3, max_length=10)
    crm_uf: str
    specialty_id: str
    rqe: Optional[str] = Field(default=None, max_length=20)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(default=None, max_length=20)
    link_existing: bool = Field(default=False, description="Vincular médico já existente (mesmo CRM/UF) a esta clínica")

    @field_validator("crm")
    @classmethod
    def _crm(cls, v: str) -> str:
        d = only_digits(v)
        if not d:
            raise ValueError("CRM deve conter números")
        return d

    @field_validator("crm_uf")
    @classmethod
    def _uf(cls, v: str) -> str:
        v = v.upper().strip()
        if v not in UFS:
            raise ValueError("UF inválida")
        return v


class DoctorUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=3, max_length=120)
    specialty_id: Optional[str] = None
    rqe: Optional[str] = Field(default=None, max_length=20)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(default=None, max_length=20)


class ScheduleIn(BaseModel):
    work_days: list[int] = Field(min_length=1)
    work_start: str
    work_end: str
    slot_minutes: int = Field(ge=5, le=240)
    consultation_price: Optional[Decimal] = Field(default=None, ge=0)

    @field_validator("work_days")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("dias devem estar entre 0 (domingo) e 6 (sábado)")
        return sorted(set(v))


async def _check_specialty(ctx: Ctx, spec_id: str) -> None:
    if not await db.specialty.find_first(where={"AND": [{"id": spec_id}, _spec_where(ctx)]}):
        raise http_error(422, "Especialidade inválida")


async def _doctor_in_clinic(ctx: Ctx, doctor_id: str):
    link = await db.doctorclinic.find_unique(
        where={"doctor_id_clinic_id": {"doctor_id": doctor_id, "clinic_id": ctx.clinic_id}},
        include={"doctor": {"include": {"specialty": True}}},
    )
    if not link:
        raise not_found("Médico")
    return link


@router.get("/doctors")
async def list_doctors(
    ctx: Ctx = Depends(need(Perm.CATALOG_READ)),
    specialty_id: Optional[str] = None,
    q: Optional[str] = None,
    include_inactive: bool = False,
):
    where: dict = {"clinic_id": ctx.clinic_id}
    if not include_inactive:
        where["active"] = True
    doctor_where: dict = {}
    if specialty_id:
        doctor_where["specialty_id"] = specialty_id
    if q:
        doctor_where["OR"] = [{"name": {"contains": q, "mode": "insensitive"}}, {"crm": {"contains": only_digits(q) or q}}]
    if doctor_where:
        where["doctor"] = {"is": doctor_where}
    links = await db.doctorclinic.find_many(where=where, include={"doctor": {"include": {"specialty": True}}})
    links.sort(key=lambda l: l.doctor.name.lower())
    return [doctor_out(l.doctor, l) for l in links]


@router.get("/doctors/by-specialty")
async def doctors_by_specialty(ctx: Ctx = Depends(need(Perm.CATALOG_READ))):
    """Lista os médicos ativos da clínica agrupados por especialidade."""
    links = await db.doctorclinic.find_many(
        where={"clinic_id": ctx.clinic_id, "active": True}, include={"doctor": {"include": {"specialty": True}}}
    )
    groups: dict[str, dict] = {}
    for l in links:
        s = l.doctor.specialty
        g = groups.setdefault(s.id, {"specialty": specialty_out(s), "doctors": []})
        g["doctors"].append(doctor_out(l.doctor, l))
    result = sorted(groups.values(), key=lambda g: g["specialty"]["name"])
    for g in result:
        g["doctors"].sort(key=lambda d: d["name"].lower())
    return result


@router.get("/doctors/lookup")
async def lookup_doctor(crm: str, uf: str, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    """Verifica se o CRM/UF já existe no sistema (RN-21). Retorna dados públicos do médico."""
    d = await db.doctor.find_unique(where={"crm_crm_uf": {"crm": only_digits(crm), "crm_uf": uf.upper()}}, include={"specialty": True})
    if not d:
        return {"exists": False}
    linked = await db.doctorclinic.find_unique(where={"doctor_id_clinic_id": {"doctor_id": d.id, "clinic_id": ctx.clinic_id}})
    return {"exists": True, "linked_here": bool(linked), "doctor": {"id": d.id, "name": d.name, "crm": d.crm, "crm_uf": d.crm_uf, "specialty": specialty_out(d.specialty)}}


@router.post("/doctors", status_code=201)
async def create_doctor(body: DoctorIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    existing = await db.doctor.find_unique(where={"crm_crm_uf": {"crm": body.crm, "crm_uf": body.crm_uf}})
    if existing:
        link = await db.doctorclinic.find_unique(where={"doctor_id_clinic_id": {"doctor_id": existing.id, "clinic_id": ctx.clinic_id}})
        if link:
            raise http_error(409, f"CRM {body.crm}/{body.crm_uf} já está cadastrado nesta clínica")
        if not body.link_existing:
            raise http_error(409, f"CRM {body.crm}/{body.crm_uf} já existe no sistema ({existing.name}). Confirme para vincular este médico à clínica.")
        link = await db.doctorclinic.create(data={"doctor_id": existing.id, "clinic_id": ctx.clinic_id})
        await audit(ctx, "VINCULAR", "Doctor", existing.id)
        link = await _doctor_in_clinic(ctx, existing.id)
        return doctor_out(link.doctor, link)
    await _check_specialty(ctx, body.specialty_id)
    data = body.model_dump(exclude={"link_existing"})
    try:
        doctor = await db.doctor.create(data=data)
    except UniqueViolationError:
        raise http_error(409, "CRM/UF já cadastrado")
    await db.doctorclinic.create(data={"doctor_id": doctor.id, "clinic_id": ctx.clinic_id})
    await audit(ctx, "CRIAR", "Doctor", doctor.id)
    link = await _doctor_in_clinic(ctx, doctor.id)
    return doctor_out(link.doctor, link)


@router.get("/doctors/{doctor_id}")
async def get_doctor(doctor_id: str, ctx: Ctx = Depends(need(Perm.CATALOG_READ))):
    link = await _doctor_in_clinic(ctx, doctor_id)
    return doctor_out(link.doctor, link)


@router.put("/doctors/{doctor_id}")
async def update_doctor(doctor_id: str, body: DoctorUpdate, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    await _doctor_in_clinic(ctx, doctor_id)
    # O cadastro do médico é compartilhado entre os vínculos: só a empresa a que ele pertence pode alterá-lo.
    account_id = await clinic_account_id(ctx.clinic_id)
    foreign = await db.doctorclinic.find_first(
        where={"doctor_id": doctor_id, "clinic": {"is": {"account_id": {"not": account_id}}}}
    )
    if foreign:
        raise http_error(403, "Este médico também atende em outra empresa; os dados cadastrais só podem ser alterados por ele")
    data = body.model_dump(exclude_none=True)
    if "specialty_id" in data:
        await _check_specialty(ctx, data["specialty_id"])
    await db.doctor.update(where={"id": doctor_id}, data=data)
    await audit(ctx, "ATUALIZAR", "Doctor", doctor_id, {"campos": sorted(data)})
    link = await _doctor_in_clinic(ctx, doctor_id)
    return doctor_out(link.doctor, link)


@router.put("/doctors/{doctor_id}/schedule")
async def update_schedule(doctor_id: str, body: ScheduleIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    link = await _doctor_in_clinic(ctx, doctor_id)
    try:
        if parse_hhmm(body.work_start) >= parse_hhmm(body.work_end):
            raise http_error(422, "Início do expediente deve ser antes do fim")
    except ValueError as exc:
        raise http_error(422, str(exc))
    await db.doctorclinic.update(where={"id": link.id}, data=body.model_dump())
    await audit(ctx, "ATUALIZAR_HORARIO", "Doctor", doctor_id, body.model_dump(mode="json"))
    link = await _doctor_in_clinic(ctx, doctor_id)
    return doctor_out(link.doctor, link)


class ActiveIn(BaseModel):
    active: bool


@router.patch("/doctors/{doctor_id}/active")
async def set_doctor_active(doctor_id: str, body: ActiveIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    """RN-23: médico nunca é excluído — inativa o vínculo com a clínica."""
    link = await _doctor_in_clinic(ctx, doctor_id)
    await db.doctorclinic.update(where={"id": link.id}, data={"active": body.active})
    await audit(ctx, "ATIVAR" if body.active else "INATIVAR", "Doctor", doctor_id)
    link = await _doctor_in_clinic(ctx, doctor_id)
    return doctor_out(link.doctor, link)


# ---------------------------------------------------------------- procedimentos

CATEGORIES = {"EXAME_LABORATORIAL", "EXAME_IMAGEM", "EXAME_CARDIOLOGICO", "PROCEDIMENTO_CLINICO", "OUTRO"}


class ProcedureIn(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    category: str
    duration_minutes: int = Field(ge=5, le=480)
    price: Decimal = Field(ge=0)
    preparation: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("category")
    @classmethod
    def _cat(cls, v: str) -> str:
        if v not in CATEGORIES:
            raise ValueError("categoria inválida")
        return v


@router.get("/procedures")
async def list_procedures(ctx: Ctx = Depends(need(Perm.CATALOG_READ)), category: Optional[str] = None, include_inactive: bool = False, q: Optional[str] = None):
    where: dict = {"clinic_id": ctx.clinic_id}
    if not include_inactive:
        where["active"] = True
    if category:
        where["category"] = category
    if q:
        where["name"] = {"contains": q, "mode": "insensitive"}
    items = await db.procedure.find_many(where=where, order={"name": "asc"})
    return [procedure_out(p) for p in items]


@router.post("/procedures", status_code=201)
async def create_procedure(body: ProcedureIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    p = await db.procedure.create(data={"clinic_id": ctx.clinic_id, **body.model_dump()})
    await audit(ctx, "CRIAR", "Procedure", p.id)
    return procedure_out(p)


@router.put("/procedures/{proc_id}")
async def update_procedure(proc_id: str, body: ProcedureIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    if not await db.procedure.find_first(where={"id": proc_id, "clinic_id": ctx.clinic_id}):
        raise not_found("Procedimento")
    p = await db.procedure.update(where={"id": proc_id}, data=body.model_dump())
    await audit(ctx, "ATUALIZAR", "Procedure", p.id)
    return procedure_out(p)


@router.patch("/procedures/{proc_id}/active")
async def set_procedure_active(proc_id: str, body: ActiveIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    if not await db.procedure.find_first(where={"id": proc_id, "clinic_id": ctx.clinic_id}):
        raise not_found("Procedimento")
    p = await db.procedure.update(where={"id": proc_id}, data={"active": body.active})
    await audit(ctx, "ATIVAR" if body.active else "INATIVAR", "Procedure", p.id)
    return procedure_out(p)


# ---------------------------------------------------------------- convênios (planos de saúde)

class HealthPlanIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    ans_code: Optional[str] = Field(default=None, max_length=20)


@router.get("/health-plans")
async def list_health_plans(ctx: Ctx = Depends(need(Perm.CATALOG_READ)), include_inactive: bool = False):
    where: dict = {"clinic_id": ctx.clinic_id}
    if not include_inactive:
        where["active"] = True
    return [health_plan_out(h) for h in await db.healthplan.find_many(where=where, order={"name": "asc"})]


@router.post("/health-plans", status_code=201)
async def create_health_plan(body: HealthPlanIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    h = await db.healthplan.create(data={"clinic_id": ctx.clinic_id, **body.model_dump()})
    await audit(ctx, "CRIAR", "HealthPlan", h.id)
    return health_plan_out(h)


@router.put("/health-plans/{plan_id}")
async def update_health_plan(plan_id: str, body: HealthPlanIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    if not await db.healthplan.find_first(where={"id": plan_id, "clinic_id": ctx.clinic_id}):
        raise not_found("Convênio")
    h = await db.healthplan.update(where={"id": plan_id}, data=body.model_dump())
    await audit(ctx, "ATUALIZAR", "HealthPlan", h.id)
    return health_plan_out(h)


@router.patch("/health-plans/{plan_id}/active")
async def set_health_plan_active(plan_id: str, body: ActiveIn, ctx: Ctx = Depends(need(Perm.CATALOG_WRITE))):
    if not await db.healthplan.find_first(where={"id": plan_id, "clinic_id": ctx.clinic_id}):
        raise not_found("Convênio")
    h = await db.healthplan.update(where={"id": plan_id}, data={"active": body.active})
    await audit(ctx, "ATIVAR" if body.active else "INATIVAR", "HealthPlan", h.id)
    return health_plan_out(h)
