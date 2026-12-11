"""Testes de integração da API contra PostgreSQL real (TEST_DATABASE_URL)."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.utils import today

PW = "Senha1234"


def uniq(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}@teste.com"


async def register(c, clinic="Clínica A"):
    email = uniq("gestor")
    r = await c.post("/auth/register", json={"account_name": "Conta", "clinic_name": clinic, "name": "Gestor", "email": email, "password": PW})
    assert r.status_code == 201, r.text
    data = r.json()
    return {"Authorization": f"Bearer {data['access_token']}", "X-Clinic-Id": data["clinics"][0]["id"]}


async def add_member(c, h, roles, doctor_id=None):
    email = uniq("u")
    r = await c.post("/members", headers=h, json={"name": "Usuário", "email": email, "password": PW, "roles": roles, "doctor_id": doctor_id})
    assert r.status_code == 201, r.text
    return await first_access(c, email, h["X-Clinic-Id"])


NEW_PW = "NovaSenha123"


async def first_access(c, email, clinic_id=None):
    """Login com a senha inicial + troca obrigatória; devolve cabeçalhos já com a sessão nova."""
    r = await c.post("/auth/login", json={"email": email, "password": PW})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["must_change_password"] is True
    tmp = {"Authorization": f"Bearer {r.json()['access_token']}"}
    r = await c.post("/auth/change-password", headers=tmp, json={"current_password": PW, "new_password": NEW_PW})
    assert r.status_code == 200, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    if clinic_id:
        h["X-Clinic-Id"] = clinic_id
    return h


async def make_doctor(c, h, crm=None):
    specs = (await c.get("/specialties", headers=h)).json()
    cardio = next(s for s in specs if s["name"] == "Cardiologia")
    r = await c.post("/doctors", headers=h, json={"name": "Dra. Teste", "crm": crm or str(uuid.uuid4().int)[:6], "crm_uf": "SP", "specialty_id": cardio["id"]})
    assert r.status_code == 201, r.text
    doc = r.json()
    r = await c.put(f"/doctors/{doc['id']}/schedule", headers=h, json={"work_days": [0, 1, 2, 3, 4, 5, 6], "work_start": "00:00", "work_end": "23:59", "slot_minutes": 30, "consultation_price": 200})
    assert r.status_code == 200, r.text
    return doc


def next_cpf(seed=[100000000]):
    while True:
        seed[0] += 1
        base = str(seed[0]).zfill(9)
        d = [int(x) for x in base]
        for size in (9, 10):
            s = sum(d[i] * (size + 1 - i) for i in range(size))
            v = (s * 10) % 11
            d.append(0 if v == 10 else v)
        return "".join(map(str, d))


async def make_patient(c, h, cpf=None):
    r = await c.post(
        "/patients",
        headers=h,
        json={
            "name": "Paciente Teste", "cpf": cpf or next_cpf(), "birth_date": "1990-05-10", "phone": "11999998888",
            "addresses": [
                {"type": "RESIDENCIAL", "cep": "01310100", "street": "Av. Paulista", "number": "1", "district": "Bela Vista", "city": "São Paulo", "uf": "SP"},
                {"type": "TRABALHO", "cep": "04538133", "street": "Av. Faria Lima", "number": "2", "district": "Itaim", "city": "São Paulo", "uf": "SP"},
            ],
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def at(hours_from_now: float) -> str:
    dt = datetime.now(timezone.utc) + timedelta(hours=hours_from_now)
    return dt.replace(minute=0, second=0, microsecond=0).isoformat()


async def test_auth_and_session(app_client):
    c = app_client
    h = await register(c)
    me = await c.get("/auth/me", headers={"Authorization": h["Authorization"]})
    assert me.status_code == 200 and me.json()["clinics"][0]["roles"] == ["GESTOR"]
    assert (await c.get("/patients", headers={"Authorization": "Bearer lixo", "X-Clinic-Id": h["X-Clinic-Id"]})).status_code == 401
    bad = await c.post("/auth/login", json={"email": "ninguem@x.com", "password": "errada123"})
    assert bad.status_code == 401


async def test_tenant_isolation(app_client):
    """RN-00: usuário de uma clínica não enxerga dados de outra."""
    c = app_client
    ha = await register(c, "Clínica A")
    hb = await register(c, "Clínica B")
    p = await make_patient(c, ha)
    assert (await c.get(f"/patients/{p['id']}", headers=hb)).status_code == 404
    assert (await c.get("/patients", headers=hb)).json()["total"] == 0
    # Cabeçalho de clínica alheia é recusado
    forged = {"Authorization": hb["Authorization"], "X-Clinic-Id": ha["X-Clinic-Id"]}
    assert (await c.get("/patients", headers=forged)).status_code == 403


async def test_patient_duplicate_and_age(app_client):
    c = app_client
    h = await register(c)
    cpf = next_cpf()
    p = await make_patient(c, h, cpf)
    assert p["age"] >= 35 and len(p["addresses"]) == 2
    assert sum(a["is_primary"] for a in p["addresses"]) == 1
    r = await c.post("/patients", headers=h, json={"name": "Outro", "cpf": cpf, "birth_date": "1990-01-01", "phone": "11999990000"})
    assert r.status_code == 409  # RN-31
    assert r.json()["detail"]["patient"]["id"] == p["id"]
    assert (await c.post("/patients", headers=h, json={"name": "X Y", "cpf": "12345678900", "birth_date": "1990-01-01", "phone": "11999990000"})).status_code == 422


async def test_doctor_unique_crm_and_specialty_listing(app_client):
    c = app_client
    ha = await register(c)
    hb = await register(c)
    doc = await make_doctor(c, ha, crm="998877")
    specs = (await c.get("/specialties", headers=hb)).json()
    r = await c.post("/doctors", headers=hb, json={"name": "Outro", "crm": "998877", "crm_uf": "SP", "specialty_id": specs[0]["id"]})
    assert r.status_code == 409  # RN-21
    r = await c.post("/doctors", headers=hb, json={"name": "Outro", "crm": "998877", "crm_uf": "SP", "specialty_id": specs[0]["id"], "link_existing": True})
    assert r.status_code == 201 and r.json()["id"] == doc["id"]  # RN-22
    groups = (await c.get("/doctors/by-specialty", headers=ha)).json()
    assert groups[0]["specialty"]["name"] == "Cardiologia"


async def test_agenda_rules(app_client):
    c = app_client
    h = await register(c)
    doc = await make_doctor(c, h)
    p = await make_patient(c, h)
    body = {"type": "CONSULTA", "patient_id": p["id"], "doctor_id": doc["id"], "start_at": at(48)}
    r = await c.post("/appointments", headers=h, json=body)
    assert r.status_code == 201, r.text
    appt = r.json()
    assert appt["patient"]["age"] is not None and appt["price"] == 200
    assert (await c.post("/appointments", headers=h, json=body)).status_code == 409  # RN-40
    # RN-43: falta em consulta futura
    assert (await c.post(f"/appointments/{appt['id']}/status", headers=h, json={"status": "FALTOU"})).status_code == 422
    # RN-42: cancelamento exige motivo e mantém registro
    assert (await c.post(f"/appointments/{appt['id']}/status", headers=h, json={"status": "CANCELADA"})).status_code == 422
    r = await c.post(f"/appointments/{appt['id']}/status", headers=h, json={"status": "CANCELADA", "cancel_reason": "Paciente viajou"})
    assert r.json()["status"] == "CANCELADA" and r.json()["cancel_reason"] == "Paciente viajou"
    # Horário liberado após cancelamento
    assert (await c.post("/appointments", headers=h, json=body)).status_code == 201
    # Procedimento na mesma agenda
    procs = (await c.get("/procedures", headers=h)).json()
    r = await c.post("/appointments", headers=h, json={"type": "PROCEDIMENTO", "patient_id": p["id"], "procedure_id": procs[0]["id"], "start_at": at(72)})
    assert r.status_code == 201 and r.json()["procedure"]["id"] == procs[0]["id"]
    d = today().isoformat()
    cal = await c.get(f"/appointments/calendar?month={d[:7]}", headers=h)
    assert cal.status_code == 200


async def _done_appointment(c, h, h_doc, doc, p):
    r = await c.post("/appointments", headers=h, json={"type": "CONSULTA", "patient_id": p["id"], "doctor_id": doc["id"], "start_at": at(-3)})
    assert r.status_code == 201, r.text
    a = r.json()
    r = await c.post(f"/appointments/{a['id']}/status", headers=h_doc, json={"status": "REALIZADA"})
    assert r.status_code == 200, r.text
    return a


async def test_record_prescription_and_permissions(app_client):
    c = app_client
    h = await register(c)
    doc = await make_doctor(c, h)
    h_doc = await add_member(c, h, ["MEDICO"], doctor_id=doc["id"])
    h_sec = await add_member(c, h, ["SECRETARIA"])
    p = await make_patient(c, h)
    a = await _done_appointment(c, h, h_doc, doc, p)

    # Receivable gerado automaticamente ao realizar
    rec = (await c.get("/finance/entries?kind=RECEBER", headers=h)).json()
    assert any(e["appointment_id"] == a["id"] for e in rec["items"])

    # Secretária e gestor não acessam prontuário (RN-13/RN-64)
    assert (await c.get(f"/clinical/patients/{p['id']}/timeline", headers=h_sec)).status_code == 403
    assert (await c.get(f"/clinical/patients/{p['id']}/timeline", headers=h)).status_code == 403
    # Secretária não registra prontuário
    assert (await c.post(f"/clinical/appointments/{a['id']}/record", headers=h_sec, json={"content": {}})).status_code == 403

    content = {"queixa_principal": "Dor torácica", "sinais_vitais": {"peso_kg": 80, "altura_cm": 180, "pa_sistolica": 130, "pa_diastolica": 85}}
    r = await c.post(f"/clinical/appointments/{a['id']}/record", headers=h_doc, json={"content": content})
    assert r.status_code == 201, r.text
    entry = r.json()
    assert entry["current"]["content"]["sinais_vitais"]["imc"] == 24.7
    r = await c.put(f"/clinical/records/{entry['id']}", headers=h_doc, json={"content": {**content, "conduta": "ECG"}, "change_reason": "complemento"})
    assert r.json()["current_version"] == 2
    versions = (await c.get(f"/clinical/records/{entry['id']}/versions", headers=h_doc)).json()
    assert [v["version"] for v in versions] == [2, 1]  # RN-62: versão anterior preservada

    # Outro médico da clínica lê, mas não edita
    doc2 = await make_doctor(c, h)
    h_doc2 = await add_member(c, h, ["MEDICO"], doctor_id=doc2["id"])
    assert (await c.get(f"/clinical/patients/{p['id']}/timeline", headers=h_doc2)).status_code == 200
    assert (await c.put(f"/clinical/records/{entry['id']}", headers=h_doc2, json={"content": content})).status_code == 403

    # Receita: rascunho → assinatura → imutável → correção
    r = await c.post(f"/clinical/appointments/{a['id']}/prescriptions", headers=h_doc, json={"items": [{"medication": "Losartana 50mg", "dosage": "1 comprimido ao dia", "quantity": "1 caixa"}]})
    assert r.status_code == 201
    rx = r.json()
    assert rx["available_to_patient"] is False  # RN-53
    assert (await c.post(f"/clinical/prescriptions/{rx['id']}/sign", headers=h_doc2, json={})).status_code == 403
    r = await c.post(f"/clinical/prescriptions/{rx['id']}/sign", headers=h_doc, json={})
    signed = r.json()
    assert signed["status"] == "ASSINADO" and signed["available_to_patient"]
    assert signed["payload"]["patient"]["age"] is not None
    assert (await c.put(f"/clinical/prescriptions/{rx['id']}", headers=h_doc, json={"items": [{"medication": "X", "dosage": "yy", "quantity": "1"}]})).status_code == 422
    r = await c.post(f"/clinical/prescriptions/{rx['id']}/correct", headers=h_doc, json={"reason": "dose errada"})
    assert r.status_code == 201 and r.json()["replaces_id"] == rx["id"]

    # Verificação pública
    sig = signed["signature"]
    r = await c.post("/public/verify", json={"code": sig["verification_code"], "access_code": sig["access_code"]})
    assert r.status_code == 200 and r.json()["valid"] and r.json()["is_simulated"]
    wrong = "000000" if sig["access_code"] != "000000" else "111111"
    assert (await c.post("/public/verify", json={"code": sig["verification_code"], "access_code": wrong})).status_code == 404

    # Atestado
    r = await c.post(f"/clinical/appointments/{a['id']}/documents", headers=h_doc, json={"type": "ATESTADO", "content": {"days": 3, "include_cid": True, "cid10": "I10"}})
    assert r.status_code == 201, r.text
    r = await c.post(f"/clinical/documents/{r.json()['id']}/sign", headers=h_doc, json={})
    assert r.json()["status"] == "ASSINADO"

    # Auditoria registrou acessos ao prontuário (RN-01)
    logs = (await c.get("/audit-logs?entity=Prontuario", headers=h)).json()
    assert logs["total"] >= 1


async def test_finance_permissions(app_client):
    c = app_client
    h = await register(c)
    h_sec = await add_member(c, h, ["SECRETARIA"])
    cats = (await c.get("/finance/categories?kind=PAGAR", headers=h)).json()
    r = await c.post("/finance/entries", headers=h, json={"kind": "PAGAR", "category_id": cats[0]["id"], "description": "Papel", "amount": "100.00", "due_date": today().isoformat(), "installments": 3})
    assert r.status_code == 201 and len(r.json()) == 3
    assert sum(e["amount"] for e in r.json()) == pytest.approx(100.0)
    assert (await c.get("/finance/entries?kind=PAGAR", headers=h_sec)).status_code == 403
    assert (await c.get("/finance/entries?kind=RECEBER", headers=h_sec)).status_code == 200
    e = r.json()[0]
    assert (await c.post(f"/finance/entries/{e['id']}/pay", headers=h, json={"paid_at": today().isoformat(), "payment_method": "PIX"})).json()["status"] == "PAGO"
    assert (await c.post(f"/finance/entries/{r.json()[1]['id']}/cancel", headers=h, json={"reason": "duplicado"})).json()["status"] == "CANCELADO"
    dash = (await c.get("/dashboard", headers=h)).json()
    assert "finance" in dash and "payable" in dash["finance"]
    dash_sec = (await c.get("/dashboard", headers=h_sec)).json()
    assert "payable" not in dash_sec.get("finance", {})
