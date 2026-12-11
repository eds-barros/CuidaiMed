"""Autenticação: cadastro de conta, login, refresh com rotação e logout."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, EmailStr, Field

from ..audit import audit
from ..config import settings
from ..db import db
from ..deps import AuthUser, active_membership_where, client_ip, current_user, http_error
from ..security import (
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    password_problems,
    refresh_expiry,
    verify_password,
)
from ..ratelimit import RateLimiter
from ..seed_defaults import seed_clinic_defaults
from ..tenancy import block_date, plan_status
from ..utils import as_date, now_utc

router = APIRouter(prefix="/auth", tags=["Autenticação"])

REFRESH_COOKIE = "cm_refresh"
# Falhas de login por e-mail (contra força bruta vinda de vários IPs) e tentativas por IP.
_login_fail_by_email = RateLimiter(settings.login_rate_limit, 15 * 60)
_login_by_ip = RateLimiter(settings.login_rate_limit * 5, 60)
_password_change = RateLimiter(settings.login_rate_limit, 15 * 60)
# Hash de referência: e-mail inexistente custa o mesmo tempo que senha errada (não revela quem existe).
_DUMMY_HASH = hash_password("cuidaimed-usuario-inexistente")


class RegisterIn(BaseModel):
    account_name: str = Field(min_length=2, max_length=120)
    clinic_name: str = Field(min_length=2, max_length=120)
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


async def _account_situation(user_id: str) -> tuple[list[dict], list[dict]]:
    """Empresas do usuário (vínculo ativo em filial ativa) que estão bloqueadas ou perto de bloquear.

    blocked: SUSPENSA (decisão da plataforma) ou PLANO_VENCIDO (passou a carência). Gestor de empresa com
             plano vencido pode pagar (can_pay) — é a única forma de regularizar.
    alerts:  para gestores, plano vencendo ou em carência, com a data do bloqueio.
    """
    rows = await db.membership.find_many(
        where={"user_id": user_id, "active": True, "clinic": {"is": {"active": True}}},
        include={"clinic": {"include": {"account": True}}},
    )
    accounts: dict[str, dict] = {}
    for m in rows:
        acc = m.clinic.account
        entry = accounts.setdefault(acc.id, {"account": acc, "manager": False})
        entry["manager"] = entry["manager"] or "GESTOR" in [str(r) for r in m.roles]
    blocked, alerts = [], []
    for acc_id, e in accounts.items():
        acc, manager = e["account"], e["manager"]
        status_ = plan_status(acc)
        base = {"account_id": acc_id, "name": acc.name, "is_manager": manager}
        if not acc.active:
            blocked.append({**base, "reason": "SUSPENSA", "can_pay": False})
        elif status_ == "BLOQUEADO":
            blocked.append({**base, "reason": "PLANO_VENCIDO", "can_pay": manager})
        elif manager and status_ in ("VENCE_EM_BREVE", "EM_CARENCIA"):
            bd = block_date(acc)
            alerts.append({**base, "status": status_, "plan_expires_on": as_date(acc.plan_expires_on).isoformat(), "block_on": bd.isoformat() if bd else None})
    return blocked, alerts


async def _session_payload(user_id: str) -> dict:
    user = await db.user.find_unique(where={"id": user_id})
    memberships = await db.membership.find_many(
        where=active_membership_where(user_id),
        include={"clinic": True},
        order={"created_at": "asc"},
    )
    doctor = await db.doctor.find_unique(where={"user_id": user_id})
    blocked, alerts = await _account_situation(user_id)
    return {
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "doctor_id": doctor.id if doctor else None,
            "platform_role": str(user.platform_role) if user.platform_role else None,
            "must_change_password": user.must_change_password,
        },
        "clinics": [
            {"id": m.clinic.id, "name": m.clinic.name, "account_id": m.clinic.account_id, "roles": [str(r) for r in m.roles]}
            for m in memberships
        ],
        "blocked_accounts": blocked,
        "billing_alerts": alerts,
    }


async def _issue(response: Response, request: Request, user_id: str, family_id: str | None = None) -> dict:
    token = new_refresh_token()
    await db.refreshtoken.create(
        data={
            "user_id": user_id,
            "token_hash": hash_token(token),
            "family_id": family_id or uuid.uuid4().hex,
            "expires_at": refresh_expiry(),
            "user_agent": (request.headers.get("user-agent") or "")[:250],
            "ip": client_ip(request),
        }
    )
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        max_age=settings.refresh_token_days * 86400,
        path="/api/v1/auth",
    )
    access, ttl = create_access_token(user_id)
    return {"access_token": access, "token_type": "bearer", "expires_in": ttl, **(await _session_payload(user_id))}


@router.post("/register", status_code=201)
async def register(body: RegisterIn, request: Request, response: Response):
    problems = password_problems(body.password)
    if problems:
        raise http_error(422, "Senha fraca: " + ", ".join(problems))
    email = body.email.lower()
    if await db.user.find_unique(where={"email": email}):
        raise http_error(409, "Já existe um usuário com este e-mail")
    async with db.tx() as tx:
        account = await tx.account.create(data={"name": body.account_name})
        clinic = await tx.clinic.create(data={"account_id": account.id, "name": body.clinic_name})
        user = await tx.user.create(data={"email": email, "name": body.name, "password_hash": hash_password(body.password)})
        await tx.membership.create(data={"user_id": user.id, "clinic_id": clinic.id, "roles": ["GESTOR"]})
    await seed_clinic_defaults(clinic.id)
    await audit(None, "CRIAR_CONTA", "Clinic", clinic.id, clinic_id=clinic.id, user_id=user.id, user_name=user.name, ip=client_ip(request))
    return await _issue(response, request, user.id)


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response):
    email = body.email.lower()
    ip = client_ip(request) or "?"
    if _login_by_ip.hit(ip) or _login_fail_by_email.blocked(email):
        raise http_error(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.")
    user = await db.user.find_unique(where={"email": email})
    password_ok = verify_password(body.password, user.password_hash if user else _DUMMY_HASH)
    if not user or not user.active or not password_ok:
        _login_fail_by_email.hit(email)
        await audit(None, "LOGIN_FALHOU", "User", user.id if user else None, user_id=user.id if user else None, ip=client_ip(request), details={"email": email})
        raise http_error(status.HTTP_401_UNAUTHORIZED, "E-mail ou senha inválidos")
    if not user.platform_role and not await db.membership.count(where=active_membership_where(user.id)):
        blocked, _ = await _account_situation(user.id)
        # Sem nenhuma filial liberada: só entra quem pode regularizar (gestor de empresa com plano vencido).
        if blocked and not any(b["can_pay"] for b in blocked):
            reason = "SUSPENSA" if any(b["reason"] == "SUSPENSA" for b in blocked) else "PLANO_VENCIDO"
            await audit(None, f"LOGIN_BLOQUEADO_{reason}", "User", user.id, user_id=user.id, user_name=user.name, ip=client_ip(request))
            raise http_error(
                status.HTTP_403_FORBIDDEN,
                "O acesso da sua empresa está suspenso. Entre em contato com o suporte da plataforma."
                if reason == "SUSPENSA"
                else "O plano da sua empresa venceu e o acesso foi bloqueado. Peça ao gestor da clínica para regularizar o pagamento.",
            )
    _login_fail_by_email.reset(email)
    await db.user.update(where={"id": user.id}, data={"last_login_at": now_utc()})
    await audit(None, "LOGIN", "User", user.id, user_id=user.id, user_name=user.name, ip=client_ip(request))
    return await _issue(response, request, user.id)


@router.post("/refresh")
async def refresh(request: Request, response: Response):
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise http_error(401, "Sessão expirada")
    stored = await db.refreshtoken.find_unique(where={"token_hash": hash_token(token)})
    if not stored:
        raise http_error(401, "Sessão expirada")
    if stored.revoked_at is not None:
        # Reuso de token já rotacionado: possível roubo — revoga toda a família.
        await db.refreshtoken.update_many(where={"family_id": stored.family_id, "revoked_at": None}, data={"revoked_at": now_utc()})
        await audit(None, "REFRESH_REUSO_DETECTADO", "User", stored.user_id, user_id=stored.user_id, ip=client_ip(request))
        response.delete_cookie(REFRESH_COOKIE, path="/api/v1/auth")
        raise http_error(401, "Sessão expirada")
    if stored.expires_at <= now_utc():
        raise http_error(401, "Sessão expirada")
    user = await db.user.find_unique(where={"id": stored.user_id})
    if not user or not user.active:
        raise http_error(401, "Usuário inativo")
    await db.refreshtoken.update(where={"id": stored.id}, data={"revoked_at": now_utc()})
    return await _issue(response, request, user.id, family_id=stored.family_id)


@router.post("/logout", status_code=204)
async def logout(request: Request, response: Response):
    token = request.cookies.get(REFRESH_COOKIE)
    if token:
        stored = await db.refreshtoken.find_unique(where={"token_hash": hash_token(token)})
        if stored:
            await db.refreshtoken.update_many(where={"family_id": stored.family_id, "revoked_at": None}, data={"revoked_at": now_utc()})
    response.delete_cookie(REFRESH_COOKIE, path="/api/v1/auth")
    return Response(status_code=204)


@router.get("/me")
async def me(user: AuthUser = Depends(current_user)):
    return await _session_payload(user.id)


@router.post("/change-password")
async def change_password(body: ChangePasswordIn, request: Request, response: Response, user: AuthUser = Depends(current_user)):
    """Troca a senha, encerra todas as sessões e devolve uma sessão nova para quem trocou."""
    if _password_change.blocked(user.id):
        raise http_error(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.")
    db_user = await db.user.find_unique(where={"id": user.id})
    if not verify_password(body.current_password, db_user.password_hash):
        _password_change.hit(user.id)
        raise http_error(400, "Senha atual incorreta")
    if body.new_password == body.current_password:
        raise http_error(422, "A nova senha deve ser diferente da atual")
    problems = password_problems(body.new_password)
    if problems:
        raise http_error(422, "Senha fraca: " + ", ".join(problems))
    await db.user.update(where={"id": user.id}, data={"password_hash": hash_password(body.new_password), "must_change_password": False})
    await db.refreshtoken.update_many(where={"user_id": user.id, "revoked_at": None}, data={"revoked_at": now_utc()})
    await audit(None, "ALTERAR_SENHA", "User", user.id, {"was_temporary": user.must_change_password}, user_id=user.id, user_name=user.name, ip=client_ip(request))
    return await _issue(response, request, user.id)
