"""Funções utilitárias puras (sem acesso a banco) — cobertas por testes unitários."""
from __future__ import annotations

import re
import secrets
import string
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from .config import settings

UFS = {
    "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB",
    "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
}


def only_digits(value: str | None) -> str:
    return re.sub(r"\D", "", value or "")


def is_valid_cpf(value: str) -> bool:
    cpf = only_digits(value)
    if len(cpf) != 11 or cpf == cpf[0] * 11:
        return False
    for size in (9, 10):
        total = sum(int(cpf[i]) * (size + 1 - i) for i in range(size))
        digit = (total * 10) % 11
        if digit == 10:
            digit = 0
        if digit != int(cpf[size]):
            return False
    return True


def format_cpf(value: str) -> str:
    d = only_digits(value)
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}" if len(d) == 11 else value


def is_valid_cnpj(value: str) -> bool:
    cnpj = only_digits(value)
    if len(cnpj) != 14 or cnpj == cnpj[0] * 14:
        return False
    for size, weights in ((12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]), (13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])):
        rest = sum(int(cnpj[i]) * weights[i] for i in range(size)) % 11
        digit = 0 if rest < 2 else 11 - rest
        if digit != int(cnpj[size]):
            return False
    return True


def format_cnpj(value: str) -> str:
    d = only_digits(value)
    return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}" if len(d) == 14 else value


def age_on(birth: date, ref: date | None = None) -> int:
    ref = ref or today()
    years = ref.year - birth.year
    if (ref.month, ref.day) < (birth.month, birth.day):
        years -= 1
    return years


def as_date(value: date | datetime | None) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    return value


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def today() -> date:
    return datetime.now(settings.timezone).date()


def day_bounds(d: date) -> tuple[datetime, datetime]:
    """Início e fim (exclusivo) do dia no fuso da aplicação, em UTC."""
    start = datetime.combine(d, time.min, tzinfo=settings.timezone)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def local(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(settings.timezone)


def date_to_db(d: date | None) -> datetime | None:
    """Campos @db.Date do Prisma recebem datetime à meia-noite UTC."""
    if d is None:
        return None
    return datetime.combine(d, time.min, tzinfo=timezone.utc)


def parse_hhmm(value: str) -> time:
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value or ""):
        raise ValueError("horário deve estar no formato HH:MM")
    h, m = value.split(":")
    return time(int(h), int(m))


def overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    """Intervalos semiabertos [início, fim)."""
    return a_start < b_end and b_start < a_end


def money(value: Decimal | float | int | None) -> float | None:
    if value is None:
        return None
    return float(Decimal(str(value)).quantize(Decimal("0.01")))


def verification_code() -> str:
    """Código legível de verificação, ex.: CM7K2Q-9XWP4T (sem caracteres ambíguos)."""
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    raw = "".join(secrets.choice(alphabet) for _ in range(12))
    return f"{raw[:6]}-{raw[6:]}"


def access_code() -> str:
    return "".join(secrets.choice(string.digits) for _ in range(6))


def bmi(weight_kg: float | None, height_cm: float | None) -> float | None:
    if not weight_kg or not height_cm:
        return None
    h = height_cm / 100
    return round(weight_kg / (h * h), 1)
