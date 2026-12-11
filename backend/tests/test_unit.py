"""Testes unitários das regras puras (não exigem banco)."""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.crypto import decrypt_json, decrypt_str, encrypt_json, encrypt_str
from app.permissions import Perm, perms_for
from app.routers.appointments import validate_transition, within_working_hours
from app.security import hash_password, password_problems, verify_password
from app.signature.base import SignatureRequest, SignatureState, Signer
from app.signature.providers import SimulatedProvider
from app.signature.service import content_hash
from app.utils import age_on, bmi, format_cpf, is_valid_cpf, overlaps, verification_code


def test_cpf_validation():
    assert is_valid_cpf("529.982.247-25")
    assert not is_valid_cpf("529.982.247-24")
    assert not is_valid_cpf("111.111.111-11")
    assert format_cpf("52998224725") == "529.982.247-25"


def test_age():
    assert age_on(date(2000, 12, 11), date(2026, 12, 10)) == 25
    assert age_on(date(2000, 12, 10), date(2026, 12, 10)) == 26


def test_overlap_half_open():
    t = datetime(2026, 1, 1, 10, tzinfo=timezone.utc)
    m30 = timedelta(minutes=30)
    assert overlaps(t, t + m30, t + timedelta(minutes=15), t + 2 * m30)
    assert not overlaps(t, t + m30, t + m30, t + 2 * m30)  # encostado não sobrepõe


def test_transitions():
    now = datetime(2026, 1, 10, 12, tzinfo=timezone.utc)
    future = now + timedelta(hours=2)
    past = now - timedelta(hours=2)
    with pytest.raises(HTTPException):
        validate_transition("AGENDADA", "FALTOU", future, now, None)  # RN-43
    validate_transition("AGENDADA", "FALTOU", past, now, None)
    with pytest.raises(HTTPException):
        validate_transition("AGENDADA", "CANCELADA", future, now, "  ")  # RN-42
    validate_transition("CONFIRMADA", "CANCELADA", future, now, "paciente pediu")
    with pytest.raises(HTTPException):
        validate_transition("CANCELADA", "AGENDADA", future, now, None)
    with pytest.raises(HTTPException):
        validate_transition("AGENDADA", "REALIZADA", now + timedelta(days=2), now, None)


def test_working_hours():
    link = SimpleNamespace(work_days=[1, 2, 3, 4, 5], work_start="08:00", work_end="12:00")
    # 2026-12-14 é segunda-feira; 11:00 BRT = 14:00 UTC
    start = datetime(2026, 12, 14, 14, tzinfo=timezone.utc)
    assert within_working_hours(link, start, start + timedelta(minutes=30))
    assert not within_working_hours(link, start + timedelta(hours=1), start + timedelta(hours=1, minutes=30))
    sunday = datetime(2026, 12, 13, 14, tzinfo=timezone.utc)
    assert not within_working_hours(link, sunday, sunday + timedelta(minutes=30))


def test_permissions_matrix():
    sec = perms_for(["SECRETARIA"])
    assert Perm.AGENDA_WRITE in sec and Perm.CLINICAL_READ not in sec  # RN-13
    assert Perm.FIN_PAYABLE not in sec
    gest = perms_for(["GESTOR"])
    assert Perm.CLINICAL_READ not in gest and Perm.AUDIT_READ in gest
    assert Perm.CLINICAL_WRITE in perms_for(["MEDICO"])


def test_password_hash():
    h = hash_password("Senha123")
    assert h.startswith("$argon2id$")
    assert verify_password("Senha123", h) and not verify_password("outra", h)
    assert password_problems("curta") and not password_problems("Senha123")


def test_crypto_roundtrip():
    enc = encrypt_str("hipertensão")
    assert enc.startswith("v1:") and "hipertensão" not in enc
    assert decrypt_str(enc) == "hipertensão"
    assert encrypt_str("x") != encrypt_str("x")  # nonce aleatório
    assert decrypt_json(encrypt_json({"a": [1, 2]})) == {"a": [1, 2]}


async def test_simulated_signature_and_tamper():
    p = SimulatedProvider()
    signer = Signer(user_id="u", name="Dra. X", crm="123", crm_uf="SP")
    payload = {"items": [{"medication": "A"}]}
    h = content_hash(payload)
    res = await p.sign(SignatureRequest("d1", "RECEITA", h, b"", signer))
    assert res.state == SignatureState.COMPLETED
    assert await p.verify(h, res.signature, signer)
    assert not await p.verify(content_hash({"items": [{"medication": "B"}]}), res.signature, signer)


def test_misc():
    assert bmi(80, 180) == 24.7
    code = verification_code()
    assert len(code) == 13 and code[6] == "-"
