"""Painel da plataforma: empresas clientes (tenants), filiais, usuários e planos.

Acesso exclusivo da equipe da plataforma: SUPORTE consulta (GET), ADMIN consulta e altera.
Estes endpoints NUNCA leem pacientes, agenda, prontuário, documentos ou financeiro das clínicas
(LGPD: mínimo necessário). Toda alteração é auditada.
"""
from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, EmailStr, Field

from ..audit import audit
from ..db import db
from ..billing import service as billing
from ..deps import AdminCtx, http_error, not_found, platform_admin, platform_reader
from ..security import hash_password, password_problems
from ..seed_defaults import seed_clinic_defaults
from ..serializers import clinic_out, iso
from ..tenancy import EXPIRING_DAYS, access_cutoff, active_user_ids, block_date, count_active_clinics, ensure_clinic_slot, ensure_user_slot, plan_status
from ..utils import as_date, date_to_db, format_cnpj, is_valid_cnpj, money, now_utc, only_digits, today
from .clinics import ROLES, ClinicIn, link_doctor

router = APIRouter(prefix="/admin", tags=["Administração da plataforma"])


async def _audit(a: AdminCtx, action: str, entity: str, entity_id: Optional[str], details: Optional[dict] = None, clinic_id: Optional[str] = None):
    await audit(None, action, entity, entity_id, details, user_id=a.user.id, user_name=a.user.name, ip=a.ip, clinic_id=clinic_id)


# ---------------------------------------------------------------- planos

class PlanIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    description: Optional[str] = Field(default=None, max_length=300)
    max_clinics: Optional[int] = Field(default=None, ge=1, description="Vazio = ilimitado")
    max_users: Optional[int] = Field(default=None, ge=1, description="Vazio = ilimitado")
    monthly_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    annual_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    active: bool = True


def plan_out(p, accounts: int | None = None) -> dict[str, Any]:
    out = {
        "id": p.id,
        "name": p.name,
        "description": p.description,
        "max_clinics": p.max_clinics,
        "max_users": p.max_users,
        "monthly_price": money(p.monthly_price),
        "annual_price": money(p.annual_price),
        "active": p.active,
    }
    if accounts is not None:
        out["accounts_count"] = accounts
    return out


@router.get("/plans")
async def list_plans(a: AdminCtx = Depends(platform_reader)):
    plans = await db.plan.find_many(order={"name": "asc"})
    return [plan_out(p, await db.account.count(where={"plan_id": p.id})) for p in plans]


@router.post("/plans", status_code=201)
async def create_plan(body: PlanIn, a: AdminCtx = Depends(platform_admin)):
    if await db.plan.find_unique(where={"name": body.name.strip()}):
        raise http_error(409, "Já existe um plano com este nome")
    p = await db.plan.create(data={**body.model_dump(), "name": body.name.strip()})
    await _audit(a, "CRIAR", "Plan", p.id, {"name": p.name})
    return plan_out(p, 0)


@router.put("/plans/{plan_id}")
async def update_plan(plan_id: str, body: PlanIn, a: AdminCtx = Depends(platform_admin)):
    p = await db.plan.find_unique(where={"id": plan_id})
    if not p:
        raise not_found("Plano")
    other = await db.plan.find_unique(where={"name": body.name.strip()})
    if other and other.id != plan_id:
        raise http_error(409, "Já existe um plano com este nome")
    p = await db.plan.update(where={"id": plan_id}, data={**body.model_dump(), "name": body.name.strip()})
    await _audit(a, "ATUALIZAR", "Plan", p.id, body.model_dump(mode="json"))
    return plan_out(p, await db.account.count(where={"plan_id": p.id}))


# ---------------------------------------------------------------- empresas clientes

class CompanyIn(BaseModel):
    name: str = Field(min_length=2, max_length=120, description="Nome fantasia")
    legal_name: Optional[str] = Field(default=None, max_length=150)
    cnpj: Optional[str] = Field(default=None, max_length=18)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(default=None, max_length=20)
    responsible_name: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=1000)
    plan_id: Optional[str] = None
    plan_expires_on: Optional[date] = None
    billing_cycle: Literal["MENSAL", "ANUAL"] = "MENSAL"
    billing_email: Optional[EmailStr] = None


class ManagerIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: Optional[str] = Field(default=None, max_length=128, description="Obrigatória se o usuário ainda não existir")


