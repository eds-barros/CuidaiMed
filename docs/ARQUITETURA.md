# Arquitetura

## Visão geral

```
Navegador ──HTTPS──► Next.js (3008) ──/api/v1/* (rewrite)──► FastAPI (8007) ──► PostgreSQL
                       telas, impressão                    regras, auditoria,       Prisma
                                                           criptografia, assinatura
                                                                 │
                                                                 └─► Provedor de assinatura (adaptador)
```

O frontend faz proxy de `/api/v1/*` para o backend. Assim o cookie do refresh token é first-party
(`httpOnly`, `SameSite=Strict`, path `/api/v1/auth`) e o navegador nunca fala direto com a porta 8007.

## Multi-clínica (RN-00, RN-10)

- `Account` agrupa várias `Clinic`. O usuário (`User`) é global; o vínculo com cada clínica é uma
  `Membership` com uma lista de perfis (`GESTOR`, `SECRETARIA`, `MEDICO`).
- Toda requisição de dados envia `X-Clinic-Id`. A dependência `clinic_ctx` (backend/app/deps.py) confere
  a membership ativa e todas as consultas filtram por `clinic_id`. Registro de outra clínica responde
  **404** (não revela existência).
- Médico é global (CRM+UF único — RN-21) e ligado às clínicas por `DoctorClinic`, que guarda expediente,
  duração padrão e valor da consulta naquela clínica (RN-22, RN-45).
- Especialidades e categorias financeiras com `clinic_id` nulo são listas do sistema; a clínica pode
  criar as suas.

### Empresas clientes (tenants) e painel da plataforma

`Account` (empresa cliente, com dados cadastrais e `Plan`) → `Clinic` (filiais) → `Membership` (usuário + perfis
por filial). O painel `/admin` (frontend) e `/api/v1/admin/*` (backend, `app/routers/admin.py`) são exclusivos de
usuários com `platform_role` (`platform_reader` para consultas, `platform_admin` para alterações). Regras de
plano, carência e suspensão ficam em `app/tenancy.py`; o filtro de empresa com acesso está em
`deps.account_access_where`/`active_membership_where`, usado no login, na sessão e no `clinic_ctx`.

### Cobrança

`app/billing/`: `base.py` (interface `BillingProvider`), `providers.py` (simulado + esqueleto do gateway real) e
`service.py` (geração de faturas, checkout, webhook idempotente, baixa manual, rotina periódica no `lifespan`).
Rotas do gestor em `app/routers/billing.py` (`/billing/*`); o webhook é `POST /billing/webhook/{provedor}`,
validado por HMAC. Fatura paga estende `Account.plan_expires_on` até o fim do período.

## Autenticação

- Login devolve um JWT de acesso (HS256, 15 min) mantido só em memória no navegador.
- O refresh token é opaco (48 bytes aleatórios), guardado no banco como SHA-256, rotacionado a cada uso.
  Reuso de um token já rotacionado revoga toda a família (detecção de roubo).
- Senhas com Argon2id. Limites de tentativas em `app/ratelimit.py` (login por IP e por e-mail, troca de senha,
  verificação pública). `must_change_password` restringe a sessão às rotas `/auth/*` até a troca.

## Agenda (RN-40..46)

- Consultas e exames/procedimentos usam a mesma tabela `appointments` (`type` = CONSULTA | PROCEDIMENTO).
- Sobreposição por médico é verificada na aplicação **e** no banco (constraint `EXCLUDE USING gist`
  com `tstzrange`, ignorando canceladas). A verificação vale entre clínicas: o médico não pode estar em
  dois lugares.
- Transições de status em `validate_transition` (testada): falta só após o horário (RN-43);
  cancelamento exige motivo e mantém o registro (RN-42).
- Ao marcar "realizada", gera-se automaticamente a conta a receber do atendimento (se houver valor).
- Lembretes (RN-46): implementada a **confirmação manual** (data, usuário e canal). O envio automático
  aguarda definição de canal e antecedência.

## Prontuário (RN-60..64)

- `RecordEntry` (um por consulta realizada) + `RecordEntryVersion` (cada edição cria versão nova).
  Trigger no banco impede `UPDATE`/`DELETE` em versões (RN-63).
- Conteúdo: anamnese, exame objetivo, sinais vitais (IMC calculado), hipótese diagnóstica, CID-10,
  conduta. Lista de problemas, alergias e medicamentos da última receita dão acesso rápido ao estado atual.
- Campos clínicos são gravados criptografados (AES-256-GCM).

## Receita e documentos (RN-50..55)

Fluxo comum para receita, atestado, declaração de comparecimento, solicitação de exames e encaminhamento:

```
RASCUNHO ──assinar──► ASSINADO (imutável) ──corrigir──► novo RASCUNHO com replaces_id
     │                     ▲
     └──► AGUARDANDO_ASSINATURA (provedor em nuvem pede autorização) ──status──┘
     └──► FALHA_ASSINATURA (pode editar e tentar de novo)
```

- O conteúdo canônico (JSON ordenado com clínica, médico, paciente, data e itens) é assinado; o hash
  SHA-256 e o próprio conteúdo (criptografado) ficam em `signature_records`, imutável por trigger.
- A camada `app/signature/` define a interface `SignatureProvider` (`sign`, `status`, `verify`).
  Trocar o fornecedor = escrever um adaptador e mudar `SIGNATURE_PROVIDER`. Nada mais muda (RN-52).
- Só documento `ASSINADO` com assinatura válida é liberado para impressão/entrega (RN-53).
- Verificação (RN-55): código de verificação + código de acesso de 6 dígitos, impressos com QR Code,
  na página pública `/verificar`, que recalcula o hash e confere a assinatura.

## Financeiro

`financial_entries` com `kind` RECEBER/PAGAR, categorias (padrão + da clínica), parcelamento mensal,
baixa com forma de pagamento, estorno e cancelamento com motivo (sem exclusão física — RN-03).
Recebimentos de plano de saúde são lançamentos com convênio associado (sem TISS).

## Auditoria (RN-01)

`audit_logs` registra usuário, ação, data/hora, entidade, id e IP. Leitura e alteração de prontuário,
receitas e documentos sempre geram registro; cadastros, agenda e financeiro registram alterações.
Trigger impede alterar/apagar registros de auditoria.
