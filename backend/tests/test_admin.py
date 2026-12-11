"""Painel da plataforma: empresas, filiais, usuários, planos, equipe, vencimento e cobrança."""
import json
import uuid
from datetime import timedelta

from app.billing.providers import SIGNATURE_HEADER, sign_payload
from app.db import db
from app.security import hash_password
from app.utils import date_to_db, today

from .test_api import NEW_PW, PW, add_member, first_access, register, uniq


async def staff_headers(c, role="ADMIN"):
    email = uniq(role.lower())
    await db.user.create(data={"email": email, "name": f"Equipe {role}", "password_hash": hash_password(PW), "platform_role": role})
    r = await c.post("/auth/login", json={"email": email, "password": PW})
    assert r.status_code == 200 and r.json()["user"]["platform_role"] == role
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def login(c, email, pw=NEW_PW):
    return await c.post("/auth/login", json={"email": email, "password": pw})


async def new_company(c, a, *, max_clinics=2, max_users=2, monthly=None, annual=None, expires=None):
    plan = (await c.post("/admin/plans", headers=a, json={
        "name": f"Plano {uuid.uuid4().hex[:6]}", "max_clinics": max_clinics, "max_users": max_users, "monthly_price": monthly, "annual_price": annual,
    })).json()
    manager_email = uniq("gestor")
    r = await c.post("/admin/accounts", headers=a, json={
        "name": "Clínica Vida", "plan_id": plan["id"], "plan_expires_on": expires,
        "first_clinic": {"name": "Vida - Matriz"}, "manager": {"name": "Gestora Vida", "email": manager_email, "password": PW},
    })
    assert r.status_code == 201, r.text
    return r.json(), plan, manager_email


async def test_staff_levels_and_no_clinical_access(app_client):
    c = app_client
    gestor = await register(c)
    assert (await c.get("/admin/accounts", headers={"Authorization": gestor["Authorization"]})).status_code == 403
    a = await staff_headers(c, "ADMIN")
    sup = await staff_headers(c, "SUPORTE")
    # Suporte consulta, mas não altera
    assert (await c.get("/admin/accounts", headers=sup)).status_code == 200
    assert (await c.get("/admin/staff", headers=sup)).status_code == 200
    r = await c.post("/admin/plans", headers=sup, json={"name": "Não pode"})
    assert r.status_code == 403 and "Suporte" in r.json()["detail"]
    # Equipe não acessa dados clínicos
    assert (await c.get("/patients", headers={**a, "X-Clinic-Id": gestor["X-Clinic-Id"]})).status_code == 403
    # Admin cadastra membro da equipe; ele troca a senha no primeiro acesso
    email = uniq("staff")
    r = await c.post("/admin/staff", headers=a, json={"name": "Novo Suporte", "email": email, "password": PW, "role": "SUPORTE"})
    assert r.status_code == 201 and r.json()["must_change_password"] is True
    h = await first_access(c, email)
    assert (await c.get("/admin/accounts", headers=h)).status_code == 200
    # Não pode haver zero administradores; ninguém rebaixa a si mesmo
    me = (await c.get("/auth/me", headers=a)).json()["user"]["id"]
    assert (await c.put(f"/admin/staff/{me}", headers=a, json={"role": "SUPORTE"})).status_code == 422


async def test_initial_password_must_be_changed(app_client):
    c = app_client
    a = await staff_headers(c)
    acc, _, manager_email = await new_company(c, a)
    r = await c.post("/auth/login", json={"email": manager_email, "password": PW})
    assert r.status_code == 200 and r.json()["user"]["must_change_password"] is True
    tmp = {"Authorization": f"Bearer {r.json()['access_token']}", "X-Clinic-Id": r.json()["clinics"][0]["id"]}
    r = await c.get("/patients", headers=tmp)
    assert r.status_code == 403 and "senha provisória" in r.json()["detail"]
    # Mesma senha é recusada; senha nova libera e encerra a sessão provisória
    assert (await c.post("/auth/change-password", headers=tmp, json={"current_password": PW, "new_password": PW})).status_code == 422
    h = await first_access_existing(c, tmp)
    assert (await c.get("/patients", headers=h)).status_code == 200
    # Redefinição pela plataforma volta a exigir a troca
    me = (await c.get("/auth/me", headers=h)).json()["user"]["id"]
    assert (await c.post(f"/admin/accounts/{acc['id']}/users/{me}/password", headers=a, json={"password": "Outra1234"})).status_code == 204
    r = await c.post("/auth/login", json={"email": manager_email, "password": "Outra1234"})
    assert r.json()["user"]["must_change_password"] is True


