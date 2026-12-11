# Premissas adotadas e perguntas em aberto

As regras marcadas como **[SUPOR]** na especificação foram implementadas com as premissas abaixo, pois não
houve confirmação prévia. Cada uma é fácil de ajustar; o local no código está indicado.

## Módulo 1 — Clínicas, perfis e auditoria

| Regra | Premissa adotada | Onde |
|---|---|---|
| RN-03 | Nada com histórico clínico ou financeiro é apagado. Cadastros são inativados; agendamentos cancelados; lançamentos financeiros cancelados com motivo; rascunhos de receita "descartados". Triggers no banco impedem alterar/apagar versões de prontuário, assinaturas e auditoria. | migração inicial |
| RN-11 | Permissões: **Gestor** administra clínica, usuários, cadastros, agenda, financeiro (receber e pagar) e auditoria, **sem** acesso ao conteúdo clínico. **Secretária** opera agenda, cadastros e contas a receber, sem conteúdo clínico e sem contas a pagar. **Médico** opera agenda e pacientes e acessa o prontuário. Um usuário pode ter mais de um perfil na mesma clínica. | `backend/app/permissions.py` |
| RN-13 | Secretária não vê prontuário, receitas nem documentos clínicos (nem para impressão). | idem |
| RN-01 | Leituras de prontuário/receita/documento também são auditadas, não só alterações. | `audit.py` e routers clínicos |

**Perguntas em aberto**
1. O Gestor que também é médico deve ter os dois perfis (hoje é possível marcar ambos)?
2. A secretária precisa imprimir receitas/atestados assinados para entregar ao paciente? Hoje só o médico.
3. Por quanto tempo os logs de auditoria devem ser retidos?

## Módulo 2 — Médicos

| Regra | Premissa adotada |
|---|---|
| RN-20 | Campos: nome, CRM, UF, especialidade (uma principal), RQE, e-mail e telefone (opcionais). |
| RN-22 | Médico pode ter vínculo com várias clínicas. Ao cadastrar um CRM/UF já existente, o sistema pede confirmação para **vincular** o médico existente. Inativar desativa só o vínculo com a clínica atual. |
| RN-45 | Por médico **e por clínica**: dias da semana, início/fim do expediente, duração padrão da consulta e valor particular. Consultas fora do expediente são bloqueadas. |
| Especialidades | Lista das 55 especialidades do CFM carregada automaticamente; a clínica pode criar especialidades próprias. Conferir a lista com a resolução vigente. |

**Perguntas em aberto**
4. Médico pode ter mais de uma especialidade (ex.: Clínica Médica e Cardiologia)?
5. Intervalo de almoço/bloqueios de agenda (férias, congressos) — necessário já no MVP?

## Módulo 3 — Pacientes

| Regra | Premissa adotada |
|---|---|
| RN-30 | Documento de identificação = **CPF** (obrigatório e validado). Demais campos: data de nascimento (obrigatória, para calcular a idade exibida em todas as telas), sexo, telefone, e-mail, convênio e carteirinha, observações. |
| Endereços | Vários endereços por paciente (Residencial, Trabalho, Outro), com um marcado como principal. |
| RN-31 | Duplicidade = mesmo CPF na mesma clínica. A tela verifica ao sair do campo CPF e o backend bloqueia com 409, exibindo o cadastro existente. |

**Perguntas em aberto**
6. Como cadastrar recém-nascidos e estrangeiros sem CPF (CNS, passaporte, CPF do responsável)?
7. Deve existir nome social?

## Módulo 4 — Agenda

| Regra | Premissa adotada |
|---|---|
| RN-40 | Sobreposição checada para o médico **em todas as clínicas**. Exames sem médico responsável não entram na checagem (não há controle de sala/equipamento). |
| RN-41 | Transições: Agendada ⇄ Confirmada → Realizada / Faltou / Cancelada (finais). Remarcar volta para "Agendada". "Realizada" só a partir do dia da consulta. |
| RN-46 | Implementada a confirmação manual (canal: telefone, WhatsApp, e-mail, SMS, presencial) e a lista de confirmações pendentes nas próximas 48h no dashboard. Envio automático **não** implementado. |
| Fuso | Horários em America/Sao_Paulo (UTC−3). |
| Financeiro | Ao marcar "Realizada", cria-se a conta a receber do atendimento com o valor do agendamento. |

