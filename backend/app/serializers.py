"""Conversão de modelos Prisma para JSON de resposta (lista explícita de campos: nada vaza)."""
from __future__ import annotations

from typing import Any

from .utils import age_on, as_date, format_cpf, money


def iso(dt) -> str | None:
    return dt.isoformat() if dt else None


def date_str(dt) -> str | None:
    d = as_date(dt)
    return d.isoformat() if d else None


def patient_brief(p) -> dict[str, Any] | None:
    """Resumo do paciente usado em todas as telas — sempre com a idade."""
    if p is None:
        return None
    birth = as_date(p.birth_date)
    return {
        "id": p.id,
        "name": p.name,
        "cpf": format_cpf(p.cpf),
        "birth_date": date_str(p.birth_date),
        "age": age_on(birth) if birth else None,
        "sex": str(p.sex),
        "phone": p.phone,
        "active": p.active,
    }


def address_out(a) -> dict[str, Any]:
    return {
        "id": a.id,
        "type": str(a.type),
        "cep": a.cep,
        "street": a.street,
        "number": a.number,
        "complement": a.complement,
        "district": a.district,
        "city": a.city,
        "uf": a.uf,
        "is_primary": a.is_primary,
        "active": a.active,
    }


def health_plan_out(h) -> dict[str, Any] | None:
    if h is None:
        return None
    return {"id": h.id, "name": h.name, "ans_code": h.ans_code, "active": h.active}


def patient_out(p) -> dict[str, Any]:
    data = patient_brief(p) or {}
    data.update(
        {
            "email": p.email,
            "health_plan_id": p.health_plan_id,
            "health_plan": health_plan_out(getattr(p, "health_plan", None)),
            "health_plan_card": p.health_plan_card,
            "notes": p.notes,
            "created_at": iso(p.created_at),
            "addresses": [address_out(a) for a in (p.addresses or []) if a.active] if getattr(p, "addresses", None) is not None else None,
        }
    )
    return data


def specialty_out(s, doctor_count: int | None = None) -> dict[str, Any] | None:
    if s is None:
        return None
    out = {"id": s.id, "name": s.name, "active": s.active, "system": s.clinic_id is None}
    if doctor_count is not None:
        out["doctor_count"] = doctor_count
    return out


def doctor_brief(d) -> dict[str, Any] | None:
    if d is None:
        return None
    return {
        "id": d.id,
        "name": d.name,
        "crm": d.crm,
        "crm_uf": d.crm_uf,
        "specialty": specialty_out(getattr(d, "specialty", None)),
        "active": d.active,
    }


def doctor_link_out(link) -> dict[str, Any] | None:
    if link is None:
        return None
    return {
        "active": link.active,
        "work_days": list(link.work_days or []),
        "work_start": link.work_start,
        "work_end": link.work_end,
        "slot_minutes": link.slot_minutes,
        "consultation_price": money(link.consultation_price),
    }


def doctor_out(d, link=None) -> dict[str, Any]:
    data = doctor_brief(d) or {}
    data.update(
        {
            "rqe": d.rqe,
            "email": d.email,
            "phone": d.phone,
            "user_id": d.user_id,
            "clinic_link": doctor_link_out(link),
        }
    )
    return data


def procedure_out(p) -> dict[str, Any] | None:
    if p is None:
        return None
    return {
        "id": p.id,
        "name": p.name,
        "category": str(p.category),
        "duration_minutes": p.duration_minutes,
        "price": money(p.price),
        "preparation": p.preparation,
        "active": p.active,
    }


def appointment_out(a, has_record: bool | None = None) -> dict[str, Any]:
    return {
        "id": a.id,
        "type": str(a.type),
        "status": str(a.status),
        "start_at": iso(a.start_at),
        "end_at": iso(a.end_at),
        "patient": patient_brief(getattr(a, "patient", None)),
        "doctor": doctor_brief(getattr(a, "doctor", None)),
        "procedure": procedure_out(getattr(a, "procedure", None)),
        "payment_type": str(a.payment_type),
        "health_plan": health_plan_out(getattr(a, "health_plan", None)),
        "price": money(a.price),
        "notes": a.notes,
        "confirmed_at": iso(a.confirmed_at),
        "confirmation_channel": str(a.confirmation_channel) if a.confirmation_channel else None,
        "cancel_reason": a.cancel_reason,
        "cancelled_at": iso(a.cancelled_at),
        "completed_at": iso(a.completed_at),
        "created_at": iso(a.created_at),
        "has_record": has_record if has_record is not None else (getattr(a, "record_entry", None) is not None),
    }


def category_out(c) -> dict[str, Any] | None:
    if c is None:
        return None
    return {"id": c.id, "kind": str(c.kind), "name": c.name, "active": c.active, "system": c.clinic_id is None}


def entry_out(e) -> dict[str, Any]:
    return {
        "id": e.id,
        "kind": str(e.kind),
        "category": category_out(getattr(e, "category", None)),
        "description": e.description,
        "amount": money(e.amount),
        "due_date": date_str(e.due_date),
        "status": str(e.status),
        "paid_at": date_str(e.paid_at),
        "paid_amount": money(e.paid_amount),
        "payment_method": str(e.payment_method) if e.payment_method else None,
        "patient": patient_brief(getattr(e, "patient", None)),
        "appointment_id": e.appointment_id,
        "health_plan": health_plan_out(getattr(e, "health_plan", None)),
        "supplier": e.supplier,
        "document_number": e.document_number,
        "notes": e.notes,
        "cancel_reason": e.cancel_reason,
        "created_at": iso(e.created_at),
    }


def clinic_out(c) -> dict[str, Any]:
    return {
        "id": c.id,
        "account_id": c.account_id,
        "name": c.name,
        "cnpj": c.cnpj,
        "phone": c.phone,
        "email": c.email,
        "cep": c.cep,
        "street": c.street,
        "number": c.number,
        "complement": c.complement,
        "district": c.district,
        "city": c.city,
        "uf": c.uf,
        "active": c.active,
    }
