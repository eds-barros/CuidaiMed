"""Dependências de autenticação e isolamento por clínica (RN-00)."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import jwt
from fastapi import Depends, Header, HTTPException, Request, status

from .db import db
from .permissions import Perm, perms_for
from .security import decode_access_token


def http_error(code: int, message: str) -> HTTPException:
    return HTTPException(status_code=code, detail=message)


def not_found(what: str = "Registro") -> HTTPException:
    # Mesmo erro para "não existe" e "é de outra clínica": não revela existência (RN-00).
    return http_error(status.HTTP_404_NOT_FOUND, f"{what} não encontrado")


@dataclass
class AuthUser:
    id: str
    name: str
    email: str
    platform_role: Optional[str] = None  # SUPORTE | ADMIN (equipe da plataforma)
    must_change_password: bool = False

    @property
    def is_platform_staff(self) -> bool:
        return self.platform_role is not None


@dataclass
class Ctx:
    user: AuthUser
    clinic_id: str
    roles: list[str]
    perms: set[Perm]
    doctor_id: Optional[str] = None
    ip: Optional[str] = None
    extra: dict = field(default_factory=dict)

    def can(self, perm: Perm) -> bool:
        return perm in self.perms

    def require(self, *perms: Perm) -> None:
        missing = [p for p in perms if p not in self.perms]
        if missing:
            raise http_error(status.HTTP_403_FORBIDDEN, "Seu perfil não tem permissão para esta ação")

    @property
    def is_doctor(self) -> bool:
        return "MEDICO" in self.roles and self.doctor_id is not None


def client_ip(request: Request) -> str | None:
    """IP do cliente. Só usa o X-Forwarded-For na posição escrita pelo proxy confiável mais próximo:
    o primeiro item do cabeçalho é controlado pelo cliente e não serve para limites de tentativa."""
    from .config import settings

    hops = settings.trusted_proxy_hops
    fwd = request.headers.get("x-forwarded-for")
    if fwd and hops > 0:
        parts = [p.strip() for p in fwd.split(",") if p.strip()]
        if len(parts) >= hops:
            return parts[-hops]
    return request.client.host if request.client else None


# Com senha provisória, só as rotas de autenticação (trocar senha, sessão, sair) ficam liberadas.
_PASSWORD_CHANGE_ALLOWED = "/api/v1/auth/"


async def current_user(request: Request) -> AuthUser:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise http_error(status.HTTP_401_UNAUTHORIZED, "Não autenticado")
    try:
        payload = decode_access_token(auth[7:])
    except jwt.ExpiredSignatureError:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "Sessão expirada")
    except jwt.InvalidTokenError:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "Token inválido")
    user = await db.user.find_unique(where={"id": payload["sub"]})
    if not user or not user.active:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "Usuário inativo")
    if user.must_change_password and not request.url.path.startswith(_PASSWORD_CHANGE_ALLOWED):
        raise http_error(status.HTTP_403_FORBIDDEN, "Troque a senha provisória para continuar")
    platform_role = str(user.platform_role) if user.platform_role else None
    return AuthUser(id=user.id, name=user.name, email=user.email, platform_role=platform_role, must_change_password=user.must_change_password)


def account_access_where() -> dict:
    """Empresa com acesso liberado: ativa (não suspensa) e, se tem plano com vencimento, dentro da carência."""
    from .tenancy import access_cutoff  # import tardio: tenancy depende deste módulo
    from .utils import date_to_db

    return {
        "active": True,
        "OR": [{"plan_id": None}, {"plan_expires_on": None}, {"plan_expires_on": {"gte": date_to_db(access_cutoff())}}],
    }


# Vínculo válido: ativo, em clínica (filial) ativa de empresa cliente com acesso liberado.
def active_membership_where(user_id: str) -> dict:
    return {"user_id": user_id, "active": True, "clinic": {"is": {"active": True, "account": {"is": account_access_where()}}}}


async def clinic_ctx(
    request: Request,
    user: AuthUser = Depends(current_user),
    x_clinic_id: Optional[str] = Header(default=None),
) -> Ctx:
    """Todo endpoint de dados exige a clínica ativa e checa o vínculo do usuário com ela."""
    if not x_clinic_id:
        raise http_error(status.HTTP_400_BAD_REQUEST, "Cabeçalho X-Clinic-Id é obrigatório")
    membership = await db.membership.find_first(where={**active_membership_where(user.id), "clinic_id": x_clinic_id})
    if not membership:
        raise http_error(status.HTTP_403_FORBIDDEN, "Sem acesso a esta clínica")
    roles = [str(r) for r in membership.roles]
    doctor_id = None
    if "MEDICO" in roles:
        doctor = await db.doctor.find_first(
            where={
                "user_id": user.id,
                "active": True,
                "clinics": {"some": {"clinic_id": x_clinic_id, "active": True}},
            }
        )
        doctor_id = doctor.id if doctor else None
    return Ctx(user=user, clinic_id=x_clinic_id, roles=roles, perms=perms_for(roles), doctor_id=doctor_id, ip=client_ip(request))


@dataclass
class AdminCtx:
    """Contexto do painel da plataforma. Não carrega clínica: endpoints admin nunca leem dados clínicos."""

    user: AuthUser
    ip: Optional[str] = None


async def platform_reader(request: Request, user: AuthUser = Depends(current_user)) -> AdminCtx:
    """Consulta do painel: SUPORTE (só leitura) e ADMIN."""
    if not user.is_platform_staff:
        raise http_error(status.HTTP_403_FORBIDDEN, "Acesso restrito à equipe da plataforma")
    return AdminCtx(user=user, ip=client_ip(request))


async def platform_admin(ctx: AdminCtx = Depends(platform_reader)) -> AdminCtx:
    """Alterações no painel: somente ADMIN."""
    if ctx.user.platform_role != "ADMIN":
        raise http_error(status.HTTP_403_FORBIDDEN, "Seu nível (Suporte) permite apenas consulta")
    return ctx


def need(*perms: Perm):
    async def _dep(ctx: Ctx = Depends(clinic_ctx)) -> Ctx:
        ctx.require(*perms)
        return ctx

    return _dep


def need_any(*perms: Perm):
    async def _dep(ctx: Ctx = Depends(clinic_ctx)) -> Ctx:
        if not any(ctx.can(p) for p in perms):
            raise http_error(status.HTTP_403_FORBIDDEN, "Seu perfil não tem permissão para esta ação")
        return ctx

    return _dep


def require_doctor(ctx: Ctx) -> str:
    if not ctx.is_doctor:
        raise http_error(status.HTTP_403_FORBIDDEN, "Apenas o médico pode realizar esta ação (RN-12)")
    return ctx.doctor_id  # type: ignore[return-value]