async def first_access_existing(c, tmp):
    r = await c.post("/auth/change-password", headers={"Authorization": tmp["Authorization"]}, json={"current_password": PW, "new_password": NEW_PW})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["must_change_password"] is False
    return {"Authorization": f"Bearer {r.json()['access_token']}", "X-Clinic-Id": tmp["X-Clinic-Id"]}


async def test_company_branches_users_and_limits(app_client):
    c = app_client
    a = await staff_headers(c)
    acc, plan, manager_email = await new_company(c, a)
    assert acc["clinics_count"] == 1 and acc["users_count"] == 1 and acc["plan_status"] == "EM_DIA"
    body = {"name": "X Ltda", "cnpj": "11222333000181", "first_clinic": {"name": "Filial X"}, "manager": {"name": "Gestor", "email": uniq("m"), "password": PW}}
    assert (await c.post("/admin/accounts", headers=a, json=body)).status_code == 201
    assert (await c.post("/admin/accounts", headers=a, json={**body, "manager": {**body["manager"], "email": uniq("y")}})).status_code == 409
    assert (await c.post("/admin/accounts", headers=a, json={**body, "cnpj": "11222333000180"})).status_code == 422

    gh = await first_access(c, manager_email)
    gestor_id = (await c.get("/auth/me", headers=gh)).json()["user"]["id"]
    r = await c.post(f"/admin/accounts/{acc['id']}/clinics", headers=a, json={"name": "Vida - Sul", "gestor_user_ids": [gestor_id]})
    assert r.status_code == 201, r.text
    branch = r.json()
    r = await c.post(f"/admin/accounts/{acc['id']}/clinics", headers=a, json={"name": "Vida - Norte"})
    assert r.status_code == 409 and "Limite de filiais" in r.json()["detail"]

    detail = (await c.get(f"/admin/accounts/{acc['id']}", headers=a)).json()
    matriz = next(x for x in detail["clinics"] if x["name"] == "Vida - Matriz")
    sec_email = uniq("sec")
    r = await c.post(f"/admin/accounts/{acc['id']}/users", headers=a, json={"name": "Secretária", "email": sec_email, "password": PW, "access": [
        {"clinic_id": matriz["id"], "roles": ["SECRETARIA"]}, {"clinic_id": branch["id"], "roles": ["SECRETARIA"]}]})
    assert r.status_code == 201, r.text
    sec_id = r.json()["id"]
    r = await c.post(f"/admin/accounts/{acc['id']}/users", headers=a, json={"name": "Outro", "email": uniq("o"), "password": PW, "access": [{"clinic_id": matriz["id"], "roles": ["SECRETARIA"]}]})
    assert r.status_code == 409 and "Limite de usuários" in r.json()["detail"]
    other = await register(c)
    r = await c.put(f"/admin/accounts/{acc['id']}/users/{sec_id}", headers=a, json={"access": [{"clinic_id": other["X-Clinic-Id"], "roles": ["GESTOR"]}]})
    assert r.status_code == 422
    r = await c.put(f"/admin/accounts/{acc['id']}/users/{sec_id}", headers=a, json={"access": [{"clinic_id": matriz["id"], "roles": ["SECRETARIA"]}]})
    assert r.status_code == 200
    await first_access(c, sec_email)
    r = await login(c, sec_email)
    assert [x["name"] for x in r.json()["clinics"]] == ["Vida - Matriz"]

    gh["X-Clinic-Id"] = matriz["id"]
    info = (await c.get("/clinics/current", headers=gh)).json()["account"]
    assert info["max_users"] == 2 and info["users_count"] == 2 and info["clinics_count"] == 2
    r = await c.post("/members", headers=gh, json={"name": "Xavier", "email": uniq("x"), "password": PW, "roles": ["SECRETARIA"]})
    assert r.status_code == 409
    # A última filial ativa não pode ser inativada
    await c.post(f"/admin/clinics/{branch['id']}/status", headers=a, json={"active": False})
    assert (await c.post(f"/admin/clinics/{matriz['id']}/status", headers=a, json={"active": False})).status_code == 422


