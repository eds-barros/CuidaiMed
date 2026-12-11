"""Trilha de auditoria (RN-01). Registra usuário, ação, data/hora, entidade e id.

Obrigatória para acesso e alteração de prontuário e receita; usada também nas demais
alterações de cadastro, agenda e financeiro.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

from prisma import Json

from .db import db
from .deps import Ctx

log = logging.getLogger("cuidaimed.audit")


async def audit(
    ctx: Optional[Ctx],
    action: str,
    entity: str,
    entity_id: Optional[str] = None,
    details: Optional[dict[str, Any]] = None,
    *,
    user_id: Optional[str] = None,
    user_name: Optional[str] = None,
    clinic_id: Optional[str] = None,
    ip: Optional[str] = None,
) -> None:
    data: dict[str, Any] = {
        "clinic_id": clinic_id or (ctx.clinic_id if ctx else None),
        "user_id": user_id or (ctx.user.id if ctx else None),
        "user_name": user_name or (ctx.user.name if ctx else None),
        "action": action,
        "entity": entity,
        "entity_id": entity_id,
        "ip": ip or (ctx.ip if ctx else None),
    }
    if details:
        data["details"] = Json(details)
    # Falha de auditoria não pode ser silenciosa: propaga o erro para a requisição.
    await db.auditlog.create(data=data)
