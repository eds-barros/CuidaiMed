"""Financeiro: contas a receber e a pagar (sem exclusão física — cancelamento com motivo)."""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from ..audit import audit
from ..db import db
from ..deps import Ctx, clinic_ctx, http_error, not_found
from ..permissions import Perm
from ..serializers import category_out, entry_out
from ..utils import date_to_db, money, today

router = APIRouter(prefix="/finance", tags=["Financeiro"])

Kind = Literal["RECEBER", "PAGAR"]
Method = Literal["DINHEIRO", "PIX", "CARTAO_CREDITO", "CARTAO_DEBITO", "BOLETO", "TRANSFERENCIA", "CONVENIO", "OUTRO"]
INCLUDE = {"category": True, "patient": True, "health_plan": True}


def _perm_for(kind: str) -> Perm:
    return Perm.FIN_RECEIVABLE if kind == "RECEBER" else Perm.FIN_PAYABLE


def _require_kind(ctx: Ctx, kind: str) -> None:
    ctx.require(_perm_for(kind))


class EntryIn(BaseModel):
    kind: Kind
    category_id: str
    description: str = Field(min_length=2, max_length=200)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    due_date: date
    patient_id: Optional[str] = None
    health_plan_id: Optional[str] = None
    supplier: Optional[str] = Field(default=None, max_length=150)
    document_number: Optional[str] = Field(default=None, max_length=60)
    notes: Optional[str] = Field(default=None, max_length=1000)
    installments: int = Field(default=1, ge=1, le=36, description="Parcelas mensais (somente na criação)")


class PayIn(BaseModel):
    paid_at: date
    paid_amount: Optional[Decimal] = Field(default=None, gt=0)
    payment_method: Method


class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class CategoryIn(BaseModel):
    kind: Kind
    name: str = Field(min_length=2, max_length=120)


async def _get(ctx: Ctx, entry_id: str):
    e = await db.financialentry.find_first(where={"id": entry_id, "clinic_id": ctx.clinic_id}, include=INCLUDE)
    if not e:
        raise not_found("Lançamento")
    _require_kind(ctx, str(e.kind))
    return e


async def _validate_refs(ctx: Ctx, body: EntryIn) -> None:
    cat = await db.financialcategory.find_first(
        where={"id": body.category_id, "kind": body.kind, "OR": [{"clinic_id": None}, {"clinic_id": ctx.clinic_id}]}
    )
    if not cat:
        raise http_error(422, "Categoria inválida para este tipo de lançamento")
    if body.patient_id and not await db.patient.find_first(where={"id": body.patient_id, "clinic_id": ctx.clinic_id}):
        raise http_error(422, "Paciente inválido")
    if body.health_plan_id and not await db.healthplan.find_first(where={"id": body.health_plan_id, "clinic_id": ctx.clinic_id}):
        raise http_error(422, "Convênio inválido")


def _add_months(d: date, n: int) -> date:
    m = d.month - 1 + n
    y = d.year + m // 12
    m = m % 12 + 1
    import calendar

    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


@router.get("/categories")
async def categories(kind: Optional[Kind] = None, ctx: Ctx = Depends(clinic_ctx)):
    if not (ctx.can(Perm.FIN_RECEIVABLE) or ctx.can(Perm.FIN_PAYABLE)):
        raise http_error(403, "Sem permissão")
    where: dict = {"active": True, "OR": [{"clinic_id": None}, {"clinic_id": ctx.clinic_id}]}
    if kind:
        where["kind"] = kind
    items = await db.financialcategory.find_many(where=where, order={"name": "asc"})
    return [category_out(c) for c in items if ctx.can(_perm_for(str(c.kind)))]


@router.post("/categories", status_code=201)
async def create_category(body: CategoryIn, ctx: Ctx = Depends(clinic_ctx)):
    ctx.require(Perm.FIN_PAYABLE)  # gestor
    c = await db.financialcategory.create(data={"clinic_id": ctx.clinic_id, "kind": body.kind, "name": body.name.strip()})
    await audit(ctx, "CRIAR", "FinancialCategory", c.id)
    return category_out(c)


