# CuidaiMed

SaaS de gestão para médicos e clínicas: cadastros, agenda de consultas e exames, prontuário eletrônico,
receita e documentos com assinatura digital, financeiro e dashboard. Web responsivo (computador, tablet
e celular), em português do Brasil, moeda BRL e fuso de Brasília.

| Camada | Tecnologia |
|---|---|
| Frontend | Next.js 16 (App Router), TypeScript, Tailwind CSS 4, SWR — porta **3008** |
| Backend | Python 3.12, FastAPI (REST), Prisma Client Python — porta **8007** |
| Banco | PostgreSQL 17 (Prisma Migrate) |
| Autenticação | JWT de acesso (15 min) + refresh token rotativo em cookie httpOnly, Argon2id, perfis por clínica |

## Como rodar (Docker)

```bash
cp .env.example .env          # gere segredos novos (instruções no arquivo)
docker compose up -d --build
```

- Aplicação: http://localhost:3008
- API (Swagger): http://localhost:8007/api/docs
- PostgreSQL: localhost:5438

Na primeira subida o backend aplica as migrações e, com `SEED_DEMO=true`, cria dados de demonstração.

### Usuários de demonstração (senha `Cuidai@2026`)

| E-mail | Perfil |
|---|---|
| gestor@demo.cuidaimed.com.br | Gestor (2 clínicas) |
| secretaria@demo.cuidaimed.com.br | Secretária |
| medico@demo.cuidaimed.com.br | Médica (Dra. Helena Duarte, Cardiologia) |
| pediatra@demo.cuidaimed.com.br | Médico (Dr. Rafael Nunes, Pediatria) |
| admin@demo.cuidaimed.com.br | Administrador da plataforma (painel `/admin`: clientes, filiais, usuários, planos, faturas e equipe) |
| suporte@demo.cuidaimed.com.br | Suporte da plataforma (painel `/admin` só para consulta) |

### Administração da plataforma

O painel `/admin` cadastra as empresas clientes (tenants) com suas filiais, usuários, plano e faturas. A equipe
da plataforma tem dois níveis — **Administrador** (altera) e **Suporte** (só consulta) — e não enxerga pacientes,
agenda, prontuário nem financeiro das clínicas. Usuários criados com senha definida por outra pessoa trocam a
senha no primeiro acesso.

**Cobrança:** o plano vence e, após 15 dias de carência, o acesso da empresa é bloqueado até o pagamento. O gestor
paga em **Configurações → Assinatura** (ou `/assinatura`) por PIX, boleto ou cartão. Em desenvolvimento o
gateway é **simulado** (`BILLING_PROVIDER=simulado`): a página de pagamento simulada aprova ou recusa e o
backend recebe o webhook assinado como faria com um gateway real.

O primeiro administrador é criado pelo comando (a senha é pedida no terminal); os demais, em `/admin/equipe`:

```bash
docker compose exec backend python -m app.create_admin --email suporte@suaempresa.com.br --name "Suporte"
# sem Docker: cd backend && .venv\Scripts\python -m app.create_admin --email ... --name ...
```

> A assinatura digital roda com o provedor **simulado** (`SIGNATURE_PROVIDER=simulado`). Documentos saem
> marcados "ASSINATURA SIMULADA — SEM VALIDADE JURÍDICA" e o backend recusa esse provedor em produção.

## Testes

```bash
# Backend: unitários + integração (usa o banco cuidaimed_test criado pelo compose)
docker compose exec backend pytest -q

# Frontend: utilitários de formatação brasileira + typecheck
cd frontend && npm install && npm test && npm run typecheck
```

## Desenvolvimento sem Docker

No Windows, com o PostgreSQL portátil em `.local/` (banco local sem senha, só em localhost:5438):

```powershell
powershell -ExecutionPolicy Bypass -File .\run-local.ps1        # sobe banco, backend e frontend
powershell -ExecutionPolicy Bypass -File .\run-local.ps1 -Stop  # para tudo
```

Logs em `.local\logs`. Manualmente:

```bash
# Backend (requer PostgreSQL acessível em DATABASE_URL)
cd backend && python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
prisma generate && prisma migrate deploy
uvicorn app.main:app --port 8007 --reload

# Frontend (faz proxy de /api para http://localhost:8007)
cd frontend && npm install && npm run dev
```

## Estrutura

```
backend/
  prisma/schema.prisma        modelo de dados (fonte da verdade) e migrações
  app/main.py                 app FastAPI, CORS, cabeçalhos de segurança
  app/deps.py                 autenticação e isolamento por clínica (X-Clinic-Id)
  app/permissions.py          matriz de permissões por perfil
  app/audit.py                trilha de auditoria
  app/crypto.py               criptografia AES-256-GCM de dados clínicos
  app/signature/              camada isolada de assinatura (interface + adaptadores)
  app/routers/                auth, clínicas, cadastros, pacientes, agenda, prontuário,
                              receitas/documentos, financeiro, dashboard, verificação pública
  tests/                      pytest (unitários e integração)
frontend/
  src/app/(app)/              telas autenticadas (dashboard, agenda, pacientes, ...)
  src/app/imprimir/           modelos de impressão de receita e atestado/documentos
  src/app/verificar/          verificação pública de autenticidade
  src/components/             UI acessível, agenda/calendário, prontuário
  src/lib/                    cliente da API, sessão, formatos pt-BR
docs/                         arquitetura, premissas e perguntas em aberto, segurança/LGPD
```

## Documentação

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md) — visão técnica, fluxos e decisões
- [docs/PREMISSAS.md](docs/PREMISSAS.md) — premissas [SUPOR] adotadas por módulo e perguntas em aberto
- [docs/SEGURANCA_LGPD.md](docs/SEGURANCA_LGPD.md) — controles de segurança, LGPD e checklist de produção

Fora do escopo do MVP (não implementado): telemedicina por vídeo, faturamento TISS/integração com
operadoras, anexos no prontuário e modelos por especialidade, envio automático de lembretes.
