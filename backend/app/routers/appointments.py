"""Agenda de consultas e procedimentos (RN-40..46)."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Literal, Optional

from fastapi import APIRouter, Depends
from prisma.errors import PrismaError
from pydantic import BaseModel, Field, model_validator

from ..audit import audit
from ..db import db
from ..deps import Ctx, http_error, need, not_found
from ..permissions import Perm
from ..serializers import appointment_out
from ..utils import date_to_db, day_bounds, local, now_utc, overlaps, parse_hhmm, today

router = APIRouter(prefix="/appointments", tags=["Agenda"])

INCLUDE = {
    "patient": True,
    "doctor": {"include": {"specialty": True}},
    "procedure": True,
    "health_plan": True,
    "record_entry": True,
}

# Transições permitidas (RN-41). REALIZADA, FALTOU e CANCELADA são finais.
TRANSITIONS: dict[str, set[str]] = {
    "AGENDADA": {"CONFIRMADA", "REALIZADA", "FALTOU", "CANCELADA"},
    "CONFIRMADA": {"AGENDADA", "REALIZADA", "FALTOU", "CANCELADA"},
    "REALIZADA": set(),
    "FALTOU": set(),
    "CANCELADA": set(),
}


def validate_transition(current: str, new: str, start_at: datetime, now: datetime, cancel_reason: str | None) -> None:
    """Regras puras de mudança de status — testadas unitariamente."""
    if new not in TRANSITIONS.get(current, set()):
        raise http_error(422, f"Não é possível mudar de {current} para {new}")
    if new == "FALTOU" and start_at > now:
        raise http_error(422, "Só é possível marcar falta em consultas cuja data e hora já passaram (RN-43)")
    if new == "REALIZADA" and local(start_at).date() > local(now).date():
        raise http_error(422, "Não é possível marcar como realizada uma consulta de data futura")
    if new == "CANCELADA" and not (cancel_reason or "").strip():
        raise http_error(422, "Informe o motivo do cancelamento (RN-42)")


def within_working_hours(link, start: datetime, end: datetime) -> bool:
    ls, le = local(start), local(end)
    if ls.date() != le.date() and not (le.hour == 0 and le.minute == 0 and le.date() == ls.date() + timedelta(days=1)):
        return False
    weekday = (ls.weekday() + 1) % 7  # Python: segunda=0 → 0=domingo
    if weekday not in (link.work_days or []):
        return False
    ws, we = parse_hhmm(link.work_start), parse_hhmm(link.work_end)
    end_t = le.time() if le.date() == ls.date() else datetime.max.time()
    return ws <= ls.time() and end_t <= we


class AppointmentIn(BaseModel):
    type: Literal["CONSULTA", "PROCEDIMENTO"] = "CONSULTA"
    patient_id: str
    doctor_id: Optional[str] = None
    procedure_id: Optional[str] = None
    start_at: datetime
    duration_minutes: Optional[int] = Field(default=None, ge=5, le=480)
    payment_type: Literal["PARTICULAR", "CONVENIO"] = "PARTICULAR"
    health_plan_id: Optional[str] = None
    price: Optional[Decimal] = Field(default=None, ge=0)
    notes: Optional[str] = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _rules(self):
        if self.start_at.tzinfo is None:
            raise ValueError("start_at deve conter fuso horário")
        if self.type == "CONSULTA" and not self.doctor_id:
            raise ValueError("Consulta exige médico")
        if self.type == "PROCEDIMENTO" and not self.procedure_id:
            raise ValueError("Agendamento de procedimento exige o procedimento")
        if self.payment_type == "CONVENIO" and not self.health_plan_id:
            raise ValueError("Informe o convênio")
        return self


class StatusIn(BaseModel):
    status: Literal["AGENDADA", "CONFIRMADA", "REALIZADA", "FALTOU", "CANCELADA"]
    cancel_reason: Optional[str] = Field(default=None, max_length=500)
    confirmation_channel: Optional[Literal["TELEFONE", "WHATSAPP", "EMAIL", "SMS", "PRESENCIAL"]] = None


async def _get(ctx: Ctx, appt_id: str):
    a = await db.appointment.find_first(where={"id": appt_id, "clinic_id": ctx.clinic_id}, include=INCLUDE)
    if not a:
        raise not_found("Agendamento")
    return a


async def _conflict(doctor_id: str, start: datetime, end: datetime, exclude_id: str | None = None) -> bool:
    """RN-40: verifica em todas as clínicas — o médico não pode estar em dois lugares."""
    where: dict = {
        "doctor_id": doctor_id,
        "status": {"not": "CANCELADA"},
        "start_at": {"lt": end},
        "end_at": {"gt": start},
    }
    if exclude_id:
        where["id"] = {"not": exclude_id}
    return await db.appointment.count(where=where) > 0


async def _resolve(ctx: Ctx, body: AppointmentIn, exclude_id: str | None = None) -> dict:
    patient = await db.patient.find_first(where={"id": body.patient_id, "clinic_id": ctx.clinic_id})
    if not patient:
        raise http_error(422, "Paciente inválido")
    if not patient.active:
        raise http_error(422, "Paciente inativo")
    link = None
    if body.doctor_id:
        link = await db.doctorclinic.find_unique(where={"doctor_id_clinic_id": {"doctor_id": body.doctor_id, "clinic_id": ctx.clinic_id}})
        if not link or not link.active:
            raise http_error(422, "Médico inválido ou inativo nesta clínica")
    procedure = None
    if body.procedure_id:
        procedure = await db.procedure.find_first(where={"id": body.procedure_id, "clinic_id": ctx.clinic_id, "active": True})
        if not procedure:
            raise http_error(422, "Procedimento inválido")
    if body.health_plan_id and not await db.healthplan.find_first(where={"id": body.health_plan_id, "clinic_id": ctx.clinic_id}):
        raise http_error(422, "Convênio inválido")

    if body.duration_minutes:
        minutes = body.duration_minutes
    elif body.type == "PROCEDIMENTO" and procedure:
        minutes = procedure.duration_minutes
    elif link:
        minutes = link.slot_minutes
    else:
        minutes = 30
    start = body.start_at.astimezone(timezone.utc)
    end = start + timedelta(minutes=minutes)

    if body.type == "CONSULTA" and link and not within_working_hours(link, start, end):
        raise http_error(422, "Horário fora do expediente do médico nesta clínica (RN-45)")
    if body.doctor_id and await _conflict(body.doctor_id, start, end, exclude_id):
        raise http_error(409, "O médico já possui um agendamento que se sobrepõe a este horário (RN-40)")

    price = body.price
    if price is None:
        if body.type == "PROCEDIMENTO" and procedure:
            price = procedure.price
        elif link and link.consultation_price is not None:
            price = link.consultation_price
    return {
        "type": body.type,
        "patient_id": body.patient_id,
        "doctor_id": body.doctor_id,
        "procedure_id": body.procedure_id if body.type == "PROCEDIMENTO" else None,
        "start_at": start,
        "end_at": end,
        "payment_type": body.payment_type,
        "health_plan_id": body.health_plan_id if body.payment_type == "CONVENIO" else None,
        "price": price,
        "notes": body.notes,
    }


def _overlap_error(exc: Exception) -> bool:
    return "appointments_no_overlap" in str(exc)


@router.get("")
async def list_appointments(
    start: date,
    end: date,
    ctx: Ctx = Depends(need(Perm.AGENDA_READ)),
    doctor_id: Optional[str] = None,
    specialty_id: Optional[str] = None,
    patient_id: Optional[str] = None,
    type: Optional[str] = None,
    status: Optional[str] = None,
):
    """Agenda por período (dia/semana/mês), filtrável por médico, especialidade, tipo e status (RN-44)."""
    if (end - start).days > 62:
        raise http_error(422, "Período máximo de 62 dias")
    s, _ = day_bounds(start)
    _, e = day_bounds(end)
    where: dict = {"clinic_id": ctx.clinic_id, "start_at": {"gte": s, "lt": e}}
    if doctor_id:
        where["doctor_id"] = doctor_id
    if specialty_id:
        where["doctor"] = {"is": {"specialty_id": specialty_id}}
    if patient_id:
        where["patient_id"] = patient_id
    if type:
        where["type"] = type
    if status:
        where["status"] = {"in": status.split(",")}
    items = await db.appointment.find_many(where=where, include=INCLUDE, order={"start_at": "asc"})
    return [appointment_out(a) for a in items]


@router.get("/calendar")
async def calendar_summary(
    month: str,
    ctx: Ctx = Depends(need(Perm.AGENDA_READ)),
    doctor_id: Optional[str] = None,
    specialty_id: Optional[str] = None,
):
    """Quantidade de agendamentos por dia do mês (calendário visual). month=AAAA-MM."""
    try:
        y, m = (int(x) for x in month.split("-"))
        first = date(y, m, 1)
    except Exception:
        raise http_error(422, "Mês inválido, use AAAA-MM")
    nxt = date(y + (m // 12), m % 12 + 1, 1)
    s, _ = day_bounds(first)
    e, _ = day_bounds(nxt)
    where: dict = {"clinic_id": ctx.clinic_id, "start_at": {"gte": s, "lt": e}}
    if doctor_id:
        where["doctor_id"] = doctor_id
    if specialty_id:
        where["doctor"] = {"is": {"specialty_id": specialty_id}}
    items = await db.appointment.find_many(where=where)
    days: dict[str, dict] = {}
    for a in items:
        key = local(a.start_at).date().isoformat()
        d = days.setdefault(key, {"total": 0, "active": 0, "cancelled": 0, "no_show": 0})
        d["total"] += 1
        st = str(a.status)
        if st == "CANCELADA":
            d["cancelled"] += 1
        elif st == "FALTOU":
            d["no_show"] += 1
        else:
            d["active"] += 1
    return days


@router.get("/availability")
async def availability(doctor_id: str, day: date, ctx: Ctx = Depends(need(Perm.AGENDA_READ)), duration: Optional[int] = None):
    """Horários livres do médico no dia, conforme expediente e duração padrão (RN-45)."""
    link = await db.doctorclinic.find_unique(where={"doctor_id_clinic_id": {"doctor_id": doctor_id, "clinic_id": ctx.clinic_id}})
    if not link or not link.active:
        raise not_found("Médico")
    weekday = (day.weekday() + 1) % 7
    if weekday not in (link.work_days or []):
        return {"slot_minutes": link.slot_minutes, "slots": [], "message": "Médico não atende neste dia"}
    minutes = duration or link.slot_minutes
    s, e = day_bounds(day)
    busy = await db.appointment.find_many(
        where={"doctor_id": doctor_id, "status": {"not": "CANCELADA"}, "start_at": {"lt": e}, "end_at": {"gt": s}}
    )
    tz = local(s).tzinfo
    cur = datetime.combine(day, parse_hhmm(link.work_start), tzinfo=tz)
    stop = datetime.combine(day, parse_hhmm(link.work_end), tzinfo=tz)
    now = now_utc()
    slots = []
    while cur + timedelta(minutes=minutes) <= stop:
        end = cur + timedelta(minutes=minutes)
        free = not any(overlaps(cur, end, b.start_at, b.end_at) for b in busy) and cur > now
        slots.append({"start": cur.isoformat(), "time": cur.strftime("%H:%M"), "available": free})
        cur += timedelta(minutes=link.slot_minutes)
    return {"slot_minutes": link.slot_minutes, "slots": slots}


@router.post("", status_code=201)
async def create_appointment(body: AppointmentIn, ctx: Ctx = Depends(need(Perm.AGENDA_WRITE))):
    data = await _resolve(ctx, body)
    try:
        a = await db.appointment.create(data={"clinic_id": ctx.clinic_id, "created_by_id": ctx.user.id, **data})
    except PrismaError as exc:
        if _overlap_error(exc):
            raise http_error(409, "O médico já possui um agendamento que se sobrepõe a este horário (RN-40)")
        raise
    await audit(ctx, "CRIAR", "Appointment", a.id, {"type": data["type"], "start_at": data["start_at"].isoformat()})
    return appointment_out(await _get(ctx, a.id))


@router.get("/{appt_id}")
async def get_appointment(appt_id: str, ctx: Ctx = Depends(need(Perm.AGENDA_READ))):
    return appointment_out(await _get(ctx, appt_id))


@router.put("/{appt_id}")
async def update_appointment(appt_id: str, body: AppointmentIn, ctx: Ctx = Depends(need(Perm.AGENDA_WRITE))):
    """Remarcação/edição — apenas para agendamentos ainda abertos."""
    a = await _get(ctx, appt_id)
    if str(a.status) not in {"AGENDADA", "CONFIRMADA"}:
        raise http_error(422, "Somente agendamentos em aberto podem ser alterados")
    data = await _resolve(ctx, body, exclude_id=a.id)
    if data["start_at"] != a.start_at or data["doctor_id"] != a.doctor_id:
        data["status"] = "AGENDADA"  # remarcou: precisa confirmar de novo
        data["confirmed_at"] = None
        data["confirmation_channel"] = None
    try:
        await db.appointment.update(where={"id": a.id}, data=data)
    except PrismaError as exc:
        if _overlap_error(exc):
            raise http_error(409, "O médico já possui um agendamento que se sobrepõe a este horário (RN-40)")
        raise
    await audit(ctx, "ATUALIZAR", "Appointment", a.id, {"start_at": data["start_at"].isoformat()})
    return appointment_out(await _get(ctx, a.id))


async def _auto_receivable(ctx: Ctx, a) -> None:
    """Ao marcar como realizada, gera conta a receber (uma por atendimento) quando há valor."""
    if not a.price or Decimal(str(a.price)) <= 0:
        return
    if await db.financialentry.find_first(where={"appointment_id": a.id, "status": {"not": "CANCELADO"}}):
        return
    is_proc = str(a.type) == "PROCEDIMENTO"
    plan = str(a.payment_type) == "CONVENIO"
    name = ("Exames e procedimentos" if is_proc else "Consultas") + (" - plano de saúde" if plan else " - particular")
    cat = await db.financialcategory.find_first(where={"clinic_id": None, "kind": "RECEBER", "name": name})
    if not cat:
        return
    what = a.procedure.name if is_proc and a.procedure else "Consulta" + (f" - {a.doctor.name}" if a.doctor else "")
    await db.financialentry.create(
        data={
            "clinic_id": ctx.clinic_id,
            "kind": "RECEBER",
            "category_id": cat.id,
            "description": f"{what} - {a.patient.name}",
            "amount": a.price,
            "due_date": date_to_db(today()),
            "patient_id": a.patient_id,
            "appointment_id": a.id,
            "health_plan_id": a.health_plan_id,
            "created_by_id": ctx.user.id,
        }
    )


@router.post("/{appt_id}/status")
async def change_status(appt_id: str, body: StatusIn, ctx: Ctx = Depends(need(Perm.AGENDA_WRITE))):
    a = await _get(ctx, appt_id)
    now = now_utc()
    validate_transition(str(a.status), body.status, a.start_at, now, body.cancel_reason)
    data: dict = {"status": body.status}
    if body.status == "CONFIRMADA":
        # RN-46: confirmação manual registrada (canal automático de lembrete ainda não definido).
        data.update({"confirmed_at": now, "confirmed_by_id": ctx.user.id, "confirmation_channel": body.confirmation_channel or "TELEFONE"})
    elif body.status == "AGENDADA":
        data.update({"confirmed_at": None, "confirmed_by_id": None, "confirmation_channel": None})
    elif body.status == "CANCELADA":
        data.update({"cancel_reason": body.cancel_reason.strip(), "cancelled_at": now, "cancelled_by_id": ctx.user.id})
    elif body.status == "REALIZADA":
        data["completed_at"] = now
    await db.appointment.update(where={"id": a.id}, data=data)
    await audit(ctx, f"STATUS_{body.status}", "Appointment", a.id, {"de": str(a.status), "para": body.status})
    a = await _get(ctx, a.id)
    if body.status == "REALIZADA":
        await _auto_receivable(ctx, a)
    return appointment_out(a)