class AccountCreateIn(CompanyIn):
    first_clinic: ClinicIn
    manager: ManagerIn


class StatusIn(BaseModel):
    active: bool
    reason: Optional[str] = Field(default=None, max_length=300)


async def account_out(acc, with_usage: bool = True) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": acc.id,
        "name": acc.name,
        "legal_name": acc.legal_name,
        "cnpj": acc.cnpj,
        "email": acc.email,
        "phone": acc.phone,
        "responsible_name": acc.responsible_name,
        "notes": acc.notes,
        "active": acc.active,
        "suspended_reason": acc.suspended_reason,
        "plan": plan_out(acc.plan) if getattr(acc, "plan", None) else None,
        "plan_expires_on": as_date(acc.plan_expires_on).isoformat() if acc.plan_expires_on else None,
        "plan_status": plan_status(acc),
        "block_on": (lambda d: d.isoformat() if d else None)(block_date(acc)),
        "billing_cycle": str(acc.billing_cycle),
        "billing_email": acc.billing_email,
        "created_at": iso(acc.created_at),
    }
    if with_usage:
        out["clinics_count"] = await count_active_clinics(acc.id)
        out["users_count"] = len(await active_user_ids(acc.id))
    return out


async def _normalize_company(body: CompanyIn, account_id: Optional[str] = None) -> dict[str, Any]:
    data = body.model_dump(exclude={"first_clinic", "manager"})
    data["name"] = body.name.strip()
    if body.cnpj:
        if not is_valid_cnpj(body.cnpj):
            raise http_error(422, "CNPJ inválido")
        data["cnpj"] = format_cnpj(body.cnpj)
        other = await db.account.find_unique(where={"cnpj": data["cnpj"]})
        if other and other.id != account_id:
            raise http_error(409, f"CNPJ já cadastrado para a empresa {other.name}")
    else:
        data["cnpj"] = None
    if body.email:
        data["email"] = body.email.lower()
    if body.billing_email:
        data["billing_email"] = body.billing_email.lower()
    if body.plan_id:
        plan = await db.plan.find_unique(where={"id": body.plan_id})
        if not plan:
            raise not_found("Plano")
        if not plan.active:
            existing = await db.account.find_unique(where={"id": account_id}) if account_id else None
            if not existing or existing.plan_id != plan.id:
                raise http_error(422, "Plano inativo não pode ser atribuído")
    data["plan_expires_on"] = date_to_db(body.plan_expires_on)
    return data


@router.get("/summary")
async def summary(a: AdminCtx = Depends(platform_reader)):
    accounts = await db.account.find_many()
    statuses = [plan_status(x) for x in accounts if x.active]
    open_inv = await db.invoice.find_many(where={"status": "ABERTA"})
    month_start = today().replace(day=1)
    paid_month = await db.invoice.find_many(where={"status": "PAGA", "paid_at": {"gte": date_to_db(month_start)}})
    return {
        "accounts": len(accounts),
        "active": sum(1 for x in accounts if x.active),
        "suspended": sum(1 for x in accounts if not x.active),
        "grace": statuses.count("EM_CARENCIA"),
        "blocked": statuses.count("BLOQUEADO"),
        "expiring": statuses.count("VENCE_EM_BREVE"),
        "without_plan": statuses.count("SEM_PLANO"),
        "clinics": await db.clinic.count(where={"active": True, "account": {"is": {"active": True}}}),
        "users": await db.user.count(where={"active": True, "platform_role": None}),
        "invoices_open": len(open_inv),
        "invoices_open_amount": money(sum((i.amount for i in open_inv), Decimal(0))),
        "invoices_overdue": sum(1 for i in open_inv if as_date(i.due_date) < today()),
        "received_month": money(sum((i.paid_amount or i.amount for i in paid_month), Decimal(0))),
    }