async def test_suspend_blocks_access_and_is_audited(app_client):
    c = app_client
    a = await staff_headers(c)
    gestor = await register(c)
    me = (await c.get("/auth/me", headers={"Authorization": gestor["Authorization"]})).json()
    account_id = me["clinics"][0]["account_id"]
    sec = await add_member(c, gestor, ["SECRETARIA"])
    assert (await c.post(f"/admin/accounts/{account_id}/status", headers=a, json={"active": False})).status_code == 422
    r = await c.post(f"/admin/accounts/{account_id}/status", headers=a, json={"active": False, "reason": "Inadimplência"})
    assert r.status_code == 200 and r.json()["active"] is False
    assert (await c.get("/patients", headers=sec)).status_code == 403
    assert (await c.post("/auth/login", json={"email": me["user"]["email"], "password": PW})).status_code == 403
    me2 = (await c.get("/auth/me", headers={"Authorization": gestor["Authorization"]})).json()
    assert me2["clinics"] == [] and me2["blocked_accounts"][0]["reason"] == "SUSPENSA"
    # Suspensa também não paga pelo portal
    assert (await c.get(f"/billing/accounts/{account_id}", headers={"Authorization": gestor["Authorization"]})).status_code == 403
    await c.post(f"/admin/accounts/{account_id}/status", headers=a, json={"active": True})
    assert (await c.get("/patients", headers=sec)).status_code == 200
    logs = await db.auditlog.find_many(where={"entity": "Account", "entity_id": account_id})
    assert {x.action for x in logs} >= {"SUSPENDER", "REATIVAR"}


async def test_expiry_grace_then_block_and_pay_to_unlock(app_client):
    c = app_client
    a = await staff_headers(c)
    # Venceu há 10 dias: em carência, acesso liberado e alerta para o gestor
    acc, plan, manager_email = await new_company(c, a, monthly="199.90", expires=(today() - timedelta(days=10)).isoformat())
    assert acc["plan_status"] == "EM_CARENCIA"
    gh = await first_access(c, manager_email)
    s = (await c.get("/auth/me", headers=gh)).json()
    assert s["clinics"] and s["billing_alerts"][0]["status"] == "EM_CARENCIA"
    assert s["billing_alerts"][0]["block_on"] == (today() + timedelta(days=6)).isoformat()
    sec = await add_member(c, {**gh, "X-Clinic-Id": s["clinics"][0]["id"]}, ["SECRETARIA"])
    sec_email = (await c.get("/auth/me", headers=sec)).json()["user"]["email"]

    # Passou da carência (16 dias): bloqueado
    await db.account.update(where={"id": acc["id"]}, data={"plan_expires_on": date_to_db(today() - timedelta(days=16))})
    assert (await c.get("/patients", headers=sec)).status_code == 403
    r = await login(c, sec_email)
    assert r.status_code == 403 and "venceu" in r.json()["detail"]
    # O gestor entra (só para pagar)
    r = await login(c, manager_email)
    assert r.status_code == 200 and r.json()["clinics"] == []
    blocked = r.json()["blocked_accounts"][0]
    assert blocked["reason"] == "PLANO_VENCIDO" and blocked["can_pay"] is True
    gh = {"Authorization": f"Bearer {r.json()['access_token']}"}

    # Gestor gera a fatura, escolhe PIX; período começa hoje (estava bloqueado)
    r = await c.post(f"/billing/accounts/{acc['id']}/invoices", headers=gh)
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["amount"] == 199.9 and inv["period_start"] == today().isoformat() and inv["status"] == "ABERTA"
    assert (await c.post(f"/billing/accounts/{acc['id']}/invoices", headers=gh)).status_code == 409
    r = await c.post(f"/billing/invoices/{inv['id']}/checkout", headers=gh, json={"method": "PIX"})
    assert r.status_code == 200 and r.json()["pix_code"] and r.json()["checkout_url"]
    charge = (await db.invoice.find_unique(where={"id": inv["id"]})).provider_charge_id

    # Webhook com assinatura inválida é recusado
    payload = json.dumps({"event_id": "evt-1", "type": "PAGO", "charge_id": charge, "amount": "199.90", "method": "PIX"}).encode()
    assert (await c.post("/billing/webhook/simulado", content=payload, headers={SIGNATURE_HEADER: "x"})).status_code == 401
    # Pagamento parcial não libera o acesso
    partial = json.dumps({"event_id": "evt-0", "type": "PAGO", "charge_id": charge, "amount": "1.00", "method": "PIX"}).encode()
    r = await c.post("/billing/webhook/simulado", content=partial, headers={SIGNATURE_HEADER: sign_payload(partial)})
    assert r.json()["result"] == "pendente_conferencia"
    assert (await db.invoice.find_unique(where={"id": inv["id"]})).status == "ABERTA"
    # Webhook válido confirma; repetido é ignorado (idempotente)
    r = await c.post("/billing/webhook/simulado", content=payload, headers={SIGNATURE_HEADER: sign_payload(payload)})
    assert r.json()["result"] == "pago"
    r = await c.post("/billing/webhook/simulado", content=payload, headers={SIGNATURE_HEADER: sign_payload(payload)})
    assert r.json()["result"] == "duplicado"

    detail = (await c.get(f"/billing/accounts/{acc['id']}", headers=gh)).json()
    assert detail["plan_status"] == "EM_DIA" and detail["invoices"][0]["status"] == "PAGA"
    assert detail["plan_expires_on"] == inv["period_end"]
    assert (await c.get("/patients", headers=sec)).status_code == 200  # acesso liberado de novo