**Perguntas em aberto**
8. Canal (SMS, WhatsApp, e-mail) e antecedência dos lembretes automáticos.
9. Exames precisam de controle de sala/equipamento para evitar conflito?
10. Permitir encaixe (sobreposição autorizada pelo gestor)?

## Módulo 6 — Prontuário

| Regra | Premissa adotada |
|---|---|
| RN-60 | Registro exige consulta "realizada"; só o médico da consulta registra. Botão "Iniciar atendimento" marca como realizada. |
| RN-62 | Edição somente pelo médico autor; cada edição cria nova versão com autor, data e motivo. |
| RN-64 | Perfis autorizados = todos os usuários com perfil Médico na clínica (leitura, para continuidade do cuidado). |
| Conteúdo | Anamnese (queixa, HDA, antecedentes, hábitos, medicamentos em uso, revisão de sistemas), exame objetivo, sinais vitais, hipótese diagnóstica, CID-10, conduta. Lista de problemas (ativo/resolvido), alergias e medicamentos da última receita. |

**Perguntas em aberto**
11. O acesso de outros médicos ao prontuário deve exigir justificativa ou consentimento?
12. Há necessidade de "quebra de vidro" (acesso emergencial auditado)?

## Módulo 5 — Receita e documentos

| Regra | Premissa adotada |
|---|---|
| RN-50/04 | Campos da receita conforme RN-50 + campo livre "orientações gerais" (presente no modelo enviado). Nenhuma regra de conteúdo (controle especial, antimicrobianos etc.) foi implementada. |
| RN-51 | Emissão exige consulta realizada e o médico da consulta. |
| RN-52 | Interface `SignatureProvider` com adaptador **simulado** (desenvolvimento, HMAC) e esqueleto `icp_nuvem` para o fornecedor a ser escolhido. Fluxo suporta assinatura imediata ou pendente (autorização no app do provedor). |
| RN-54 | Correção cria nova receita (rascunho) vinculada à anterior; a anterior permanece válida e aparece como "substituída". |
| RN-55 | Mecanismo: código de verificação + código de acesso de 6 dígitos + QR Code apontando para `/verificar`, que mostra o conteúdo assinado e confere hash e assinatura. |
| Documentos | Atestado (dias, data de início, CID opcional só com autorização do paciente), declaração de comparecimento, solicitação de exames (do catálogo ou livre) e encaminhamento (especialidade, prioridade, motivo, resumo) usam o mesmo fluxo de assinatura. |
| Impressão | Modelos de receita e atestado seguem as imagens de referência, sem marcas de terceiros. Assinatura simulada imprime aviso "sem validade jurídica". |

**Perguntas em aberto**
13. Qual provedor ICP-Brasil em nuvem será usado? O provedor deve assinar PDF (PAdES) para validação no validar.iti.gov.br — hoje a impressão é HTML/"salvar como PDF".
14. Como o paciente recebe o documento digital (e-mail, WhatsApp, link)? Hoje: impresso/PDF com QR.

## Financeiro (pedido adicional)

| Tema | Premissa adotada |
|---|---|
| Contas a receber | Consultas e exames (particular e plano de saúde) e outras receitas; paciente e convênio opcionais. |
| Contas a pagar | Material de expediente, material para procedimentos, patrimônio, aluguel, serviços, folha, impostos, utilidades e outras. Gestor pode criar categorias. |
| Parcelamento | Mensal, até 36 parcelas, centavos de arredondamento na última. |

**Perguntas em aberto**
15. Precisa de conciliação bancária, centro de custo ou repasse a médicos?
16. Glosas de convênio devem ser tratadas (sem TISS)?

## Administração da plataforma — clientes, filiais e usuários (pedido adicional)

Decisões confirmadas com o usuário: painel exclusivo para a equipe da plataforma; autocadastro (`/cadastro`)
mantido; dados básicos da empresa + plano/assinatura.

