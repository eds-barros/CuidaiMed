"""CuidaiMed API — FastAPI + Prisma (PostgreSQL)."""
from __future__ import annotations

import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import settings
from .db import db
from .routers import admin, appointments, auth, billing, catalog, clinical, clinics, dashboard, documents, finance, patients, public
from .seed_defaults import seed_reference_data

logging.basicConfig(level=logging.INFO)


BILLING_JOB_INTERVAL = 6 * 3600  # segundos


async def _billing_job() -> None:
    """Gera periodicamente as faturas do próximo período. Idempotente (uma fatura aberta por empresa)."""
    from .billing.service import run_billing_cycle

    log = logging.getLogger("cuidaimed.billing")
    while True:
        try:
            created = await run_billing_cycle()
            if created:
                log.info("Rotina de cobrança: %s fatura(s) gerada(s)", created)
        except Exception:  # noqa: BLE001 - a rotina não pode derrubar a API
            log.exception("Falha na rotina de cobrança")
        await asyncio.sleep(BILLING_JOB_INTERVAL)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.validate()
    await db.connect()
    await seed_reference_data()
    job = asyncio.create_task(_billing_job()) if settings.billing_job_enabled else None
    yield
    if job:
        job.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await job
    await db.disconnect()


app = FastAPI(
    title="CuidaiMed API",
    version="1.0.0",
    description="Gestão para médicos e clínicas: cadastros, agenda, prontuário, receita digital e financeiro.",
    lifespan=lifespan,
    docs_url=None if settings.is_production else "/api/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Clinic-Id"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"  # dados de saúde não devem ficar em cache
    if settings.cookie_secure:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


_FIELD_PT = {
    "missing": "campo obrigatório",
    "string_too_short": "texto muito curto",
    "string_too_long": "texto muito longo",
    "value_error": "valor inválido",
    "greater_than_equal": "valor abaixo do mínimo",
    "less_than_equal": "valor acima do máximo",
    "greater_than": "valor deve ser maior",
    "literal_error": "opção inválida",
    "date_from_datetime_parsing": "data inválida",
    "datetime_from_date_parsing": "data/hora inválida",
}


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    errors = []
    for e in exc.errors():
        field = ".".join(str(x) for x in e.get("loc", []) if x not in ("body", "query", "path"))
        msg = e.get("msg", "")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        else:
            msg = _FIELD_PT.get(e.get("type", ""), msg)
        errors.append({"field": field, "message": msg})
    summary = "; ".join(f"{x['field']}: {x['message']}" if x["field"] else x["message"] for x in errors)
    return JSONResponse(status_code=422, content={"detail": summary, "errors": errors})


@app.get("/api/health", tags=["Infra"])
async def health():
    await db.query_raw("SELECT 1 AS ok")
    return {"status": "ok"}


PREFIX = "/api/v1"
for r in (auth, admin, billing, clinics, catalog, patients, appointments, clinical, documents, finance, dashboard, public):
    app.include_router(r.router, prefix=PREFIX)