@router.get("/accounts")
async def list_accounts(
    a: AdminCtx = Depends(platform_reader),
    q: Optional[str] = None,
    status: Literal["todas", "ativas", "suspensas", "em_carencia", "bloqueadas", "vence_em_breve", "sem_plano"] = "todas",
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    where: dict[str, Any] = {}
    if q and q.strip():
        term = q.strip()
        ors: list[dict] = [
            {"name": {"contains": term, "mode": "insensitive"}},
            {"legal_name": {"contains": term, "mode": "insensitive"}},
            {"email": {"contains": term, "mode": "insensitive"}},
        ]
        if only_digits(term):
            ors.append({"cnpj": {"contains": format_cnpj(term) if len(only_digits(term)) == 14 else term}})
        where["OR"] = ors
    if status == "ativas":
        where["active"] = True
    elif status == "suspensas":
        where["active"] = False
    elif status == "sem_plano":
        where.update({"active": True, "plan_id": None})
    elif status == "em_carencia":
        where.update({"active": True, "plan_id": {"not": None}, "plan_expires_on": {"lt": date_to_db(today()), "gte": date_to_db(access_cutoff())}})
    elif status == "bloqueadas":
        where.update({"active": True, "plan_id": {"not": None}, "plan_expires_on": {"lt": date_to_db(access_cutoff())}})
    elif status == "vence_em_breve":
        where.update(
            {
                "active": True,
                "plan_id": {"not": None},
                "plan_expires_on": {"gte": date_to_db(today()), "lte": date_to_db(today() + timedelta(days=EXPIRING_DAYS))},
            }
        )
    total = await db.account.count(where=where)
    rows = await db.account.find_many(
        where=where, include={"plan": True}, order={"name": "asc"}, skip=(page - 1) * page_size, take=page_size
    )
    return {"total": total, "items": [await account_out(r) for r in rows]}


async def _get_account(account_id: str):
    acc = await db.account.find_unique(where={"id": account_id}, include={"plan": True})
    if not acc:
        raise not_found("Empresa")
    return acc


async def _new_or_existing_user(name: str, email: str, password: Optional[str]):
    email = email.lower()
    user = await db.user.find_unique(where={"email": email})
    if user:
        if user.platform_role:
            raise http_error(422, "Usuários da equipe da plataforma não podem ser vinculados a clínicas de clientes")
        return user, False
    if not password:
        raise http_error(422, "Informe uma senha inicial para o novo usuário")
    problems = password_problems(password)
    if problems:
        raise http_error(422, "Senha fraca: " + ", ".join(problems))
    user = await db.user.create(data={"email": email, "name": name.strip(), "password_hash": hash_password(password), "must_change_password": True})
    return user, True


@router.post("/accounts", status_code=201)
async def create_account(body: AccountCreateIn, a: AdminCtx = Depends(platform_admin)):
    """Cadastra a empresa cliente com a primeira filial e o usuário gestor responsável."""
    data = await _normalize_company(body)
    existing = await db.user.find_unique(where={"email": body.manager.email.lower()})
    if existing and existing.platform_role:
        raise http_error(422, "Usuários da equipe da plataforma não podem ser vinculados a clínicas de clientes")
    if not existing:
        if not body.manager.password:
            raise http_error(422, "Informe uma senha inicial para o gestor")
        problems = password_problems(body.manager.password)
        if problems:
            raise http_error(422, "Senha fraca: " + ", ".join(problems))
    async with db.tx() as tx:
        acc = await tx.account.create(data=data)
        clinic = await tx.clinic.create(data={"account_id": acc.id, **body.first_clinic.model_dump()})
        user = existing or await tx.user.create(
            data={"email": body.manager.email.lower(), "name": body.manager.name.strip(), "password_hash": hash_password(body.manager.password), "must_change_password": True}
        )
        await tx.membership.create(data={"user_id": user.id, "clinic_id": clinic.id, "roles": ["GESTOR"]})
    await seed_clinic_defaults(clinic.id)
    await _audit(a, "CRIAR", "Account", acc.id, {"name": acc.name, "clinic_id": clinic.id, "manager": user.email, "existing_user": bool(existing)})
    return await account_out(await _get_account(acc.id))


@router.get("/accounts/{account_id}")
async def get_account(account_id: str, a: AdminCtx = Depends(platform_reader)):
    acc = await _get_account(account_id)
    clinics = await db.clinic.find_many(where={"account_id": account_id}, order={"created_at": "asc"})
    memberships = await db.membership.find_many(
        where={"clinic": {"is": {"account_id": account_id}}}, include={"user": True, "clinic": True}, order={"created_at": "asc"}
    )
    users: dict[str, dict] = {}
    for m in memberships:
        u = users.setdefault(
            m.user_id,
            {
                "id": m.user.id,
                "name": m.user.name,
                "email": m.user.email,
                "active": m.user.active,
                "last_login_at": iso(m.user.last_login_at),
                "doctor": None,
                "memberships": [],
            },
        )
        u["memberships"].append(
            {"id": m.id, "clinic_id": m.clinic_id, "clinic_name": m.clinic.name, "roles": [str(r) for r in m.roles], "active": m.active}
        )
    for uid, u in users.items():
        d = await db.doctor.find_unique(where={"user_id": uid})
        if d:
            u["doctor"] = {"id": d.id, "name": d.name, "crm": d.crm, "crm_uf": d.crm_uf}
    clinic_users = {c.id: sum(1 for m in memberships if m.clinic_id == c.id and m.active) for c in clinics}
    return {
        **(await account_out(acc)),
        "clinics": [{**clinic_out(c), "active": c.active, "users_count": clinic_users[c.id]} for c in clinics],
        "users": sorted(users.values(), key=lambda u: u["name"].lower()),
    }


@router.put("/accounts/{account_id}")
async def update_account(account_id: str, body: CompanyIn, a: AdminCtx = Depends(platform_admin)):
    await _get_account(account_id)
    data = await _normalize_company(body, account_id)
    await db.account.update(where={"id": account_id}, data=data)
    await _audit(a, "ATUALIZAR", "Account", account_id, body.model_dump(mode="json", exclude={"notes"}))
    return await account_out(await _get_account(account_id))


@router.post("/accounts/{account_id}/status")
async def set_account_status(account_id: str, body: StatusIn, a: AdminCtx = Depends(platform_admin)):
    """Suspender bloqueia o acesso de todos os usuários às filiais da empresa. Nada é excluído."""
    await _get_account(account_id)
    if not body.active and not (body.reason and body.reason.strip()):
        raise http_error(422, "Informe o motivo da suspensão")
    await db.account.update(
        where={"id": account_id},
        data={"active": body.active, "suspended_reason": None if body.active else body.reason.strip()},
    )
    await _audit(a, "REATIVAR" if body.active else "SUSPENDER", "Account", account_id, {"reason": body.reason})
    return await account_out(await _get_account(account_id))


# ---------------------------------------------------------------- filiais

class BranchIn(ClinicIn):
    gestor_user_ids: list[str] = Field(default_factory=list, description="Usuários da empresa que serão gestores da nova filial")


async def _account_user_ids(account_id: str) -> set[str]:
    rows = await db.membership.find_many(where={"clinic": {"is": {"account_id": account_id}}})
    return {m.user_id for m in rows}


@router.post("/accounts/{account_id}/clinics", status_code=201)
async def create_branch(account_id: str, body: BranchIn, a: AdminCtx = Depends(platform_admin)):
    await _get_account(account_id)
    await ensure_clinic_slot(account_id)
    known = await _account_user_ids(account_id)
    unknown = [u for u in body.gestor_user_ids if u not in known]
    if unknown:
        raise http_error(422, "Gestor informado não pertence a esta empresa")
    clinic = await db.clinic.create(data={"account_id": account_id, **body.model_dump(exclude={"gestor_user_ids"})})
    for uid in dict.fromkeys(body.gestor_user_ids):
        await db.membership.create(data={"user_id": uid, "clinic_id": clinic.id, "roles": ["GESTOR"]})
    await seed_clinic_defaults(clinic.id)
    await _audit(a, "CRIAR", "Clinic", clinic.id, {"account_id": account_id, "gestores": body.gestor_user_ids}, clinic_id=clinic.id)
    return {**clinic_out(clinic), "active": clinic.active}


async def _get_clinic(clinic_id: str):
    c = await db.clinic.find_unique(where={"id": clinic_id})
    if not c:
        raise not_found("Filial")
    return c


@router.put("/clinics/{clinic_id}")
async def update_branch(clinic_id: str, body: ClinicIn, a: AdminCtx = Depends(platform_admin)):
    await _get_clinic(clinic_id)
    c = await db.clinic.update(where={"id": clinic_id}, data=body.model_dump())
    await _audit(a, "ATUALIZAR", "Clinic", c.id, clinic_id=c.id)
    return {**clinic_out(c), "active": c.active}


@router.post("/clinics/{clinic_id}/status")
async def set_branch_status(clinic_id: str, body: StatusIn, a: AdminCtx = Depends(platform_admin)):
    """Inativar a filial bloqueia o acesso a ela (RN: nada é excluído)."""
    c = await _get_clinic(clinic_id)
    if body.active and not c.active:
        await ensure_clinic_slot(c.account_id)
    if not body.active and c.active and await count_active_clinics(c.account_id) <= 1:
        raise http_error(422, "A empresa precisa ter ao menos uma filial ativa. Para bloquear tudo, suspenda a empresa.")
    c = await db.clinic.update(where={"id": clinic_id}, data={"active": body.active})
    await _audit(a, "REATIVAR" if body.active else "INATIVAR", "Clinic", c.id, {"reason": body.reason}, clinic_id=c.id)
    return {**clinic_out(c), "active": c.active}


@router.get("/clinics/{clinic_id}/doctors")
async def branch_doctors(clinic_id: str, a: AdminCtx = Depends(platform_reader)):
    """Somente identificação do médico, para vincular ao usuário de perfil Médico."""
    await _get_clinic(clinic_id)
    docs = await db.doctor.find_many(where={"active": True, "clinics": {"some": {"clinic_id": clinic_id}}}, order={"name": "asc"})
    return [{"id": d.id, "name": d.name, "crm": d.crm, "crm_uf": d.crm_uf, "user_id": d.user_id} for d in docs]


# ---------------------------------------------------------------- usuários da empresa

class AccessIn(BaseModel):
    clinic_id: str
    roles: list[str] = Field(min_length=1)
    active: bool = True
    doctor_id: Optional[str] = None


class UserCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: Optional[str] = Field(default=None, max_length=128)
    access: list[AccessIn] = Field(min_length=1)


class UserUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    access: list[AccessIn] = Field(default_factory=list, description="Acessos às filiais; filiais omitidas ficam com o acesso inativado")


class PasswordIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)


