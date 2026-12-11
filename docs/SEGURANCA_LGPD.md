# Segurança e LGPD

Dados de saúde são dados pessoais sensíveis (LGPD, art. 11). Controles implementados:

## Controle de acesso
- Isolamento por clínica em todas as rotas (`X-Clinic-Id` + membership ativa); acesso a registro de
  outra clínica responde 404.
- Permissões por perfil (`backend/app/permissions.py`); autoria verificada para editar prontuário e
  assinar documentos.
- Frontend esconde o que o perfil não pode usar, mas a autoridade é sempre o backend.

- **Administração da plataforma** (`platform_role`: ADMIN altera, SUPORTE só consulta): gerencia empresas
  clientes, filiais, usuários, planos e faturas pelos endpoints `/api/v1/admin/*`. Não tem vínculo com clínicas,
  portanto não passa no `clinic_ctx` e não acessa pacientes, agenda, prontuário, documentos ou financeiro
  (princípio do mínimo necessário). O primeiro admin é criado por linha de comando. Todas as ações são auditadas.
- **Plano vencido**: após a carência, o filtro de acesso (`account_access_where`) bloqueia a empresa em todas
  as rotas, inclusive com token já emitido.
- **Cadastro de médico compartilhado** entre empresas (mesmo CRM): só é editável se o médico atende apenas
  filiais da empresa que edita.
- **Cobrança**: telas de assinatura exigem gestor ativo da empresa; o checkout simulado também. O pagamento
  só é confirmado por webhook com assinatura HMAC válida, idempotente, e com valor ≥ ao da fatura.
- **Empresa suspensa**: `clinic_ctx` exige filial ativa de empresa ativa; a suspensão vale na próxima requisição,
  mesmo com token já emitido.

## Autenticação
- Argon2id para senhas; política mínima (8+ caracteres, letras e números).
- JWT de acesso curto (15 min) só em memória; refresh opaco em cookie `httpOnly` + `SameSite=Strict`,
  armazenado como hash, rotacionado, com revogação por família ao detectar reuso. O cliente serializa as
  renovações (inclusive entre abas, via Web Locks) para que uso legítimo em paralelo não pareça reuso.
- Troca de senha revoga todas as sessões. Senha definida por outra pessoa (admin/gestor) obriga troca no
  primeiro acesso.
- Limites de tentativas (em memória, `app/ratelimit.py`): login por IP e falhas por e-mail (trava o e-mail
  por 15 min, mesmo vindo de vários IPs); troca de senha por usuário; verificação pública por IP e por
  documento (10 erros de código de acesso travam aquele documento por 15 min). Login com e-mail inexistente
  gasta o mesmo tempo que senha errada (não revela quem tem cadastro). Comparação do código de acesso em
  tempo constante.
- IP do cliente: só o `X-Forwarded-For` acrescentado pelos proxies confiáveis é considerado
  (`TRUSTED_PROXY_HOPS`, padrão 1; use 0 se a API ficar exposta sem proxy).

## Criptografia
- **Em repouso (aplicação):** conteúdo do prontuário, problemas, alergias, itens de receita, documentos
  e conteúdo assinado são cifrados com AES-256-GCM (`DATA_ENCRYPTION_KEY`).
- **Em repouso (infra):** em produção use volume/disco criptografado e backups criptografados.
- **Em trânsito:** em produção, publique atrás de proxy TLS (HTTPS) e defina `COOKIE_SECURE=true`
  (o backend recusa iniciar em produção sem isso e envia HSTS).

## Cabeçalhos e superfície exposta
- Frontend: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; em produção também
  CSP restritiva (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`) e HSTS.
- Em produção a API não publica `/api/docs` nem `/api/openapi.json`, e o backend recusa iniciar com
  `SEED_DEMO=true`, assinatura simulada ou cobrança simulada.
- No `docker-compose.yml`, banco e API escutam só em `127.0.0.1`; o acesso externo é pelo frontend.

## Integridade e rastreabilidade
- Auditoria de leitura e alteração de prontuário, receitas e documentos (RN-01); auditoria imutável.
- Versões do prontuário e registros de assinatura imutáveis por trigger.
- Sobreposição de agenda protegida por constraint no banco.

## Checklist de produção
- [ ] Gerar segredos novos (`JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `SIGNATURE_SECRET`, senha do banco) e guardar em cofre.
- [ ] `APP_ENV=production`, `COOKIE_SECURE=true`, `SEED_DEMO=false`, `CORS_ORIGINS` com o domínio real.
- [ ] Implementar e configurar o adaptador do provedor ICP-Brasil (`SIGNATURE_PROVIDER=icp_nuvem`) — o simulado é bloqueado.
- [ ] Implementar o adaptador do gateway de pagamento (`BILLING_PROVIDER`) e definir `BILLING_WEBHOOK_SECRET` (≥ 16 caracteres).
- [ ] Ajustar `TRUSTED_PROXY_HOPS` ao número de proxies na frente da API.
- [ ] TLS no proxy reverso; não expor as portas 5438/8007 publicamente.
- [ ] Backup criptografado do PostgreSQL e plano de rotação da chave de dados.
- [ ] Rate limiting distribuído (o atual é em memória, por instância).
- [ ] Política de privacidade, base legal (tutela da saúde) e canal do titular.