async def test_admin_billing_cycle_cancel_manual_and_permissions(app_client):
    c = app_client
    a = await staff_headers(c)
    sup = await staff_headers(c, "SUPORTE")
    acc, plan, manager_email = await new_company(c, a, monthly="100.00", annual="1000.00", expires=(today() + timedelta(days=5)).isoformat())
    # Rotina gera a fatura de quem vence em até 10 dias; segunda execução não duplica
    assert (await c.post("/admin/billing/run", headers=sup)).status_code == 403
    await c.post("/admin/billing/run", headers=a)
    r = await c.get(f"/admin/invoices?account_id={acc['id']}&status=abertas", headers=sup)
    assert r.json()["total"] == 1
    inv = r.json()["items"][0]
    assert inv["period_start"] == (today() + timedelta(days=5)).isoformat() and inv["amount"] == 100.0
    await c.post("/admin/billing/run", headers=a)
    assert (await c.get(f"/admin/invoices?account_id={acc['id']}&status=todas", headers=a)).json()["total"] == 1

    # Cancelar (com motivo) permite gerar de novo; gestor troca para anual
    assert (await c.post(f"/admin/invoices/{inv['id']}/cancel", headers=a, json={"reason": ""})).status_code == 422
    assert (await c.post(f"/admin/invoices/{inv['id']}/cancel", headers=a, json={"reason": "Plano alterado"})).status_code == 200
    gh = await first_access(c, manager_email)
    r = await c.put(f"/billing/accounts/{acc['id']}/cycle", headers=gh, json={"cycle": "ANUAL"})
    assert r.status_code == 200 and r.json()["billing_cycle"] == "ANUAL"
    r = await c.post(f"/admin/accounts/{acc['id']}/invoices", headers=a)
    assert r.status_code == 201 and r.json()["amount"] == 1000.0 and r.json()["cycle"] == "ANUAL"
    new_inv = r.json()
    # Baixa manual estende o vencimento em 12 meses
    r = await c.post(f"/admin/invoices/{new_inv['id']}/mark-paid", headers=a, json={"note": "Transferência"})
    assert r.status_code == 200 and r.json()["payment_method"] == "MANUAL"
    detail = (await c.get(f"/admin/accounts/{acc['id']}", headers=a)).json()
    assert detail["plan_expires_on"] == new_inv["period_end"]
    # Checkout simulado: página do gateway paga a fatura por webhook assinado
    r = await c.post(f"/admin/accounts/{acc['id']}/invoices", headers=a)
    third = r.json()
    r = await c.post(f"/billing/invoices/{third['id']}/checkout", headers=gh, json={"method": "CARTAO_DEBITO"})
    assert r.status_code == 200 and r.json()["checkout_url"].endswith((await db.invoice.find_unique(where={"id": third["id"]})).provider_charge_id)
    charge = (await db.invoice.find_unique(where={"id": third["id"]})).provider_charge_id
    # Página simulada exige login de gestor da própria empresa
    assert (await c.post(f"/billing/simulated/{charge}/pay", json={"outcome": "PAGO"})).status_code == 401
    outsider = await register(c)
    oh = {"Authorization": outsider["Authorization"]}
    assert (await c.get(f"/billing/simulated/{charge}", headers=oh)).status_code == 404
    assert (await c.post(f"/billing/simulated/{charge}/pay", headers=oh, json={"outcome": "PAGO"})).status_code == 404
    assert (await c.post(f"/billing/simulated/{charge}/pay", headers=gh, json={"outcome": "PAGO"})).json()["result"] == "pago"
    # Outro gestor (de outra empresa) não vê as faturas desta
    assert (await c.get(f"/billing/accounts/{acc['id']}", headers=oh)).status_code == 404