def _roles(roles: list[str]) -> list[str]:
    bad = [r for r in roles if r not in ROLES]
    if bad:
        raise http_error(422, f"Perfis inválidos: {', '.join(bad)}")
    return sorted(set(roles))


async def _apply_access(account_id: str, user_id: str, access: list[AccessIn]) -> list[dict]:
    clinic_ids = {c.id for c in await db.clinic.find_many(where={"account_id": account_id})}
    seen: set[str] = set()
    for item in access:
        if item.clinic_id not in clinic_ids:
            raise http_error(422, "Filial informada não pertence a esta empresa")
        if item.clinic_id in seen:
            raise http_error(422, "Filial repetida na lista de acessos")
        seen.add(item.clinic_id)
    if any(i.active for i in access):
        await ensure_user_slot(account_id, user_id)
    changes = []
    for item in access:
        roles = _roles(item.roles)
        if item.active:
            await link_doctor(item.clinic_id, user_id, item.doctor_id, roles)
        m = await db.membership.find_unique(where={"user_id_clinic_id": {"user_id": user_id, "clinic_id": item.clinic_id}})
        if m:
            await db.membership.update(where={"id": m.id}, data={"roles": roles, "active": item.active})
        else:
            await db.membership.create(data={"user_id": user_id, "clinic_id": item.clinic_id, "roles": roles, "active": item.active})
        changes.append({"clinic_id": item.clinic_id, "roles": roles, "active": item.active})
    # Filiais omitidas: o acesso é inativado (nunca excluído).
    omitted = await db.membership.find_many(
        where={"user_id": user_id, "active": True, "clinic": {"is": {"account_id": account_id}}, "clinic_id": {"not_in": list(seen)}}
    )
    for m in omitted:
        await db.membership.update(where={"id": m.id}, data={"active": False})
        changes.append({"clinic_id": m.clinic_id, "active": False})
    return changes


