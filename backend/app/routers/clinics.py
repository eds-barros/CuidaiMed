"""Clínicas, membros (usuários e perfis) e auditoria — RN-00, RN-10, RN-11."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, EmailStr, Field

from ..audit import audit
from ..db import db
from ..deps import Ctx, clinic_ctx, http_error, need, not_found
from ..permissions import Perm
from ..security import hash_password, password_problems
from ..seed_defaults import seed_clinic_defaults
from ..serializers import clinic_out, iso
from ..tenancy import active_user_ids, clinic_account_id, count_active_clinics, ensure_clinic_slot, ensure_user_slot
from ..utils import as_date

router = APIRouter(tags=["Clínicas e usuários"])

ROLES = {"GESTOR", "SECRETARIA", "MEDICO"}


class ClinicIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    cnpj: Optional[str] = Field(default=None, max_length=18)
    phone: Optional[str] = Field(default=None, max_length=20)
    email: Optional[EmailStr] = None
    cep: Optional[str] = Field(default=None, max_length=9)
    street: Optional[str] = Field(default=None, max_length=150)
    number: Optional[str] = Field(default=None, max_length=20)
    complement: Optional[str] = Field(default=None, max_length=80)
    district: Optional[str] = Field(default=None, max_length=80)
    city: Optional[str] = Field(default=None, max_length=80)
    uf: Optional[str] = Field(default=None, max_length=2)


class MemberIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: Optional[str] = Field(default=None, max_length=128, description="Obrigatória se o usuário ainda não existir")
    roles: list[str] = Field(min_length=1)
    doctor_id: Optional[str] = None


class MemberUpdate(BaseModel):
    roles: Optional[list[str]] = None
    active: Optional[bool] = None
    doctor_id: Optional[str] = None


def _check_roles(roles: list[str]) -> list[str]:
    bad = [r for r in roles if r not in ROLES]
    if bad:
        raise http_error(422, f"Perfis inválidos: {', '.join(bad)}")
    return sorted(set(roles))


@router.get("/clinics/current")
async def current_clinic(ctx: Ctx = Depends(clinic_ctx)):
    clinic = await db.clinic.find_unique(where={"id": ctx.clinic_id}, include={"account": {"include": {"plan": True}}})
    acc = clinic.account
    account = None
    if ctx.can(Perm.CLINIC_ADMIN):
        account = {
            "name": acc.name,
            "plan": acc.plan.name if acc.plan else None,
            "max_clinics": acc.plan.max_clinics if acc.plan else None,
            "max_users": acc.plan.max_users if acc.plan else None,
            "plan_expires_on": as_date(acc.plan_expires_on).isoformat() if acc.plan_expires_on else None,
            "clinics_count": await count_active_clinics(acc.id),
            "users_count": len(await active_user_ids(acc.id)),
        }
    return {
        **clinic_out(clinic),
        "account": account,
        "my_roles": ctx.roles,
        "my_doctor_id": ctx.doctor_id,
        "my_permissions": sorted(p.value for p in ctx.perms),
    }


@router.put("/clinics/current")
async def update_clinic(body: ClinicIn, ctx: Ctx = Depends(need(Perm.CLINIC_ADMIN))):
    clinic = await db.clinic.update(where={"id": ctx.clinic_id}, data=body.model_dump())
    await audit(ctx, "ATUALIZAR", "Clinic", clinic.id)
    return clinic_out(clinic)


@router.post("/clinics", status_code=201)
async def create_clinic(body: ClinicIn, ctx: Ctx = Depends(need(Perm.CLINIC_ADMIN))):
    """RN-10: a conta pode ter várias clínicas. O gestor que cria vira gestor da nova clínica."""
    current = await db.clinic.find_unique(where={"id": ctx.clinic_id})
    await ensure_clinic_slot(current.account_id)
    clinic = await db.clinic.create(data={"account_id": current.account_id, **body.model_dump()})
    await db.membership.create(data={"user_id": ctx.user.id, "clinic_id": clinic.id, "roles": ["GESTOR"]})
    await seed_clinic_defaults(clinic.id)
    await audit(ctx, "CRIAR", "Clinic", clinic.id, clinic_id=clinic.id)
    return clinic_out(clinic)


async def _member_out(m) -> dict:
    doctor = await db.doctor.find_unique(where={"user_id": m.user_id})
    return {
        "id": m.id,
        "user_id": m.user_id,
        "name": m.user.name,
        "email": m.user.email,
        "roles": [str(r) for r in m.roles],
        "active": m.active,
        "doctor": {"id": doctor.id, "name": doctor.name, "crm": doctor.crm, "crm_uf": doctor.crm_uf} if doctor else None,
        "last_login_at": iso(m.user.last_login_at),
    }


@router.get("/members")
async def list_members(ctx: Ctx = Depends(need(Perm.CLINIC_ADMIN))):
    members = await db.membership.find_many(where={"clinic_id": ctx.clinic_id}, include={"user": True}, order={"created_at": "asc"})
    return [await _member_out(m) for m in members]


async def link_doctor(clinic_id: str, user_id: str, doctor_id: Optional[str], roles: list[str]) -> None:
    if "MEDICO" not in roles:
        return
    if not doctor_id:
        existing = await db.doctor.find_unique(where={"user_id": user_id})
        if existing:
            return
        raise http_error(422, "Perfil Médico exige vincular o usuário a um médico cadastrado na clínica")
    doctor = await db.doctor.find_first(where={"id": doctor_id, "clinics": {"some": {"clinic_id": clinic_id}}})
    if not doctor:
        raise not_found("Médico")
    if doctor.user_id and doctor.user_id != user_id:
        raise http_error(409, "Este médico já está vinculado a outro usuário")
    other = await db.doctor.find_unique(where={"user_id": user_id})
    if other and other.id != doctor.id:
        raise http_error(409, "Este usuário já está vinculado a outro médico")
    await db.doctor.update(where={"id": doctor.id}, data={"user_id": user_id})


@router.post("/members", status_code=201)
async def add_member(body: MemberIn, ctx: Ctx = Depends(need(Perm.CLINIC_ADMIN))):
    roles = _check_roles(body.roles)
    email = body.email.lower()
    user = await db.user.find_unique(where={"email": email})
    if not user:
        if not body.password:
            raise http_error(422, "Informe uma senha inicial para o novo usuário")
        problems = password_problems(body.password)
        if problems:
            raise http_error(422, "Senha fraca: " + ", ".join(problems))
        # Senha inicial definida pelo gestor: o usuário troca no primeiro acesso.
        user = await db.user.create(data={"email": email, "name": body.name, "password_hash": hash_password(body.password), "must_change_password": True})
    if await db.membership.find_unique(where={"user_id_clinic_id": {"user_id": user.id, "clinic_id": ctx.clinic_id}}):
        raise http_error(409, "Usuário já pertence a esta clínica")
    await ensure_user_slot(await clinic_account_id(ctx.clinic_id), user.id)
    await link_doctor(ctx.clinic_id, user.id, body.doctor_id, roles)
    m = await db.membership.create(data={"user_id": user.id, "clinic_id": ctx.clinic_id, "roles": roles}, include={"user": True})
    await audit(ctx, "CRIAR", "Membership", m.id, {"roles": roles, "email": email})
    return await _member_out(m)


@router.patch("/members/{member_id}")
async def update_member(member_id: str, body: MemberUpdate, ctx: Ctx = Depends(need(Perm.CLINIC_ADMIN))):
    m = await db.membership.find_first(where={"id": member_id, "clinic_id": ctx.clinic_id})
    if not m:
        raise not_found("Membro")
    data: dict = {}
    if body.roles is not None:
        roles = _check_roles(body.roles)
        if m.user_id == ctx.user.id and "GESTOR" not in roles:
            raise http_error(422, "Você não pode remover o seu próprio perfil de gestor")
        await link_doctor(ctx.clinic_id, m.user_id, body.doctor_id, roles)
        data["roles"] = roles
    if body.active is not None:
        if m.user_id == ctx.user.id and not body.active:
            raise http_error(422, "Você não pode inativar o seu próprio acesso")
        if body.active and not m.active:
            await ensure_user_slot(await clinic_account_id(ctx.clinic_id), m.user_id)
        data["active"] = body.active
    m = await db.membership.update(where={"id": m.id}, data=data, include={"user": True})
    await audit(ctx, "ATUALIZAR", "Membership", m.id, {k: v for k, v in data.items()})
    return await _member_out(m)


@router.get("/audit-logs")
async def audit_logs(
    ctx: Ctx = Depends(need(Perm.AUDIT_READ)),
    entity: Optional[str] = None,
    action: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    where: dict = {"clinic_id": ctx.clinic_id}
    if entity:
        where["entity"] = entity
    if action:
        where["action"] = action
    total = await db.auditlog.count(where=where)
    rows = await db.auditlog.find_many(where=where, order={"created_at": "desc"}, skip=(page - 1) * page_size, take=page_size)
    return {
        "total": total,
        "items": [
            {
                "id": str(r.id),
                "user_name": r.user_name,
                "action": r.action,
                "entity": r.entity,
                "entity_id": r.entity_id,
                "ip": r.ip,
                "created_at": iso(r.created_at),
            }
            for r in rows
        ],
    }
