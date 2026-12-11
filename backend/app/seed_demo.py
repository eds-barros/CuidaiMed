"""Dados de demonstração (executar com SEED_DEMO=true). Idempotente: não roda se a clínica demo existir.

Usuários (senha: Cuidai@2026):
  gestor@demo.cuidaimed.com.br      — Gestor
  secretaria@demo.cuidaimed.com.br  — Secretária
  medico@demo.cuidaimed.com.br      — Médico (Dra. Helena Duarte, Cardiologia)
  pediatra@demo.cuidaimed.com.br    — Médico (Dr. Rafael Nunes, Pediatria)
  admin@demo.cuidaimed.com.br       — Equipe da plataforma, nível Administrador (painel /admin)
  suporte@demo.cuidaimed.com.br     — Equipe da plataforma, nível Suporte (só leitura)
"""
from __future__ import annotations

import asyncio
import random
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from .config import settings
from .db import db
from .security import hash_password
from .seed_defaults import seed_clinic_defaults, seed_reference_data
from .utils import date_to_db, today

PASSWORD = "Cuidai@2026"
DEMO_EMAIL = "gestor@demo.cuidaimed.com.br"

PATIENTS = [
    ("Ana Beatriz Souza", "52998224725", date(1988, 3, 14), "FEMININO", "11987654321"),
    ("Carlos Eduardo Lima", "11144477735", date(1975, 7, 2), "MASCULINO", "11912345678"),
    ("Mariana Alves Costa", "39053344705", date(2016, 11, 20), "FEMININO", "11998761234"),
    ("João Pedro Martins", "15350946056", date(1959, 1, 30), "MASCULINO", "11976543210"),
    ("Luiza Fernandes Rocha", "74682489070", date(1992, 9, 8), "FEMININO", "11965432198"),
    ("Pedro Henrique Gomes", "86288366757", date(2019, 5, 17), "MASCULINO", "11954321987"),
    ("Fernanda Ribeiro Dias", "28625587887", date(1981, 12, 1), "FEMININO", "11943219876"),
    ("Roberto Carlos Pinto", "12345678909", date(1948, 4, 25), "MASCULINO", "11932198765"),
]

PRICES = {
    "Hemograma completo": "35.00", "Glicemia de jejum": "15.00", "Raio-X de tórax": "90.00",
    "Tomografia computadorizada de crânio": "450.00", "Eletrocardiograma": "80.00",
    "Ecocardiograma transtorácico": "280.00", "Ultrassonografia de abdome total": "220.00",
}


ADMIN_EMAIL = "admin@demo.cuidaimed.com.br"
SUPPORT_EMAIL = "suporte@demo.cuidaimed.com.br"

# Planos de exemplo (somente demonstração; valores fictícios).
DEMO_PLANS = [
    ("Essencial", "Consultório com uma unidade", 1, 5, "199.00", "1990.00"),
    ("Profissional", "Clínica com até 3 unidades", 3, 20, "499.00", "4990.00"),
    ("Rede", "Redes de clínicas, sem limites", None, None, "1490.00", "14900.00"),
]


async def seed_platform() -> None:
    """Planos, administrador da plataforma e dados da empresa demo. Idempotente."""
    for name, desc, max_c, max_u, price, annual in DEMO_PLANS:
        plan = await db.plan.find_unique(where={"name": name})
        if not plan:
            await db.plan.create(data={"name": name, "description": desc, "max_clinics": max_c, "max_users": max_u,
                                       "monthly_price": Decimal(price), "annual_price": Decimal(annual)})
        elif plan.annual_price is None:
            await db.plan.update(where={"id": plan.id}, data={"annual_price": Decimal(annual)})
    if not await db.user.find_unique(where={"email": ADMIN_EMAIL}):
        await db.user.create(data={"email": ADMIN_EMAIL, "name": "Suporte CuidaiMed", "password_hash": hash_password(PASSWORD), "platform_role": "ADMIN"})
    if not await db.user.find_unique(where={"email": SUPPORT_EMAIL}):
        await db.user.create(data={"email": SUPPORT_EMAIL, "name": "Atendimento CuidaiMed", "password_hash": hash_password(PASSWORD), "platform_role": "SUPORTE"})
    gestor = await db.user.find_unique(where={"email": DEMO_EMAIL})
    if gestor:
        m = await db.membership.find_first(where={"user_id": gestor.id}, include={"clinic": True})
        acc = await db.account.find_unique(where={"id": m.clinic.account_id})
        if acc and not acc.plan_id:
            plan = await db.plan.find_unique(where={"name": "Profissional"})
            await db.account.update(
                where={"id": acc.id},
                data={
                    "legal_name": "Grupo CuidaiMed Demo Serviços Médicos Ltda.",
                    "cnpj": "12.345.678/0001-95",
                    "email": "financeiro@demo.cuidaimed.com.br",
                    "phone": "(11) 3214-3773",
                    "responsible_name": "Paula Mendes",
                    "plan_id": plan.id,
                    "plan_expires_on": date_to_db(today() + timedelta(days=180)),
                },
            )


