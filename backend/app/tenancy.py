"""Regras da empresa cliente (tenant): situação e limites do plano contratado.

- Empresa suspensa: nenhum usuário acessa as filiais dela (ver deps.active_membership_where).
- Limites do plano (nulo = ilimitado):
  * filiais: clínicas ativas da empresa;
  * usuários: pessoas distintas com vínculo ativo em filial ativa da empresa.
- Vencimento do plano: após PLAN_GRACE_DAYS (15) dias de carência o acesso às filiais é bloqueado
  automaticamente. O gestor continua podendo entrar para pagar a fatura (rotas /billing).
  Empresa sem plano não vence.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Optional

from .config import settings
from .db import db
from .deps import http_error
from .utils import as_date, today

EXPIRING_DAYS = 15  # aviso "vence em breve"


def access_cutoff(ref: Optional[date] = None) -> date:
    """Planos vencidos antes desta data estão bloqueados (fora da carência)."""
    return (ref or today()) - timedelta(days=settings.plan_grace_days)


def block_date(account) -> Optional[date]:
    """Primeiro dia sem acesso por vencimento (vencimento + carência + 1)."""
    exp = as_date(account.plan_expires_on) if account.plan_id else None
    return exp + timedelta(days=settings.plan_grace_days + 1) if exp else None


def plan_status(account) -> str:
    """SEM_PLANO | EM_DIA | VENCE_EM_BREVE | EM_CARENCIA | BLOQUEADO."""
    if not account.plan_id:
        return "SEM_PLANO"
    exp = as_date(account.plan_expires_on)
    if not exp:
        return "EM_DIA"
    t = today()
    if exp < access_cutoff(t):
        return "BLOQUEADO"
    if exp < t:
        return "EM_CARENCIA"
    if exp <= t + timedelta(days=EXPIRING_DAYS):
        return "VENCE_EM_BREVE"
    return "EM_DIA"


async def _plan_of(account_id: str):
    account = await db.account.find_unique(where={"id": account_id}, include={"plan": True})
    return account.plan if account else None


async def count_active_clinics(account_id: str) -> int:
    return await db.clinic.count(where={"account_id": account_id, "active": True})


async def active_user_ids(account_id: str) -> set[str]:
    rows = await db.membership.find_many(
        where={"active": True, "clinic": {"is": {"account_id": account_id, "active": True}}, "user": {"is": {"active": True}}}
    )
    return {m.user_id for m in rows}


async def ensure_clinic_slot(account_id: str) -> None:
    """Chamar antes de criar ou reativar uma filial."""
    plan = await _plan_of(account_id)
    if plan and plan.max_clinics is not None and await count_active_clinics(account_id) >= plan.max_clinics:
        raise http_error(409, f"Limite de filiais do plano {plan.name} atingido ({plan.max_clinics}). Fale com o suporte para ampliar o plano.")


async def ensure_user_slot(account_id: str, user_id: Optional[str]) -> None:
    """Chamar antes de criar ou reativar um vínculo. Quem já ocupa vaga na empresa não conta de novo."""
    plan = await _plan_of(account_id)
    if not plan or plan.max_users is None:
        return
    ids = await active_user_ids(account_id)
    if user_id and user_id in ids:
        return
    if len(ids) >= plan.max_users:
        raise http_error(409, f"Limite de usuários do plano {plan.name} atingido ({plan.max_users}). Fale com o suporte para ampliar o plano.")


async def clinic_account_id(clinic_id: str) -> str:
    clinic = await db.clinic.find_unique(where={"id": clinic_id})
    return clinic.account_id
