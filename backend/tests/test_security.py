"""Testes das correções de segurança: limites de tentativas e isolamento do cadastro de médico."""
from app.ratelimit import RateLimiter
from app.routers import auth as auth_router

from .test_api import PW, make_doctor, register, uniq


def test_rate_limiter_window_and_reset():
    rl = RateLimiter(2, 60)
    assert rl.hit("k") is False and rl.hit("k") is False
    assert rl.blocked("k") is True and rl.hit("k") is True
    assert rl.blocked("outra") is False
    rl.reset("k")
    assert rl.blocked("k") is False


async def test_login_locks_email_after_failures(app_client, monkeypatch):
    c = app_client
    monkeypatch.setattr(auth_router, "_login_fail_by_email", RateLimiter(3, 60))
    email = uniq("gestor")
    r = await c.post("/auth/register", json={"account_name": "Conta", "clinic_name": "Clínica Trava", "name": "Gestor", "email": email, "password": PW})
    assert r.status_code == 201
    for _ in range(3):
        assert (await c.post("/auth/login", json={"email": email, "password": "errada123"})).status_code == 401
    # Mesmo com a senha certa, o e-mail fica travado até a janela passar
    assert (await c.post("/auth/login", json={"email": email, "password": PW})).status_code == 429
    # E-mail inexistente responde igual a senha errada (não revela cadastro)
    assert (await c.post("/auth/login", json={"email": uniq("ninguem"), "password": "errada123"})).status_code == 401


async def test_shared_doctor_cannot_be_edited_by_other_company(app_client):
    c = app_client
    ha = await register(c)
    hb = await register(c)
    doc = await make_doctor(c, ha, crm="775511")
    specs = (await c.get("/specialties", headers=hb)).json()
    r = await c.post("/doctors", headers=hb, json={"name": "X Y", "crm": "775511", "crm_uf": "SP", "specialty_id": specs[0]["id"], "link_existing": True})
    assert r.status_code == 201
    # A empresa B atende com o médico, mas não pode alterar o cadastro compartilhado
    r = await c.put(f"/doctors/{doc['id']}", headers=hb, json={"name": "Nome Trocado"})
    assert r.status_code == 403
    assert (await c.get(f"/doctors/{doc['id']}", headers=ha)).json()["name"] != "Nome Trocado"