| Tema | Premissa adotada |
|---|---|
| Modelo | Empresa cliente = `Account`; filiais = `Clinic`; usuários = `User` + `Membership` (perfis por filial). Já existia; ganhou dados da empresa e plano. |
| Equipe da plataforma | `platform_role` no usuário: **Administrador** (altera tudo no painel) ou **Suporte** (só consulta). Não é perfil de clínica: a equipe não tem vínculo com filiais e não acessa dados clínicos, de pacientes ou financeiros das clínicas. Sempre deve existir ao menos um Administrador ativo; ninguém rebaixa o próprio nível. |
| Criação de admin | O primeiro Administrador só por linha de comando (`python -m app.create_admin`). Depois, Administradores cadastram a equipe em `/admin/equipe`. |
| Dados da empresa | Nome fantasia, razão social, CNPJ (validado, único), e-mail, telefone, responsável pelo contrato, observações internas. |
| Plano | Cadastro de planos com limite de filiais e de usuários (vazio = ilimitado), preço mensal e preço anual. Empresa sem plano não tem limites nem cobrança — é o caso do autocadastro até o admin atribuir um plano. |
| Contagem de usuários | Pessoas distintas com acesso ativo em filial ativa da empresa (quem acessa 3 filiais conta 1 vez). |
| Limites | Valem no painel admin e nas telas do gestor do cliente (nova filial, novo usuário, reativação). Reduzir o plano abaixo do uso atual não remove acessos; apenas bloqueia novos. |
| Vencimento | **Bloqueia automaticamente após 15 dias de carência** (`PLAN_GRACE_DAYS`). Situações: em dia → vence em breve (≤ 15 dias) → em carência (acesso mantido, com aviso) → bloqueado. Bloqueada, só o gestor entra, e apenas na tela de assinatura para pagar; pagar libera na hora. |
| Suspensão | Exige motivo; bloqueia na hora o acesso de todos os usuários às filiais da empresa (inclusive tokens já emitidos) e o login. Nada é excluído; pode ser reativada. |
| Filiais | Inativar filial bloqueia o acesso a ela; a última filial ativa não pode ser inativada (para isso, suspender a empresa). Nova filial recebe os cadastros padrão (especialidades, procedimentos, categorias financeiras). |
| Senha inicial | Usuário criado pelo admin ou pelo gestor (com senha definida por outra pessoa) e senha redefinida pelo admin **obrigam a troca no primeiro acesso**: até trocar, a API só aceita as rotas de autenticação. |
| Usuários | O admin cria o usuário com senha inicial e define, por filial, os perfis (Gestor, Secretária, Médico). Perfil Médico exige vincular um médico já cadastrado na filial (CRM é cadastrado pelo gestor em Médicos). Redefinir senha encerra as sessões abertas. |
| Auditoria | Toda ação do painel é registrada (empresa, plano, filial, usuário, senha, suspensão). |

### Cobrança integrada

Decisões confirmadas: adaptador de gateway + provedor simulado; formas PIX, boleto, cartão de crédito e cartão
de débito; ciclo mensal ou anual (escolhido pelo gestor ou pelo admin).

| Tema | Premissa adotada |
|---|---|
| Gateway | Interface `BillingProvider` (`app/billing/`). Só existe o provedor **simulado** (bloqueado em produção); o gateway real é um adaptador a implementar (`BILLING_PROVIDER`), sem escolha de empresa feita aqui. |
| Fatura | Uma fatura por período do plano; no máximo uma em aberto por empresa. Período começa no vencimento atual (ou hoje, se não houver vencimento ou a empresa estiver bloqueada); vencimento da fatura = início do período. Geração automática `INVOICE_ADVANCE_DAYS` (10) dias antes, por rotina a cada 6 h ou pelo botão do admin. |
| Pagamento | Checkout hospedado por fatura: o gestor escolhe a forma e paga na página do gateway (PIX copia-e-cola, linha digitável ou cartão). **Não há cobrança recorrente automática no cartão.** |
| Confirmação | Só por webhook assinado (HMAC-SHA256), idempotente por evento. Confirma apenas se o valor pago for ≥ ao da fatura e a fatura estiver em aberto; caso contrário, registra para conferência. Paga, a fatura estende o vencimento do plano até o fim do período. |
| Baixa manual | Admin pode dar baixa (com observação) ou cancelar (com motivo) faturas em aberto. Tudo auditado. |

**Perguntas em aberto**
- ~~17–20~~ respondidas: bloqueio após 15 dias de carência; troca obrigatória da senha inicial; níveis Suporte/Administrador; cobrança integrada.
21. Quando a mesma pessoa trabalha em duas empresas clientes, o e-mail é o mesmo usuário (hoje sim) — confirmar.
