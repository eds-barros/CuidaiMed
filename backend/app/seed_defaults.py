"""Dados de referência: especialidades (lista CFM), categorias financeiras e catálogo inicial de procedimentos."""
from __future__ import annotations

from decimal import Decimal

from .db import db

# Especialidades médicas reconhecidas pelo CFM (55). Conferir com a resolução vigente antes de produção.
SPECIALTIES = [
    "Acupuntura", "Alergia e Imunologia", "Anestesiologia", "Angiologia", "Cardiologia",
    "Cirurgia Cardiovascular", "Cirurgia da Mão", "Cirurgia de Cabeça e Pescoço",
    "Cirurgia do Aparelho Digestivo", "Cirurgia Geral", "Cirurgia Oncológica", "Cirurgia Pediátrica",
    "Cirurgia Plástica", "Cirurgia Torácica", "Cirurgia Vascular", "Clínica Médica", "Coloproctologia",
    "Dermatologia", "Endocrinologia e Metabologia", "Endoscopia", "Gastroenterologia", "Genética Médica",
    "Geriatria", "Ginecologia e Obstetrícia", "Hematologia e Hemoterapia", "Homeopatia", "Infectologia",
    "Mastologia", "Medicina de Emergência", "Medicina de Família e Comunidade", "Medicina do Trabalho",
    "Medicina de Tráfego", "Medicina Esportiva", "Medicina Física e Reabilitação", "Medicina Intensiva",
    "Medicina Legal e Perícia Médica", "Medicina Nuclear", "Medicina Preventiva e Social", "Nefrologia",
    "Neurocirurgia", "Neurologia", "Nutrologia", "Oftalmologia", "Oncologia Clínica",
    "Ortopedia e Traumatologia", "Otorrinolaringologia", "Patologia",
    "Patologia Clínica/Medicina Laboratorial", "Pediatria", "Pneumologia", "Psiquiatria",
    "Radiologia e Diagnóstico por Imagem", "Radioterapia", "Reumatologia", "Urologia",
]

FIN_CATEGORIES = {
    "RECEBER": [
        "Consultas - particular",
        "Consultas - plano de saúde",
        "Exames e procedimentos - particular",
        "Exames e procedimentos - plano de saúde",
        "Outras receitas",
    ],
    "PAGAR": [
        "Material de expediente",
        "Material para procedimentos",
        "Patrimônio (equipamentos e mobiliário)",
        "Aluguel e condomínio",
        "Serviços de terceiros",
        "Folha de pagamento",
        "Impostos e taxas",
        "Água, luz, telefone e internet",
        "Outras despesas",
    ],
}

# (nome, categoria, duração em minutos, instruções de preparo)
DEFAULT_PROCEDURES = [
    ("Hemograma completo", "EXAME_LABORATORIAL", 15, "Jejum não obrigatório."),
    ("Glicemia de jejum", "EXAME_LABORATORIAL", 15, "Jejum de 8 horas."),
    ("Colesterol total e frações", "EXAME_LABORATORIAL", 15, "Jejum de 12 horas."),
    ("Exame de urina (EAS)", "EXAME_LABORATORIAL", 15, "Primeira urina da manhã."),
    ("TSH e T4 livre", "EXAME_LABORATORIAL", 15, None),
    ("Raio-X de tórax", "EXAME_IMAGEM", 20, "Retirar objetos metálicos."),
    ("Raio-X de coluna lombar", "EXAME_IMAGEM", 20, "Retirar objetos metálicos."),
    ("Ultrassonografia de abdome total", "EXAME_IMAGEM", 30, "Jejum de 8 horas."),
    ("Tomografia computadorizada de crânio", "EXAME_IMAGEM", 30, "Informar uso de contraste e alergias."),
    ("Ressonância magnética de joelho", "EXAME_IMAGEM", 45, "Informar implantes metálicos ou marca-passo."),
    ("Mamografia bilateral", "EXAME_IMAGEM", 20, "Não usar desodorante ou talco no dia."),
    ("Eletrocardiograma", "EXAME_CARDIOLOGICO", 20, None),
    ("Ecocardiograma transtorácico", "EXAME_CARDIOLOGICO", 40, None),
    ("Teste ergométrico", "EXAME_CARDIOLOGICO", 45, "Roupa e calçado confortáveis."),
    ("Curativo simples", "PROCEDIMENTO_CLINICO", 20, None),
    ("Aplicação de medicamento injetável", "PROCEDIMENTO_CLINICO", 15, "Trazer a receita e o medicamento."),
]


async def seed_reference_data() -> None:
    """Idempotente: cria especialidades e categorias do sistema que ainda não existem."""
    existing = {s.name for s in await db.specialty.find_many(where={"clinic_id": None})}
    missing = [{"name": n} for n in SPECIALTIES if n not in existing]
    if missing:
        await db.specialty.create_many(data=missing)
    cats = {(str(c.kind), c.name) for c in await db.financialcategory.find_many(where={"clinic_id": None})}
    new_cats = [{"kind": k, "name": n} for k, names in FIN_CATEGORIES.items() for n in names if (k, n) not in cats]
    if new_cats:
        await db.financialcategory.create_many(data=new_cats)


async def seed_clinic_defaults(clinic_id: str) -> None:
    """Catálogo inicial de procedimentos para uma clínica nova (preço zero: a clínica define)."""
    if await db.procedure.count(where={"clinic_id": clinic_id}) > 0:
        return
    await db.procedure.create_many(
        data=[
            {
                "clinic_id": clinic_id,
                "name": name,
                "category": cat,
                "duration_minutes": minutes,
                "preparation": prep,
                "price": Decimal("0"),
            }
            for name, cat, minutes, prep in DEFAULT_PROCEDURES
        ]
    )