@router.post("/accounts/{account_id}/users", status_code=201)
async def create_account_user(account_id: str, body: UserCreateIn, a: AdminCtx = Depends(platform_admin)):
    await _get_account(account_id)
    if any(i.active for i in body.access):
        existing = await db.user.find_unique(where={"email": body.email.lower()})
        await ensure_user_slot(account_id, existing.id if existing else None)
    if body.email.lower() in {u.email for u in await db.user.find_many(where={"id": {"in": list(await _account_user_ids(account_id))}})}:
        raise http_error(409, "Usuário já pertence a esta empresa. Edite os acessos dele.")
    user, created = await _new_or_existing_user(body.name, body.email, body.password)
    changes = await _apply_access(account_id, user.id, body.access)
    await _audit(a, "CRIAR", "User", user.id, {"account_id": account_id, "email": user.email, "new_user": created, "access": changes})
    return {"id": user.id, "name": user.name, "email": user.email, "created": created}


async def _account_user(account_id: str, user_id: str):
    if user_id not in await _account_user_ids(account_id):
        raise not_found("Usuário")
    return await db.user.find_unique(where={"id": user_id})


@router.put("/accounts/{account_id}/users/{user_id}")
async def update_account_user(account_id: str, user_id: str, body: UserUpdateIn, a: AdminCtx = Depends(platform_admin)):
    await _get_account(account_id)
    user = await _account_user(account_id, user_id)
    if body.name and body.name.strip() != user.name:
        await db.user.update(where={"id": user_id}, data={"name": body.name.strip()})
    changes = await _apply_access(account_id, user_id, body.access)
    await _audit(a, "ATUALIZAR", "User", user_id, {"account_id": account_id, "name": body.name, "access": changes})
    return {"ok": True}