@router.get("/entries")
async def list_entries(
    kind: Kind,
    ctx: Ctx = Depends(clinic_ctx),
    status: Optional[str] = None,
    start: Optional[date] = None,
    end: Optional[date] = None,
    category_id: Optional[str] = None,
    patient_id: Optional[str] = None,
    overdue: bool = False,
    q: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    _require_kind(ctx, kind)
    where: dict = {"clinic_id": ctx.clinic_id, "kind": kind}
    if status:
        where["status"] = {"in": status.split(",")}
    due: dict = {}
    if start:
        due["gte"] = date_to_db(start)
    if end:
        due["lte"] = date_to_db(end)
    if overdue:
        where["status"] = "ABERTO"
        due["lt"] = date_to_db(today())
    if due:
        where["due_date"] = due
    if category_id:
        where["category_id"] = category_id
    if patient_id:
        where["patient_id"] = patient_id
    if q:
        where["OR"] = [
            {"description": {"contains": q, "mode": "insensitive"}},
            {"supplier": {"contains": q, "mode": "insensitive"}},
            {"document_number": {"contains": q}},
        ]
    total = await db.financialentry.count(where=where)
    items = await db.financialentry.find_many(
        where=where, include=INCLUDE, order=[{"due_date": "asc"}, {"created_at": "asc"}], skip=(page - 1) * page_size, take=page_size
    )
    # Totais do filtro
    all_rows = await db.financialentry.find_many(where=where)
    totals = {"open": 0.0, "paid": 0.0, "overdue": 0.0}
    t = today()
    for e in all_rows:
        if str(e.status) == "ABERTO":
            totals["open"] += float(e.amount)
            if e.due_date.date() < t:
                totals["overdue"] += float(e.amount)
        elif str(e.status) == "PAGO":
            totals["paid"] += float(e.paid_amount or e.amount)
    return {"total": total, "totals": {k: money(v) for k, v in totals.items()}, "items": [entry_out(e) for e in items]}


@router.post("/entries", status_code=201)
async def create_entry(body: EntryIn, ctx: Ctx = Depends(clinic_ctx)):
    _require_kind(ctx, body.kind)
    await _validate_refs(ctx, body)
    created = []
    n = body.installments
    base = (body.amount / n).quantize(Decimal("0.01"))
    for i in range(n):
        amount = base if i < n - 1 else body.amount - base * (n - 1)
        desc = body.description + (f" ({i + 1}/{n})" if n > 1 else "")
        data = body.model_dump(exclude={"installments", "due_date", "amount", "description"})
        e = await db.financialentry.create(
            data={
                **data,
                "clinic_id": ctx.clinic_id,
                "description": desc,
                "amount": amount,
                "due_date": date_to_db(_add_months(body.due_date, i)),
                "created_by_id": ctx.user.id,
            }
        )
        await audit(ctx, "CRIAR", "FinancialEntry", e.id, {"kind": body.kind, "amount": str(amount)})
        created.append(e.id)
    items = await db.financialentry.find_many(where={"id": {"in": created}}, include=INCLUDE, order={"due_date": "asc"})
    return [entry_out(e) for e in items]


@router.put("/entries/{entry_id}")
async def update_entry(entry_id: str, body: EntryIn, ctx: Ctx = Depends(clinic_ctx)):
    e = await _get(ctx, entry_id)
    if str(e.status) != "ABERTO":
        raise http_error(422, "Somente lançamentos em aberto podem ser alterados")
    if body.kind != str(e.kind):
        raise http_error(422, "Não é possível mudar o tipo do lançamento")
    await _validate_refs(ctx, body)
    data = body.model_dump(exclude={"installments", "kind"})
    data["due_date"] = date_to_db(body.due_date)
    await db.financialentry.update(where={"id": e.id}, data=data)
    await audit(ctx, "ATUALIZAR", "FinancialEntry", e.id)
    return entry_out(await _get(ctx, e.id))


@router.post("/entries/{entry_id}/pay")
async def pay_entry(entry_id: str, body: PayIn, ctx: Ctx = Depends(clinic_ctx)):
    e = await _get(ctx, entry_id)
    if str(e.status) != "ABERTO":
        raise http_error(422, "Lançamento não está em aberto")
    await db.financialentry.update(
        where={"id": e.id},
        data={"status": "PAGO", "paid_at": date_to_db(body.paid_at), "paid_amount": body.paid_amount or e.amount, "payment_method": body.payment_method},
    )
    await audit(ctx, "BAIXAR", "FinancialEntry", e.id, {"method": body.payment_method})
    return entry_out(await _get(ctx, e.id))


@router.post("/entries/{entry_id}/reopen")
async def reopen_entry(entry_id: str, ctx: Ctx = Depends(clinic_ctx)):
    e = await _get(ctx, entry_id)
    if str(e.status) != "PAGO":
        raise http_error(422, "Somente lançamentos pagos podem ser reabertos")
    await db.financialentry.update(where={"id": e.id}, data={"status": "ABERTO", "paid_at": None, "paid_amount": None, "payment_method": None})
    await audit(ctx, "ESTORNAR", "FinancialEntry", e.id)
    return entry_out(await _get(ctx, e.id))


@router.post("/entries/{entry_id}/cancel")
async def cancel_entry(entry_id: str, body: CancelIn, ctx: Ctx = Depends(clinic_ctx)):
    """RN-03: lançamentos não são excluídos — são cancelados com motivo."""
    e = await _get(ctx, entry_id)
    if str(e.status) != "ABERTO":
        raise http_error(422, "Somente lançamentos em aberto podem ser cancelados")
    from ..utils import now_utc

    await db.financialentry.update(where={"id": e.id}, data={"status": "CANCELADO", "cancel_reason": body.reason, "cancelled_at": now_utc()})
    await audit(ctx, "CANCELAR", "FinancialEntry", e.id, {"reason": body.reason})
    return entry_out(await _get(ctx, e.id))


@router.get("/summary")
async def summary(start: date, end: date, ctx: Ctx = Depends(clinic_ctx)):
    """Resumo do período: recebido, pago, saldo, previsto e por categoria."""
    kinds = [k for k in ("RECEBER", "PAGAR") if ctx.can(_perm_for(k))]
    if not kinds:
        raise http_error(403, "Sem permissão")
    rows = await db.query_raw(
        """
        SELECT e.kind::text AS kind, c.name AS category, e.status::text AS status,
               SUM(COALESCE(e.paid_amount, e.amount))::float AS total, COUNT(*)::int AS n
          FROM financial_entries e JOIN financial_categories c ON c.id = e.category_id
         WHERE e.clinic_id = $1 AND e.status <> 'CANCELADO'
           AND ((e.status = 'PAGO' AND e.paid_at BETWEEN $2::date AND $3::date)
             OR (e.status = 'ABERTO' AND e.due_date BETWEEN $2::date AND $3::date))
         GROUP BY 1, 2, 3
        """,
        ctx.clinic_id, start.isoformat(), end.isoformat(),
    )
    out = {"received": 0.0, "paid": 0.0, "to_receive": 0.0, "to_pay": 0.0, "by_category": []}
    for r in rows:
        if r["kind"] not in kinds:
            continue
        key = {("RECEBER", "PAGO"): "received", ("PAGAR", "PAGO"): "paid", ("RECEBER", "ABERTO"): "to_receive", ("PAGAR", "ABERTO"): "to_pay"}[(r["kind"], r["status"])]
        out[key] += r["total"]
        out["by_category"].append(r)
    out["balance"] = out["received"] - out["paid"] if "PAGAR" in kinds else None
    for k in ("received", "paid", "to_receive", "to_pay", "balance"):
        if out[k] is not None:
            out[k] = money(out[k])
    return out
