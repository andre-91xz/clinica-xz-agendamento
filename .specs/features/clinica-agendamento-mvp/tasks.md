# Clinica Agendamento MVP Tasks

**Approved**: 2026-12-24 - user: "pronto, crie na pasta clinica_xz_typescript o projeto"
**Slice gate**: `pnpm --dir clinica_xz_typescript test`
**Run unit**: `pnpm --dir clinica_xz_typescript exec vitest run --reporter=verbose tests/unit`
**Run integration**: `pnpm --dir clinica_xz_typescript exec vitest run --reporter=verbose tests/integration`
**Run ui**: `pnpm --dir clinica_xz_typescript exec vitest run --reporter=verbose tests/ui`
**Build**: `pnpm --dir clinica_xz_typescript build; pnpm --dir clinica_xz_typescript typecheck; pnpm --dir clinica_xz_typescript lint; pnpm --dir clinica_xz_typescript test`

## Slices

- [x] **S1** Fundação Next.js/Prisma, sessão demo isolada e navegação base - AUTH-01..05, NAV-01..02, INFRA-02
  Where: `package.json`, `tsconfig.json`, `tsconfig.worker.json`, `prisma/schema.prisma`, `prisma/migrations/`, `src/shared/logger.ts`, `src/domain/auth/`, `src/domain/policies/`, `src/application/use-cases/session/`, `src/server/auth/`, `src/app/api/demo/`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/layout/`, `src/hooks/use-demo-session.tsx`, `tests/unit/`, `tests/integration/`, `tests/ui/`
  Agents: `backend-dados` (schema Prisma, migrações SQL raw com `btree_gist` e FKs compostas, policies Clean Architecture, auth/sessão e logger compartilhado) + `frontend-ui` (tokens `ui-ux-pro-max`, `DemoShell`, aviso persistente da demo, diálogo de reinício e `use-demo-session` com refresh single-flight)
- [x] **S2** Proteção CSRF/origem, validação de entrada, rate limiting no PostgreSQL e blindagem de segredos - SEC-01..04
  Where: `src/server/security/`, `src/server/http/`, `src/app/api/demo/`, `tests/unit/`, `tests/integration/`
  Agents: `backend-dados` (5 pipelines distintos de validação, `extractTrustedClientIp` com `TRUSTED_PROXY_HOPS`, `JsonBodyGuard` 16 KB, rate limit fail-closed `503` e redação de logs)
- [x] **S3** Catálogo global, disponibilidade, agendamento concorrente e Minhas consultas - BOOK-01..05, MINE-01
  Where: `prisma/seed.ts`, `src/domain/availability/`, `src/domain/appointments/`, `src/application/use-cases/appointments/`, `src/app/api/services/`, `src/app/api/availability/`, `src/app/api/appointments/`, `src/app/page.tsx`, `src/app/minhas-consultas/page.tsx`, `src/hooks/use-visibility-polling.ts`, `tests/`
  Agents: `backend-dados` (seed dos 4 serviços, cálculo `America/Sao_Paulo`, criação transacional + outbox, mapeamento `23P01` → `409`) + `frontend-ui` (wizard `/` em 4 etapas e `/minhas-consultas` com polling 5s)
- [x] **S4** Painel administrativo: filtros, transições com versão, remarcação e reenvio - ADM-01..05
  Where: `src/application/use-cases/appointments/`, `src/app/api/appointments/[id]/`, `src/app/admin/page.tsx`, `src/components/admin/`, `tests/`
  Agents: `backend-dados` (atualizações condicionais por `version`, remarcação atômica, `POST /confirmation` restrito a visitante resetando `status` para `AGENDADO`) + `frontend-ui` (`/admin` com filtros, diálogo de confirmação, remarcação e indicação de clientes fictícios sem chat)
- [x] **S5** CRM enxuto com ficha fictícia e histórico em fonte única - CRM-01..02
  Where: `src/application/use-cases/clients/`, `src/app/api/clients/`, `src/app/crm/page.tsx`, `src/app/crm/[id]/page.tsx`, `src/components/crm/`, `tests/`
  Agents: `backend-dados` (consultas isoladas por sessão e 404 para cross-session) + `frontend-ui` (lista `/crm` e ficha `/crm/[id]` refletindo `appointments.status`)
- [x] **S6** Worker independente, outbox publisher, RabbitMQ (retry/DLQ), consumidores idempotentes e limpeza periódica - MSG-01..06
  Where: `src/messaging/`, `worker/index.ts`, `worker/publisher.ts`, `worker/cleanup.ts`, `worker/consumers/`, `tests/unit/`, `tests/integration/`
  Agents: `worker-mensageria` (exchange `clinic.events`, `x-dead-letter-routing-key` dedicado por fila, checagem de sessão/agendamento antes de `processed_events`, marcador `async_error_*` em DLQ, telemetria 60s e loop de limpeza 60m)
- [x] **S7** Simulador de WhatsApp, respostas idempotentes e sincronização via polling - CHAT-01..05
  Where: `src/application/use-cases/chat/`, `src/app/api/chat/`, `src/app/whatsapp/page.tsx`, `src/components/chat/`, `tests/`
  Agents: `backend-dados` (`GET /api/chat` com `pendingReply`/`processingError`, `POST /api/chat/replies` retornando `202` sem alterar `appointments.status` e proteção única por versão) + `frontend-ui` (`/whatsapp` explicitamente simulado, `Processando`, timeout 30s, `aria-live` e `Retry-After`)
- [x] **S8** Containers multi-stage (`web`/`worker`), Compose/Dokploy, `.env.example`, `README.md` e revisão QA/Segurança - INFRA-01
  Where: `Dockerfile`, `docker-compose.yml`, `.env.example`, `README.md`, `tests/integration/`
  Agents: `worker-mensageria` (`Dockerfile`, `docker-compose.yml` com `TRUSTED_PROXY_HOPS` e sem portas públicas para DB/broker, `.env.example` e `README.md`) + `qa-seguranca` (auditoria independente de isolamento, CSRF, concorrência, mensageria e estados inválidos sem editar código de produção)

## Handoff

**Settled mid-build:** 2026-12-24 - user: "pronto, crie na pasta clinica_xz_typescript o projeto" (app root in `clinica_xz_typescript/` using `pnpm@12.30.1`)
**Dispatched:** QA Security Verifier (validate.md) at f8b720597e82461d387a57668665b1703863ef1f (returned)
**Walked:** none