@router.post("/accounts/{account_id}/users/{user_id}/password", status_code=204)
async def reset_user_password(account_id: str, user_id: str, body: PasswordIn, a: AdminCtx = Depends(platform_admin)):
    """Define uma senha provisória (troca obrigatória no próximo acesso) e encerra as sessões abertas."""
    await _get_account(account_id)
    await _account_user(account_id, user_id)
    problems = password_problems(body.password)
    if problems:
        raise http_error(422, "Senha fraca: " + ", ".join(problems))
    await db.user.update(where={"id": user_id}, data={"password_hash": hash_password(body.password), "must_change_password": True})
    await db.refreshtoken.update_many(where={"user_id": user_id, "revoked_at": None}, data={"revoked_at": now_utc()})
    await _audit(a, "REDEFINIR_SENHA", "User", user_id, {"account_id": account_id})


# ---------------------------------------------------------------- cobrança (faturas)

class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


class ManualPaymentIn(BaseModel):
    note: str = Field(min_length=3, max_length=300, description="Ex.: transferência recebida em 10/12")
    paid_on: Optional[date] = None


async def _get_invoice(invoice_id: str):
    inv = await db.invoice.find_unique(where={"id": invoice_id})
    if not inv:
        raise not_found("Fatura")
    return inv


@router.get("/invoices")
async def list_invoices(
    a: AdminCtx = Depends(platform_reader),
    status: Literal["todas", "abertas", "vencidas", "pagas", "canceladas"] = "abertas",
    account_id: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=100),
):
    where: dict[str, Any] = {}
    if account_id:
        where["account_id"] = account_id
    if status == "abertas":
        where["status"] = "ABERTA"
    elif status == "vencidas":
        where.update({"status": "ABERTA", "due_date": {"lt": date_to_db(today())}})
    elif status == "pagas":
        where["status"] = "PAGA"
    elif status == "canceladas":
        where["status"] = "CANCELADA"
    total = await db.invoice.count(where=where)
    rows = await db.invoice.find_many(
        where=where, include={"account": True}, order=[{"due_date": "desc"}, {"number": "desc"}], skip=(page - 1) * page_size, take=page_size
    )
    return {"total": total, "items": [billing.invoice_out(r, with_account=True) for r in rows]}


@router.post("/accounts/{account_id}/invoices", status_code=201)
async def admin_generate_invoice(account_id: str, a: AdminCtx = Depends(platform_admin)):
    inv = await billing.generate_invoice(account_id, actor_id=a.user.id, actor_name=a.user.name, ip=a.ip)
    return billing.invoice_out(inv)


@router.post("/invoices/{invoice_id}/cancel")
async def admin_cancel_invoice(invoice_id: str, body: CancelIn, a: AdminCtx = Depends(platform_admin)):
    inv = await billing.cancel_invoice(await _get_invoice(invoice_id), reason=body.reason.strip(), actor_id=a.user.id, actor_name=a.user.name, ip=a.ip)
    return billing.invoice_out(inv)