async def run() -> None:
    await db.connect()
    try:
        await seed_reference_data()
        if await db.user.find_unique(where={"email": DEMO_EMAIL}):
            await seed_platform()
            print("Demo já existe — dados da plataforma conferidos.")
            return
        pw = hash_password(PASSWORD)
        account = await db.account.create(data={"name": "Grupo CuidaiMed Demo"})
        clinic = await db.clinic.create(
            data={
                "account_id": account.id, "name": "Clínica CuidaiMed - Unidade Centro", "cnpj": "12.345.678/0001-90",
                "phone": "(11) 3214-3773", "email": "contato@demo.cuidaimed.com.br", "cep": "01310-100",
                "street": "Av. Paulista", "number": "1000", "complement": "Sala 101", "district": "Bela Vista",
                "city": "São Paulo", "uf": "SP",
            }
        )
        clinic2 = await db.clinic.create(
            data={"account_id": account.id, "name": "Clínica CuidaiMed - Unidade Norte", "city": "São Paulo", "uf": "SP", "phone": "(11) 3214-0000"}
        )
        for c in (clinic, clinic2):
            await seed_clinic_defaults(c.id)
        for name, price in PRICES.items():
            await db.procedure.update_many(where={"clinic_id": clinic.id, "name": name}, data={"price": Decimal(price)})

        async def user(email, name, roles, clinics=(clinic.id,)):
            u = await db.user.create(data={"email": email, "name": name, "password_hash": pw})
            for cid in clinics:
                await db.membership.create(data={"user_id": u.id, "clinic_id": cid, "roles": roles})
            return u

        await user(DEMO_EMAIL, "Gestora Paula Mendes", ["GESTOR"], (clinic.id, clinic2.id))
        await user("secretaria@demo.cuidaimed.com.br", "Secretária Joana Prado", ["SECRETARIA"])
        u_med = await user("medico@demo.cuidaimed.com.br", "Dra. Helena Duarte", ["MEDICO"], (clinic.id, clinic2.id))
        u_ped = await user("pediatra@demo.cuidaimed.com.br", "Dr. Rafael Nunes", ["MEDICO"])

        spec = {s.name: s.id for s in await db.specialty.find_many(where={"clinic_id": None})}
        doctors = []
        for uid, name, crm, sp, price in (
            (u_med.id, "Dra. Helena Duarte", "123456", "Cardiologia", "350.00"),
            (u_ped.id, "Dr. Rafael Nunes", "234567", "Pediatria", "300.00"),
            (None, "Dr. Marcos Tavares", "345678", "Ortopedia e Traumatologia", "320.00"),
            (None, "Dra. Sofia Albuquerque", "456789", "Dermatologia", "280.00"),
            (None, "Dr. André Vasconcelos", "567890", "Clínica Médica", "250.00"),
        ):
            d = await db.doctor.create(data={"user_id": uid, "name": name, "crm": crm, "crm_uf": "SP", "specialty_id": spec[sp], "email": None})
            await db.doctorclinic.create(
                data={"doctor_id": d.id, "clinic_id": clinic.id, "work_days": [1, 2, 3, 4, 5], "work_start": "08:00", "work_end": "18:00", "slot_minutes": 30, "consultation_price": Decimal(price)}
            )
            doctors.append(d)
        await db.doctorclinic.create(data={"doctor_id": doctors[0].id, "clinic_id": clinic2.id, "work_days": [6], "work_start": "08:00", "work_end": "12:00"})

        plans = [await db.healthplan.create(data={"clinic_id": clinic.id, "name": n, "ans_code": code}) for n, code in (("Saúde Total", "123456"), ("Vida Plena", "654321"), ("MedCare Empresarial", "111222"))]

        patients = []
        for i, (name, cpf, birth, sex, phone) in enumerate(PATIENTS):
            p = await db.patient.create(
                data={
                    "clinic_id": clinic.id, "name": name, "cpf": cpf, "birth_date": date_to_db(birth), "sex": sex, "phone": phone,
                    "email": None, "health_plan_id": plans[i % 3].id if i % 2 == 0 else None,
                    "health_plan_card": f"0000{i}12345" if i % 2 == 0 else None,
                }
            )
            await db.patientaddress.create(
                data={"patient_id": p.id, "clinic_id": clinic.id, "type": "RESIDENCIAL", "cep": "01310-200", "street": "Rua Augusta", "number": str(100 + i * 10), "district": "Consolação", "city": "São Paulo", "uf": "SP", "is_primary": True}
            )
            if i % 3 == 0:
                await db.patientaddress.create(
                    data={"patient_id": p.id, "clinic_id": clinic.id, "type": "TRABALHO", "cep": "04538-133", "street": "Av. Brigadeiro Faria Lima", "number": "3477", "district": "Itaim Bibi", "city": "São Paulo", "uf": "SP"}
                )
            patients.append(p)

        procs = {p.name: p for p in await db.procedure.find_many(where={"clinic_id": clinic.id})}
        rnd = random.Random(42)
        t = today()
        tz = settings.timezone
        for offset in range(-12, 8):
            day = t + timedelta(days=offset)
            if day.weekday() >= 5:
                continue
            for di, d in enumerate(doctors[:4]):
                hours = rnd.sample([8, 9, 10, 11, 14, 15, 16, 17], 3)
                for h in hours:
                    p = rnd.choice(patients if di != 1 else [x for x in patients if x.birth_date.year >= 2010] or patients)
                    start = datetime.combine(day, time(h, 0), tzinfo=tz)
                    if offset < 0:
                        status = rnd.choices(["REALIZADA", "FALTOU", "CANCELADA"], [75, 15, 10])[0]
                    elif offset == 0:
                        status = rnd.choice(["CONFIRMADA", "AGENDADA", "REALIZADA"]) if h < 12 else rnd.choice(["CONFIRMADA", "AGENDADA"])
                    else:
                        status = rnd.choice(["AGENDADA", "AGENDADA", "CONFIRMADA"])
                    conv = p.health_plan_id is not None
                    a = await db.appointment.create(
                        data={
                            "clinic_id": clinic.id, "type": "CONSULTA", "patient_id": p.id, "doctor_id": d.id,
                            "start_at": start, "end_at": start + timedelta(minutes=30), "status": status,
                            "payment_type": "CONVENIO" if conv else "PARTICULAR", "health_plan_id": p.health_plan_id,
                            "price": Decimal("350.00") if di == 0 else Decimal("280.00"),
                            "cancel_reason": "Paciente solicitou remarcação" if status == "CANCELADA" else None,
                            "confirmed_at": start - timedelta(days=1) if status in ("CONFIRMADA", "REALIZADA") else None,
                            "confirmation_channel": "WHATSAPP" if status in ("CONFIRMADA", "REALIZADA") else None,
                            "completed_at": start if status == "REALIZADA" else None,
                        }
                    )
                    if status == "REALIZADA":
                        cat = await db.financialcategory.find_first(where={"clinic_id": None, "name": "Consultas - plano de saúde" if conv else "Consultas - particular"})
                        paid = offset < -2
                        await db.financialentry.create(
                            data={
                                "clinic_id": clinic.id, "kind": "RECEBER", "category_id": cat.id, "description": f"Consulta - {d.name} - {p.name}",
                                "amount": a.price, "due_date": date_to_db(day + timedelta(days=30 if conv else 0)), "patient_id": p.id,
                                "appointment_id": a.id, "health_plan_id": p.health_plan_id,
                                "status": "PAGO" if paid and not conv else "ABERTO",
                                "paid_at": date_to_db(day) if paid and not conv else None,
                                "paid_amount": a.price if paid and not conv else None,
                                "payment_method": rnd.choice(["PIX", "CARTAO_CREDITO", "DINHEIRO"]) if paid and not conv else None,
                            }
                        )
            # Exames (procedimentos) na mesma agenda
            for name, h in (("Eletrocardiograma", 13), ("Raio-X de tórax", 12)):
                proc = procs.get(name)
                if not proc:
                    continue
                p = rnd.choice(patients)
                start = datetime.combine(day, time(h, 0), tzinfo=tz)
                await db.appointment.create(
                    data={
                        "clinic_id": clinic.id, "type": "PROCEDIMENTO", "patient_id": p.id, "procedure_id": proc.id,
                        "doctor_id": doctors[0].id if name == "Eletrocardiograma" else None,
                        "start_at": start, "end_at": start + timedelta(minutes=proc.duration_minutes),
                        "status": "REALIZADA" if offset < 0 else "AGENDADA", "payment_type": "PARTICULAR", "price": proc.price,
                        "completed_at": start if offset < 0 else None,
                    }
                )

        pay_cats = {c.name: c.id for c in await db.financialcategory.find_many(where={"clinic_id": None, "kind": "PAGAR"})}
        for desc, cat, amount, days, paid, supplier in (
            ("Aluguel da sala", "Aluguel e condomínio", "6500.00", -5, True, "Imobiliária Central"),
            ("Resmas de papel e toner", "Material de expediente", "480.90", -2, False, "Papelaria Paulista"),
            ("Luvas, seringas e gazes", "Material para procedimentos", "1320.50", 3, False, "Distribuidora Hospitalar SP"),
            ("Eletrocardiógrafo (parcela)", "Patrimônio (equipamentos e mobiliário)", "890.00", 10, False, "MedEquip"),
            ("Internet e telefonia", "Água, luz, telefone e internet", "389.90", -1, True, "Telecom BR"),
        ):
            await db.financialentry.create(
                data={
                    "clinic_id": clinic.id, "kind": "PAGAR", "category_id": pay_cats[cat], "description": desc, "amount": Decimal(amount),
                    "due_date": date_to_db(t + timedelta(days=days)), "supplier": supplier,
                    "status": "PAGO" if paid else "ABERTO", "paid_at": date_to_db(t + timedelta(days=days)) if paid else None,
                    "paid_amount": Decimal(amount) if paid else None, "payment_method": "BOLETO" if paid else None,
                }
            )
        await seed_platform()
        print("Dados de demonstração criados. Senha de todos os usuários:", PASSWORD)
    finally:
        await db.disconnect()


if __name__ == "__main__":
    asyncio.run(run())
