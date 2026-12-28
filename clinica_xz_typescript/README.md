# Clínica XZ Estética — Demo de Agendamento

Demonstração navegável de portfólio para clínica de estética com jornada de agendamento, acompanhamento de consultas, painel administrativo demonstrativo, CRM enxuto em fonte única e **simulador interativo de WhatsApp** (sem envio de mensagens reais).

> **Aviso de demonstração:** os dados desta aplicação são fictícios, isolados por navegador e expiram após 7 dias. Não informe dados pessoais ou de saúde reais.

## Arquitetura

- **Web (`next` App Router + TypeScript):** páginas responsivas e Route Handlers em `/api`.
- **PostgreSQL 16 (`prisma`):** persistência das sessões demo, catálogo global, agenda com constraint de exclusão `btree_gist`, histórico de chat simulado, `outbox_events`, `processed_events` e contadores atômicos `rate_limit_counters`.
- **RabbitMQ 3.13 + Worker independente (`worker/`):** publicação transacional via outbox com *publisher confirms*, filas duráveis (`confirmation.requests`, `confirmation.replies`), 3 filas de retry com TTL (`5s`, `30s`, `2m`) e routing keys dedicadas, filas `.dlq`, deduplicação em `processed_events` antes do `ack`, limpeza periódica de sessões vencidas e reconexão com backoff exponencial.
- **Sincronização da UI:** polling HTTP a cada 5 segundos, pausado automaticamente quando a aba fica oculta (`document.visibilityState === 'hidden'`).

## Segurança e isolamento

- Sessão demo criada no servidor com JWT HS256 de 15 minutos em cookie `HttpOnly` e token opaco de renovação rotativo por 7 dias (apenas hash SHA-256 salvo no banco; cookie restrito a `/api/demo/refresh`).
- Nenhum token JWT ou refresh é armazenado em `localStorage`, URLs ou logs (`src/shared/logger.ts` redige credenciais e PII automaticamente).
- `demo_session_id` resolvido exclusivamente no servidor com **Clean Architecture Policies** nos Use Cases, filtro por sessão nos repositórios e FKs compostas `(demo_session_id, id)` no PostgreSQL. Acesso cruzado retorna HTTP `404`.
- Bootstrap (`POST /api/demo/session`) valida `Origin` estrito; todas as demais mutações exigem `Origin` + `X-CSRF-Token`.
- Limite de payload JSON em 16 KB (`413`), validação Zod (`400`) e rate limit atômico no PostgreSQL com falha fechada (`503`) em escritas e criação de sessão.

## Desenvolvimento local (`pnpm`)

Requer **Node.js 22–24** e **pnpm 12.30.1**.

```bash
# 1. Instalar dependências (lockfile versionado)
pnpm install --frozen-lockfile

# 2. Copiar exemplo de variáveis e preencher valores locais
# (fora do Compose, troque os hosts "postgres" e "rabbitmq" por localhost)
cp .env.example .env

# 3. Validar/gerar Prisma e aplicar migrações + seed (quando PostgreSQL estiver ativo)
pnpm prisma:validate
pnpm prisma:generate
pnpm exec prisma migrate deploy
pnpm exec tsx prisma/seed.ts

# 4. Rodar web e worker em terminais separados
# Web em http://localhost:3002 (APP_URL no .env deve ser essa mesma origem)
pnpm dev
# Worker (outro terminal)
pnpm worker:build && node --env-file=.env dist/worker/worker/index.js
```

## Verificações e testes

```bash
pnpm test          # Vitest (unit, integration e UI)
pnpm typecheck     # TypeScript do web e do worker
pnpm lint          # ESLint
pnpm worker:build  # Build CommonJS do worker
pnpm build         # Build standalone do Next.js
pnpm audit         # Auditoria de vulnerabilidades
```

> Os testes automatizados usam doubles isolados em memória onde PostgreSQL/RabbitMQ não estão em execução no host local, cobrindo políticas, CSRF, limites, concorrência, outbox, retry/DLQ e fluxos de UI sem tocar serviços externos.

## Deploy no Dokploy (Docker Compose)

1. Configure o repositório e o arquivo `docker-compose.yml` no Dokploy (não publique portas de `postgres`, `rabbitmq` ou painel de gestão).
2. Preencha todas as variáveis listadas em `.env.example` no ambiente do Dokploy (defina `TRUSTED_PROXY_HOPS=1` atrás do Traefik).
3. Aponte o domínio HTTPS para o serviço `web` na porta interna `3000`.
4. Antes de liberar o tráfego na primeira versão (ou novas migrações), execute `prisma migrate deploy` e `tsx prisma/seed.ts` **uma única vez**.
5. Confirme healthchecks de `postgres` e `rabbitmq`, logs estruturados do `worker` (`outbox_pending_telemetry`) e fluxo completo ponta a ponta.

## Limitações explícitas

- Não há integração real com WhatsApp Business, envio de e-mail/SMS, pagamentos, prontuário ou múltiplos profissionais/salas.
- Painel **Admin** e **CRM** são visões demonstrativas abertas da própria sessão demo (não substituem autenticação administrativa de produção).
- As imagens do `Dockerfile` e o `docker-compose.yml` ainda não tiveram o build testado.