@router.post("/invoices/{invoice_id}/mark-paid")
async def admin_mark_paid(invoice_id: str, body: ManualPaymentIn, a: AdminCtx = Depends(platform_admin)):
    from datetime import datetime, time, timezone

    paid_at = datetime.combine(body.paid_on, time(12), tzinfo=timezone.utc) if body.paid_on else None
    inv = await billing.mark_paid_manually(await _get_invoice(invoice_id), note=body.note.strip(), paid_at=paid_at,
                                           actor_id=a.user.id, actor_name=a.user.name, ip=a.ip)
    return billing.invoice_out(inv)


@router.post("/billing/run")
async def admin_run_billing(a: AdminCtx = Depends(platform_admin)):
    """Executa agora a rotina que gera as faturas do próximo período (também roda automaticamente)."""
    created = await billing.run_billing_cycle()
    await _audit(a, "EXECUTAR_ROTINA_COBRANCA", "Invoice", None, {"created": created})
    return {"created": created}


# ---------------------------------------------------------------- equipe da plataforma

class StaffIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: Literal["SUPORTE", "ADMIN"]


class StaffUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    role: Optional[Literal["SUPORTE", "ADMIN"]] = None
    active: Optional[bool] = None


def staff_out(u) -> dict[str, Any]:
    return {
        "id": u.id, "name": u.name, "email": u.email, "role": str(u.platform_role), "active": u.active,
        "must_change_password": u.must_change_password, "last_login_at": iso(u.last_login_at),
    }


@router.get("/staff")
async def list_staff(a: AdminCtx = Depends(platform_reader)):
    rows = await db.user.find_many(where={"platform_role": {"not": None}}, order={"name": "asc"})
    return [staff_out(u) for u in rows]


@router.post("/staff", status_code=201)
async def create_staff(body: StaffIn, a: AdminCtx = Depends(platform_admin)):
    email = body.email.lower()
    if await db.user.find_unique(where={"email": email}):
        raise http_error(409, "Já existe um usuário com este e-mail. A equipe da plataforma usa e-mails próprios, sem vínculo com clínicas.")
    problems = password_problems(body.password)
    if problems:
        raise http_error(422, "Senha fraca: " + ", ".join(problems))
    u = await db.user.create(
        data={"email": email, "name": body.name.strip(), "password_hash": hash_password(body.password), "platform_role": body.role, "must_change_password": True}
    )
    await _audit(a, "CRIAR", "PlatformStaff", u.id, {"email": email, "role": body.role})
    return staff_out(u)


async def _active_admins() -> int:
    return await db.user.count(where={"platform_role": "ADMIN", "active": True})


@router.put("/staff/{user_id}")
async def update_staff(user_id: str, body: StaffUpdate, a: AdminCtx = Depends(platform_admin)):
    u = await db.user.find_unique(where={"id": user_id})
    if not u or not u.platform_role:
        raise not_found("Membro da equipe")
    data: dict[str, Any] = {}
    if body.name:
        data["name"] = body.name.strip()
    losing_admin = str(u.platform_role) == "ADMIN" and u.active and ((body.role and body.role != "ADMIN") or body.active is False)
    if losing_admin:
        if user_id == a.user.id:
            raise http_error(422, "Você não pode remover o seu próprio nível de administrador nem se inativar")
        if await _active_admins() <= 1:
            raise http_error(422, "A plataforma precisa de pelo menos um administrador ativo")
    if body.role:
        data["platform_role"] = body.role
    if body.active is not None:
        data["active"] = body.active
    u = await db.user.update(where={"id": user_id}, data=data)
    if body.active is False:
        await db.refreshtoken.update_many(where={"user_id": user_id, "revoked_at": None}, data={"revoked_at": now_utc()})
    await _audit(a, "ATUALIZAR", "PlatformStaff", user_id, body.model_dump(exclude_none=True))
    return staff_out(u)


@router.post("/staff/{user_id}/password", status_code=204)
async def reset_staff_password(user_id: str, body: PasswordIn, a: AdminCtx = Depends(platform_admin)):
    u = await db.user.find_unique(where={"id": user_id})
    if not u or not u.platform_role:
        raise not_found("Membro da equipe")
    problems = password_problems(body.password)
    if problems:
        raise http_error(422, "Senha fraca: " + ", ".join(problems))
    await db.user.update(where={"id": user_id}, data={"password_hash": hash_password(body.password), "must_change_password": True})
    await db.refreshtoken.update_many(where={"user_id": user_id, "revoked_at": None}, data={"revoked_at": now_utc()})
    await _audit(a, "REDEFINIR_SENHA", "PlatformStaff", user_id)
