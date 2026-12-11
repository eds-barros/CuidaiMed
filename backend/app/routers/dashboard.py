"""Dashboard: visão do dia, faltas, confirmações pendentes, produção e financeiro (por perfil)."""
from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends

from ..db import db
from ..deps import Ctx, clinic_ctx
from ..permissions import Perm
from ..serializers import appointment_out, entry_out
from ..utils import date_to_db, day_bounds, local, money, now_utc, today

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])

INCLUDE = {"patient": True, "doctor": {"include": {"specialty": True}}, "procedure": True, "health_plan": True, "record_entry": True}


@router.get("")
async def dashboard(ctx: Ctx = Depends(clinic_ctx)):
    t = today()
    d0, d1 = day_bounds(t)
    out: dict = {"date": t.isoformat(), "roles": ctx.roles}
    only_mine = ctx.is_doctor and not (ctx.can(Perm.CLINIC_ADMIN) or "SECRETARIA" in ctx.roles)
    base: dict = {"clinic_id": ctx.clinic_id}
    if only_mine:
        base["doctor_id"] = ctx.doctor_id

    # Agenda do dia
    today_appts = await db.appointment.find_many(where={**base, "start_at": {"gte": d0, "lt": d1}}, include=INCLUDE, order={"start_at": "asc"})
    by_status: dict[str, int] = {}
    for a in today_appts:
        by_status[str(a.status)] = by_status.get(str(a.status), 0) + 1
    out["today"] = {"total": len(today_appts), "by_status": by_status, "appointments": [appointment_out(a) for a in today_appts]}

    # Agenda por médico hoje
    per_doctor: dict[str, dict] = {}
    for a in today_appts:
        if not a.doctor:
            continue
        g = per_doctor.setdefault(a.doctor.id, {"doctor": a.doctor.name, "specialty": a.doctor.specialty.name, "total": 0, "done": 0})
        if str(a.status) != "CANCELADA":
            g["total"] += 1
        if str(a.status) == "REALIZADA":
            g["done"] += 1
    out["today_by_doctor"] = sorted(per_doctor.values(), key=lambda g: -g["total"])

    # Faltas — dor principal: taxa dos últimos 30 dias (faltas / (realizadas + faltas))
    s30, _ = day_bounds(t - timedelta(days=30))
    past = await db.appointment.find_many(where={**base, "start_at": {"gte": s30, "lt": d0}, "status": {"in": ["REALIZADA", "FALTOU"]}})
    no_show = sum(1 for a in past if str(a.status) == "FALTOU")
    out["no_show_30d"] = {"no_shows": no_show, "attended": len(past) - no_show, "rate": round(no_show / len(past) * 100, 1) if past else 0.0}

    # Confirmações pendentes nas próximas 48h (RN-46: confirmação manual)
    now = now_utc()
    pending = await db.appointment.find_many(
        where={**base, "status": "AGENDADA", "start_at": {"gte": now, "lt": now + timedelta(hours=48)}}, include=INCLUDE, order={"start_at": "asc"}
    )
    out["pending_confirmations"] = [appointment_out(a) for a in pending]

    # Série diária dos últimos 14 dias
    s14, _ = day_bounds(t - timedelta(days=13))
    series_rows = await db.appointment.find_many(where={**base, "start_at": {"gte": s14, "lt": d1}})
    series: dict[str, dict] = {}
    for i in range(14):
        key = (t - timedelta(days=13 - i)).isoformat()
        series[key] = {"date": key, "REALIZADA": 0, "FALTOU": 0, "CANCELADA": 0, "ABERTA": 0}
    for a in series_rows:
        key = local(a.start_at).date().isoformat()
        if key in series:
            st = str(a.status)
            series[key][st if st in ("REALIZADA", "FALTOU", "CANCELADA") else "ABERTA"] += 1
    out["series_14d"] = list(series.values())

    # Pacientes
    month_start = t.replace(day=1)
    ms, _ = day_bounds(month_start)
    out["patients"] = {
        "active": await db.patient.count(where={"clinic_id": ctx.clinic_id, "active": True}),
        "new_this_month": await db.patient.count(where={"clinic_id": ctx.clinic_id, "created_at": {"gte": ms}}),
    }

    # Médico: pendências clínicas
    if ctx.is_doctor:
        out["doctor"] = {
            "records_pending": await db.appointment.count(
                where={"clinic_id": ctx.clinic_id, "doctor_id": ctx.doctor_id, "status": "REALIZADA", "record_entry": {"is": None}}
            ),
            "unsigned_prescriptions": await db.prescription.count(
                where={"clinic_id": ctx.clinic_id, "doctor_id": ctx.doctor_id, "status": {"in": ["RASCUNHO", "AGUARDANDO_ASSINATURA", "FALHA_ASSINATURA"]}}
            ),
            "unsigned_documents": await db.clinicaldocument.count(
                where={"clinic_id": ctx.clinic_id, "doctor_id": ctx.doctor_id, "status": {"in": ["RASCUNHO", "AGUARDANDO_ASSINATURA", "FALHA_ASSINATURA"]}}
            ),
        }

    # Financeiro (somente perfis com permissão)
    fin: dict = {}
    t_db = date_to_db(t)
    ms_db = date_to_db(month_start)
    for kind, perm, label in (("RECEBER", Perm.FIN_RECEIVABLE, "receivable"), ("PAGAR", Perm.FIN_PAYABLE, "payable")):
        if not ctx.can(perm):
            continue
        open_rows = await db.financialentry.find_many(where={"clinic_id": ctx.clinic_id, "kind": kind, "status": "ABERTO"})
        paid_month = await db.financialentry.find_many(
            where={"clinic_id": ctx.clinic_id, "kind": kind, "status": "PAGO", "paid_at": {"gte": ms_db, "lte": t_db}}
        )
        overdue = await db.financialentry.find_many(
            where={"clinic_id": ctx.clinic_id, "kind": kind, "status": "ABERTO", "due_date": {"lt": t_db}},
            include={"category": True, "patient": True, "health_plan": True},
            order={"due_date": "asc"},
            take=5,
        )
        fin[label] = {
            "open_total": money(sum(float(e.amount) for e in open_rows)),
            "due_today": money(sum(float(e.amount) for e in open_rows if e.due_date.date() == t)),
            "overdue_total": money(sum(float(e.amount) for e in open_rows if e.due_date.date() < t)),
            "overdue_count": sum(1 for e in open_rows if e.due_date.date() < t),
            "paid_this_month": money(sum(float(e.paid_amount or e.amount) for e in paid_month)),
            "overdue_items": [entry_out(e) for e in overdue],
        }
    if fin:
        if "receivable" in fin and "payable" in fin:
            fin["month_balance"] = money(fin["receivable"]["paid_this_month"] - fin["payable"]["paid_this_month"])
        out["finance"] = fin
    return out
