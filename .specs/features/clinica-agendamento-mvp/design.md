# Clinica Agendamento MVP Design

**Spec**: `.specs/features/clinica-agendamento-mvp/spec.md`
**Status**: Approved
**Reviewed**: review.md

---

## Architecture Overview

O código da aplicação (Next.js App Router, Prisma e Worker) fica em `clinica_xz_typescript/`, gerenciado com `pnpm@12.30.1`.

A aplicação roda em dois processos Node.js/TypeScript separados que compartilham código de domínio, logger e contratos de mensageria: **`web`** (Next.js App Router com páginas e Route Handlers `/api`) e **`worker`** (publicador outbox, consumidores RabbitMQ e limpeza periódica de sessões expiradas). O PostgreSQL 16 (via Prisma) é a fonte única de verdade para sessões, catálogo, agenda, histórico de chat simulado, outbox, deduplicação e contadores de rate limit. O RabbitMQ 3.13 intermedia os eventos assíncronos entre `web` e `worker`.

Todas as regras que alteram o que o usuário vê (cálculo de slots, filtro por data e status, transições de agendamento, políticas de acesso, histórico CRM e idempotência) vivem nas camadas TypeScript testáveis (`src/domain/` e `src/application/`), nunca apenas em componentes de navegador.

```mermaid
flowchart LR
  B[Navegador] -->|HTTPS + Cookies HttpOnly + CSRF| W[web: Next.js Pages & API]
  W --> U[Use Cases + Policies]
  U --> P[(PostgreSQL 16)]
  O[worker: OutboxPublisher] -->|FOR UPDATE SKIP LOCKED| P
  O -->|publisher confirms| R[RabbitMQ: clinic.events]
  R -->|confirmation.requests / replies + retry/DLQ| C[worker: Consumers]
  C -->|tx: processed_events + chat + status| P
  CL[worker: CleanupTimer] -->|batch delete 60m| P
  B -->|polling 5s pausado se aba oculta| W
```

```mermaid
sequenceDiagram
  actor V as Visitante
  participant W as web (API)
  participant DB as PostgreSQL
  participant WK as worker
  participant MQ as RabbitMQ

  V->>W: POST /api/appointments
  W->>DB: tx (appointment AGENDADO v1 + outbox appointment.created)
  W-->>V: 201 Created
  WK->>DB: claim outbox_events (locked_until)
  WK->>MQ: publish clinic.events (confirm)
  WK->>DB: mark published_at
  MQ->>WK: deliver confirmation.requests
  WK->>DB: check session/appt -> tx (processed_events + chat prompt + AGUARDANDO_CONFIRMACAO)
  WK->>MQ: ack
  V->>W: GET /api/chat (polling 5s)
  V->>W: POST /api/chat/replies (CONFIRMAR + idempotencyKey)
  W->>DB: tx (chat CLIENT + outbox whatsapp.reply.received)
  W-->>V: 202 Accepted (processando)
  WK->>MQ: publish -> consume confirmation.replies
  WK->>DB: check session/appt -> tx (processed_events + CONFIRMADO + resposta final)
  WK->>MQ: ack
  V->>W: polling 5s -> status CONFIRMADO
```

---

## Code Reuse Analysis

O repositório ainda é greenfield (contém apenas planos, regras, agentes e skills). Não há código de aplicação para reaproveitar; os módulos abaixo são desenhados para reutilização interna única em todo o projeto:

### Existing Components to Leverage

| Component | Location | How to Use |
| --- | --- | --- |
| `PLANO_IMPLEMENTACAO.md` | `clinica_contexto_geral_projeto/implementacao_backend/PLANO_IMPLEMENTACAO.md` | Referência de modelagem, topologia RabbitMQ, endpoints, limites e Compose/Dokploy. |
| `PLANO_INTERFACE.md` | `clinica_contexto_geral_projeto/implementacao_interface/PLANO_INTERFACE.md` | Referência de telas, aviso da demo, estados e acessibilidade PT-BR. |
| `controle-acesso-clean-architecture` | `.agents/skills/controle-acesso-clean-architecture/SKILL.md` | Padrão de Policies isoladas dentro dos Use Cases + filtro no repositório (AD-001). |
| `ui-ux-pro-max` | `.agents/skills/ui-ux-pro-max-skill-2.5.0/.claude/skills/ui-ux-pro-max/SKILL.md` | Base de tipografia, tokens, contraste WCAG AA e responsividade. |

### Integration Points

| System | Integration Method |
| --- | --- |
| PostgreSQL 16 | Prisma ORM (`prisma/schema.prisma`) + migração SQL raw para `btree_gist`, índices parciais e constraint de exclusão (AD-002). |
| RabbitMQ 3.13 | `amqplib` com confirm channel para publicação, consumo com `ack` manual, filas de retry com TTL e `x-dead-letter-routing-key` dedicado por fila e filas `.dlq` (AD-003). |
| Dokploy | `Dockerfile` multi-stage (`web` e `worker`) + `docker-compose.yml` com healthchecks e volumes persistentes, sem portas públicas para banco/broker. |

### Multi-Agent Coordination Mapping

Conforme `AGENTS.md`: o coordenador define contratos e integra; `backend-dados` implementa `prisma/`, `src/domain/`, `src/shared/`, `src/application/`, `src/server/` e `src/app/api/`; `worker-mensageria` implementa `src/messaging/`, `worker/`, `Dockerfile`, `docker-compose.yml` e `.env.example`; `frontend-ui` implementa `src/app/**/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/` e `src/hooks/`; `qa-seguranca` revisa e testa isolamento, CSRF, concorrência e mensageria após integração, sem editar código de produção.

---

## Components

### Domain Entities & Availability (`src/domain/appointments/`, `src/domain/availability/`)

- **Purpose**: Concentrar invariantes de transição de status, versão e cálculo determinístico de horários livres em `America/Sao_Paulo`.
- **Location**: `src/domain/appointments/appointment-entity.ts`, `src/domain/availability/availability-calculator.ts`
- **Interfaces**:
  - `AppointmentEntity.canTransitionTo(nextStatus: AppointmentStatus): boolean` — valida `AGENDADO → AGUARDANDO_CONFIRMACAO → CONFIRMADO → CONCLUIDO`, `CANCELADO` a partir dos três primeiros, e retorno ativo (`AGENDADO | AGUARDANDO_CONFIRMACAO | CONFIRMADO`) → `AGENDADO` para remarcação/nova confirmação (`ADM-03`, `ADM-04`).
  - `AppointmentEntity.canReschedule(): boolean` — retorna `true` somente para `AGENDADO`, `AGUARDANDO_CONFIRMACAO` ou `CONFIRMADO`.
  - `AppointmentEntity.canRequestConfirmation(isVisitor: boolean): boolean` — retorna `true` somente para status ativo e `isVisitor === true` (`ADM-04`).
  - `computeAvailableSlots(input: { date: string; durationMinutes: number; existing: TimeInterval[]; now: Date }): string[]` — gera slots de 30 min (seg–sex, 09:00–18:00 `America/Sao_Paulo`, próximos 30 dias corridos), descartando passado, término após 18:00 e colisões `[startsAt, endsAt)`.
- **Dependencies**: `date-fns-tz` para conversão determinística `America/Sao_Paulo` ↔ UTC.
- **Reuses**: Nenhum (domínio puro sem dependência de Prisma/HTTP).

### Authorization Policies (`src/domain/policies/`)

- **Purpose**: Aplicar controle de acesso em Clean Architecture (AD-001) por sessão e titularidade do visitante, separado de rotas e middleware.
- **Location**: `src/domain/policies/`
- **Interfaces**:
  - `AuthorizationContext = { demoSessionId: string; visitorClientId: string }`
  - `AppointmentPolicy.canView(ctx, appointment, scope: 'mine' | 'admin'): boolean`
  - `AppointmentPolicy.canManage(ctx, appointment): boolean` (admin view dentro da própria sessão)
  - `ClientPolicy.canView(ctx, client): boolean`
  - `ChatPolicy.canAccess(ctx, appointment): boolean` (somente `appointment.demoSessionId === ctx.demoSessionId && appointment.clientId === ctx.visitorClientId`)
  - `PermissionDeniedError` e `NotFoundError` (mapeados para HTTP `404` na borda para evitar enumeration entre sessões).
- **Dependencies**: Tipos de domínio apenas.
- **Reuses**: Padrão de `controle-acesso-clean-architecture`.

### Shared Logger (`src/shared/logger.ts`)

- **Purpose**: Fornecer logging estruturado JSON compilado tanto no `web` quanto no `worker`, removendo tokens, cookies, senhas e PII (`N4`, `MSG-06`).
- **Location**: `src/shared/logger.ts` (incluído em `tsconfig.json` e `tsconfig.worker.json`).
- **Interfaces**: `logger.info(event, meta)`, `logger.warn(event, meta)`, `logger.error(event, meta)` com allowlist/redação automática de chaves sensíveis (`authorization`, `cookie`, `jwt`, `token`, `password`, `secret`, `phone`, `name`, `email`).

### Application Use Cases (`src/application/use-cases/`)

- **Purpose**: Orquestrar transações, policies, validações e gravação na outbox, permitindo teste unitário completo sem subir HTTP.
- **Location**:
  - `src/application/use-cases/session/`: `InitDemoSessionUseCase`, `RefreshDemoSessionUseCase`, `ResetDemoSessionUseCase`, `CleanupExpiredSessionsUseCase`
  - `src/application/use-cases/appointments/`: `ListServicesUseCase`, `GetAvailabilityUseCase`, `CreateAppointmentUseCase`, `ListAppointmentsUseCase`, `UpdateAppointmentStatusUseCase`, `RescheduleAppointmentUseCase`, `RequestConfirmationUseCase`
  - `src/application/use-cases/clients/`: `ListClientsUseCase`, `GetClientDetailUseCase`
  - `src/application/use-cases/chat/`: `GetChatMessagesUseCase`, `SubmitChatReplyUseCase`
- **Dependencies**: Portas de repositório (`DemoSessionRepository`, `ServiceRepository`, `ClientRepository`, `AppointmentRepository`, `ChatRepository`, `OutboxRepository`, `UnitOfWork`) e Policies.
- **Reuses**: `AppointmentEntity`, `computeAvailableSlots`, `AuthorizationContext`, `logger`.

### Security & HTTP Adapters (`src/server/auth/`, `src/server/security/`, `src/server/http/`)

- **Purpose**: Autenticar cookies de sessão, bloquear abuso, validar payloads e mapear erros de domínio para respostas HTTP padronizadas sem vazar segredos/PII.
- **Location**: `src/server/auth/`, `src/server/security/`, `src/server/http/`
- **Interfaces**:
  - `JwtService.signAccessToken(demoSessionId)` / `verifyAccessToken(token)` — HS256 explícito via `jose`, valida `iss`, `aud`, `exp` (15 min) com `JWT_SECRET` do servidor.
  - `OpaqueTokenService.generate()` / `hash(raw)` — `crypto.randomBytes(32)` em base64url + hash SHA-256 salvo em `demo_sessions.refresh_token_hash`.
  - `CsrfOriginGuard.assertOrigin(req)` (usado no bootstrap `POST /api/demo/session`) e `CsrfOriginGuard.assertValid(req, csrfCookie)` (usado em `refresh`, `reset`, `appointments*`, `chat/replies`): valida `Origin` (ou `Referer` como fallback) igual à origem de `APP_URL` e header `X-CSRF-Token` igual ao cookie `demo_csrf` com `crypto.timingSafeEqual`.
  - `RateLimitService.consume(bucketKey, limit, windowSeconds)` — upsert atômico no PostgreSQL em `rate_limit_counters`; lança `RateLimitUnavailableError` (`503`, fail-closed) em erro de banco nas escritas/criação de sessão.
  - `extractTrustedClientIp(req, trustedProxyHops)` — lê `TRUSTED_PROXY_HOPS` (default `1` em produção/Compose, `0` em dev direto sem proxy). Com `0`, retorna `'local'`; com `>= 1`, lê o índice `length - trustedProxyHops` de `x-forwarded-for`, recorrendo a `x-real-ip` se `x-forwarded-for` estiver ausente e a `'untrusted-proxy'` (com `logger.warn`) se a lista for menor que `TRUSTED_PROXY_HOPS`.
  - `JsonBodyGuard.parse(req, schema)` — lê bytes até no máximo `16 * 1024` (acima retorna `413`) e valida com Zod (inválido retorna `400`).
  - `ErrorMapper` — converte erros de domínio em `400`/`401`/`403`/`404`/`409`/`413`/`429` (`Retry-After`)/`503`.
- **Dependencies**: `jose`, `zod`, `prisma`, `src/shared/logger.ts`, variáveis `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `APP_URL`, `SESSION_TTL_DAYS`, `TRUSTED_PROXY_HOPS`.

### API Contracts

| Endpoint | Request / Query | Sucesso | Regras / Erros principais |
| --- | --- | --- | --- |
| `POST /api/demo/session` | Body vazio (≤16 KB) | `200` (sessão ativa existente) ou `201` (nova criada): `{ sessionId, visitor: { id, name, phoneMasked }, expiresAt, csrfToken }` | Bootstrap valida `Origin` estrito; se houver JWT ativo válido, retorna `200` sem consumir o bucket de criação (`5/15m IP`) nem criar novo seed. |
| `POST /api/demo/refresh` | Cookie `demo_refresh` + `X-CSRF-Token` | `200`: `{ expiresAt, csrfToken }` (novo JWT + refresh rotacionado) | Valida `Origin` + CSRF; `20/15m IP`; resolve sessão por `refresh_token_hash` (401 se inválido/revogado/reutilizado); `10/15m sessão`. |
| `POST /api/demo/reset` | `X-CSRF-Token` (com ou sem JWT ativo) | `201`: `{ sessionId, visitor: { id, name, phoneMasked }, expiresAt, csrfToken }` | Valida `Origin` + CSRF; `5/15m IP`; revoga sessão anterior se existir e cria nova sessão isolada com seed. |
| `GET /api/services` | Sem parâmetros | `200`: `{ services: [{ id, slug, name, durationMinutes, priceCents }] }` | Catálogo global somente leitura; limite leve por IP (`120/1m`). |
| `GET /api/availability` | `?serviceId=<uuid>&date=<YYYY-MM-DD>` | `200`: `{ date, timezone: 'America/Sao_Paulo', slots: [{ startsAt, endsAt, label }] }` | JWT ativo + `120/1m sessão`; `date` deve estar dentro dos próximos 30 dias corridos (`400` fora da janela). |
| `POST /api/appointments` | `{ serviceId, startsAt }` (ISO UTC) | `201`: `{ appointment: AppointmentDTO }` | JWT + CSRF + `20/10m sessão`; `status = AGENDADO`, `version = 1`, outbox `appointment.created` na mesma transação (`409` se `23P01`). |
| `GET /api/appointments` | `?scope=mine\|admin&date=YYYY-MM-DD?&status=...&limit=20?&offset=0?` | `200`: `{ items: AppointmentDTO[], total, limit, offset }` | `limit` capado em `50`; `scope=mine` filtra por `visitorClientId`; `scope=admin` lista toda a sessão. |
| `PATCH /api/appointments/:id` | `{ action: 'cancel' \| 'complete' \| 'reschedule', expectedVersion: number, startsAt?: string }` | `200`: `{ appointment: AppointmentDTO }` | `cancel` e `complete` validam transição e incrementam `version` (`409` se inválido/stale); `reschedule` preserva cliente/serviço, valida exclusão `23P01`, incrementa `version`, volta a `AGENDADO` e enfileira `appointment.confirmation.requested` apenas se `isVisitor === true`. |
| `POST /api/appointments/:id/confirmation` | `{ expectedVersion: number }` | `202`: `{ appointment: AppointmentDTO }` | Apenas para agendamento ativo de cliente visitante (`isVisitor === true`, senão `409`); incrementa `version`, volta `status` para `AGENDADO` e enfileira `appointment.confirmation.requested` na mesma transação. |
| `GET /api/clients` | `?limit=20?&offset=0?` | `200`: `{ items: ClientDTO[], total }` | `limit` max `50`; apenas clientes da sessão. |
| `GET /api/clients/:id` | Path `id` (UUID) | `200`: `{ client: ClientDTO, appointments: AppointmentDTO[] }` | `404` se inexistente ou outra sessão; `appointments` traz status real único. |
| `GET /api/chat` | `?appointmentId=<uuid>` | `200`: `{ appointmentId, appointmentStatus, appointmentVersion, pendingReply: boolean, processingError: { message, occurredAt } \| null, messages: ChatMessageDTO[] }` | Apenas consulta do visitante (`404` para outro cliente/sessão); inclui estado de falha assíncrona se houver (`CHAT-05`). |
| `POST /api/chat/replies` | `{ appointmentId, expectedVersion, reply: 'CONFIRMAR' \| 'CANCELAR', idempotencyKey }` (`idempotencyKey`: string 8–100 chars) | `202`: `{ accepted: true, message: ChatMessageDTO }` | Apenas visitante + `AGUARDANDO_CONFIRMACAO` + `expectedVersion` vigente; não altera `appointments.status`; insere mensagem `CLIENT` e evento outbox atomicamente (`409` se duplicata/concorrência/versão antiga). |

### Prisma Repositories & Transactional Seed (`prisma/`, `src/server/repositories/`)

- **Purpose**: Persistir e consultar dados com filtro obrigatório por `demo_session_id` em todo método privado e atomicidade via transações Prisma.
- **Location**: `prisma/schema.prisma`, `prisma/migrations/`, `prisma/seed.ts`, `src/server/repositories/`
- **Interfaces**:
  - `runInTransaction<T>(fn: (tx) => Promise<T>): Promise<T>`
  - `seedGlobalServices(prisma)` — insere os 4 serviços fictícios de forma idempotente (`upsert`).
  - `seedDemoSession(tx, demoSessionId, now)` — cria visitante fictício (`is_visitor = true`), 2 clientes fictícios e consultas futuras (incluindo consultas em `AGENDADO` e `CONFIRMADO` para demonstrar o painel `/admin` e `/crm` sem chat órfão), protegido por `demo_sessions.seeded_at` e índice único parcial de visitante; sem criar mensagens automáticas de chat.
- **Dependencies**: `@prisma/client`.

### Messaging Contracts & Independent Worker (`src/messaging/`, `worker/`)

- **Purpose**: Publicar eventos pendentes da outbox, consumir filas RabbitMQ com confirmações, retry limitado, DLQ e deduplicação transacional, e rodar limpeza periódica de sessões expiradas (AD-003, `AUTH-05`).
- **Location**: `src/messaging/contracts.ts`, `src/messaging/topology.ts`, `worker/index.ts`, `worker/publisher.ts`, `worker/cleanup.ts`, `worker/consumers/confirmation-request.consumer.ts`, `worker/consumers/confirmation-reply.consumer.ts`
- **Interfaces**:
  - `EventEnvelopeSchema` (Zod): `eventId`, `eventType`, `occurredAt`, `demoSessionId`, `appointmentId`, `appointmentVersion`, e `reply?: 'CONFIRMAR' | 'CANCELAR'`.
  - `OutboxPublisher.runBatch(batchSize)` — seleciona linhas `published_at IS NULL AND (locked_until IS NULL OR locked_until < now())` com `FOR UPDATE SKIP LOCKED`, grava `locked_until = now() + 30s`, publica persistente na exchange `clinic.events` via `ConfirmChannel` e atualiza `published_at = now()` apenas após confirmação.
  - `setupTopology(channel)`:
    - Exchange durável `clinic.events` (`topic`).
    - Fila `confirmation.requests` vinculada a `appointment.created`, `appointment.confirmation.requested` **e** `confirmation.requests.retry`.
    - Fila `confirmation.replies` vinculada a `whatsapp.reply.received` **e** `confirmation.replies.retry`.
    - Filas de retry por fila principal: `<queue>.retry.1` (TTL `5000`), `<queue>.retry.2` (TTL `30000`), `<queue>.retry.3` (TTL `120000`), cada uma com `x-dead-letter-exchange: 'clinic.events'` e `x-dead-letter-routing-key: '<queue>.retry'`, garantindo retorno exato à fila original sem perda por mismatch de routing key.
    - Filas finais `confirmation.requests.dlq` e `confirmation.replies.dlq`.
  - `ConfirmationRequestConsumer.handle(msg)`:
    1. Parse/validação Zod; se inválido, publica em `confirmation.requests.dlq` com confirmação e dá `ack` (`logger.error` sem PII).
    2. Em transação única: verifica se `demo_sessions` e `appointments` ainda existem na sessão; se ausentes (ex.: sessão expirada/limpa), registra `logger.info` sem PII e dá `ack` sem inserir `processed_events` nem enviar à DLQ (`R6`).
    3. Insere `(consumer, event_id)` em `processed_events` (em conflito `23505`, ignora e dá `ack`; se FK `23503`, descarta e dá `ack`).
    4. Se `version === appointmentVersion` e `status === 'AGENDADO'`, insere prompt simulado em `chat_messages` (`direction = 'CLINIC'`, `kind = 'CONFIRMATION_REQUEST'`) e atualiza `status = 'AGUARDANDO_CONFIRMACAO'`. Caso contrário, descarta sem efeito (`N3`).
    5. Somente após commit executa `channel.ack(msg)`.
  - `ConfirmationReplyConsumer.handle(msg)`: mesma sequência transacional de validação de existência/sessão + `processed_events`, exigindo `version === appointmentVersion` e `status === 'AGUARDANDO_CONFIRMACAO'`; atualiza para `CONFIRMADO`/`CANCELADO` e insere resposta final (`"Agendamento confirmado. Até breve!"` ou `"Agendamento cancelado."`, `kind = 'CONFIRMATION_RESULT'`); `ack` somente após commit.
  - Tratamento de falha transitória e DLQ: incrementa `x-retry-count` e publica via `ConfirmChannel` na próxima fila `<queue>.retry.<n>` (`1..3`) antes de dar `ack` na original. Ao exceder 3 tentativas, publica em `<queue>.dlq`, grava `appointments.async_error_version = appointmentVersion` e `async_error_at = now()` (se sessão/agendamento ainda existir) para `GET /api/chat` expor `processingError` (`CHAT-05`), e emite `logger.error` estruturado sem PII.
  - Loops auxiliares em `worker/index.ts`:
    - Telemetria estruturada a cada 60s com contagem de `outbox_events` pendentes (`MSG-06`).
    - Limpeza `CleanupExpiredSessionsUseCase` 30s após boot e depois a cada 60 min em lotes de 100 registros (`AUTH-05`); também executável via `worker/cleanup.ts`.
    - Reconexão RabbitMQ com backoff exponencial (`1s` → `30s`).
- **Dependencies**: `amqplib`, `zod`, `@prisma/client`, `src/shared/logger.ts`.

### Frontend UI & Design System (`src/app/`, `src/components/`, `src/hooks/`)

- **Purpose**: Entregar interface responsiva, acessível em PT-BR e fiel ao `PLANO_INTERFACE.md` e `ui-ux-pro-max`.
- **Location**:
  - `src/app/layout.tsx`, `src/app/globals.css` — fontes `Playfair Display` e `Inter` via `next/font/google`, tokens semânticos (`--bg: #FAF8F6`, `--surface: #FFFFFF`, `--muted: #F3ECE9`, `--ink: #1F1A1D`, `--ink-muted: #574D53`, `--accent: #9D3C66`, `--border: #E7D8DF`, cores de status com contraste ≥ 4,5:1 e ícones Lucide SVG, sem emojis).
  - `src/components/layout/DemoShell.tsx` — navegação fixa (**Agendar**, **Minhas consultas**, **Admin**, **CRM**, **WhatsApp simulado**), menu mobile compacto, destaque da rota ativa, aviso persistente da demo, nome fictício do visitante e botão **Reiniciar demonstração** com diálogo de confirmação.
  - `src/components/ui/` — `Button`, `StatusBadge` (ícone SVG + texto), `ConfirmDialog`, `AlertBanner`, `EmptyState`, `LoadingSkeleton`.
  - `src/hooks/use-demo-session.tsx` — na inicialização sem JWT válido, tenta `POST /api/demo/refresh` primeiro (protegido por mutex single-flight em memória no módulo) antes de cair para `POST /api/demo/session`; chamadas `401` paralelas aguardam a mesma promise de refresh; guarda `csrfToken` apenas em memória/cookie `demo_csrf` e jamais usa `localStorage` para JWT ou refresh.
  - `src/hooks/use-visibility-polling.ts` — executa callback a cada 5000 ms, pausa quando `document.visibilityState === 'hidden'`, retoma ao voltar e respeita `Retry-After` em `429` (AD-004).
  - Páginas: `/` (wizard 4 etapas), `/minhas-consultas`, `/admin`, `/crm`, `/crm/[id]`, `/whatsapp` (timeout visual de 30s para estado `"Processando"` + leitura de `processingError` de `GET /api/chat`).
- **Dependencies**: `react`, `next`, `lucide-react`.

---

## Data Models

```prisma
enum AppointmentStatus {
  AGENDADO
  AGUARDANDO_CONFIRMACAO
  CONFIRMADO
  CONCLUIDO
  CANCELADO
}

enum ChatDirection {
  CLINIC
  CLIENT
}

enum ChatMessageKind {
  CONFIRMATION_REQUEST
  CLIENT_REPLY
  CONFIRMATION_RESULT
}
```

| Tabela | Colunas principais | Restrições / Índices |
| --- | --- | --- |
| `demo_sessions` | `id` (UUID PK), `refresh_token_hash` (text unique), `expires_at` (timestamptz), `revoked_at` (timestamptz nullable), `seeded_at` (timestamptz nullable), `created_at`, `updated_at` | Índice em `expires_at` para limpeza periódica. |
| `rate_limit_counters` | `key_hash` (text), `window_start` (timestamptz), `count` (int), `expires_at` (timestamptz) | PK composta `(key_hash, window_start)`; índice em `expires_at`. |
| `services` | `id` (UUID PK), `slug` (text unique), `name` (text), `duration_minutes` (int), `price_cents` (int), `active` (bool), `created_at`, `updated_at` | Catálogo global somente leitura; sem `demo_session_id`. |
| `clients` | `id` (UUID PK), `demo_session_id` (UUID FK → `demo_sessions` on delete cascade), `name` (text), `phone_masked` (text), `is_visitor` (bool), `created_at`, `updated_at` | Unique composta `(demo_session_id, id)`; índice único parcial `(demo_session_id) WHERE is_visitor = true`. |
| `appointments` | `id` (UUID PK), `demo_session_id` (UUID FK → `demo_sessions` on delete cascade), `client_id` (UUID), `service_id` (UUID FK → `services`), `starts_at` (timestamptz), `ends_at` (timestamptz), `status` (`AppointmentStatus`), `version` (int default 1), `async_error_version` (int nullable), `async_error_at` (timestamptz nullable), `created_at`, `updated_at` | Unique composta `(demo_session_id, id)`; FK composta `(demo_session_id, client_id) → clients(demo_session_id, id)`; índice `(demo_session_id, starts_at)`; índice `(demo_session_id, client_id)`; constraint `EXCLUDE USING gist (demo_session_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status <> 'CANCELADO')`. |
| `chat_messages` | `id` (UUID PK), `demo_session_id` (UUID FK → `demo_sessions` on delete cascade), `appointment_id` (UUID), `appointment_version` (int), `direction` (`ChatDirection`), `kind` (`ChatMessageKind`), `body` (text), `idempotency_key` (text nullable), `created_at` | FK composta `(demo_session_id, appointment_id) → appointments(demo_session_id, id)`; índice `(demo_session_id, appointment_id, created_at)`; unique parcial `(demo_session_id, appointment_id, idempotency_key) WHERE idempotency_key IS NOT NULL`; unique parcial `(demo_session_id, appointment_id, appointment_version) WHERE direction = 'CLIENT'`. |
| `outbox_events` | `id` (UUID PK), `demo_session_id` (UUID FK → `demo_sessions` on delete cascade), `type` (text), `payload` (jsonb), `created_at` (timestamptz), `published_at` (timestamptz nullable), `locked_until` (timestamptz nullable) | Índice parcial `(created_at) WHERE published_at IS NULL`. |
| `processed_events` | `consumer` (text), `event_id` (UUID), `demo_session_id` (UUID FK → `demo_sessions` on delete cascade), `processed_at` (timestamptz) | PK composta `(consumer, event_id)`; cascade na limpeza da sessão. |

---

## Error Handling

Pipelines distintos por tipo de rota antes de qualquer escrita:

1. **Bootstrap (`POST /api/demo/session`)**: body ≤ 16 KB (`413`) → `Origin` estrito (`403`) → se JWT ativo válido existir, retorna sessão (`200`); senão IP rate limit `5/15m` (`429`/`503` fail-closed) → cria sessão + seed em transação + cookies JWT/refresh/CSRF (`201`).
2. **Renovação (`POST /api/demo/refresh`)**: body ≤ 16 KB (`413`) → `Origin` + `X-CSRF-Token` (`403`) → IP rate limit `20/15m` (`429`/`503`) → resolve sessão via `refresh_token_hash` (`401` se ausente/expirado/revogado/reutilizado) → sessão rate limit `10/15m` (`429`/`503`) → rotação atômica + novo JWT (`200`).
3. **Reinício (`POST /api/demo/reset`)**: body ≤ 16 KB (`413`) → `Origin` + `X-CSRF-Token` (`403`) → IP rate limit `5/15m` (`429`/`503`) → revoga sessão anterior se existir JWT/refresh → cria nova sessão + seed + cookies (`201`).
4. **Mutações autenticadas (`POST`/`PATCH /api/appointments*`, `POST /api/chat/replies`)**: body ≤ 16 KB (`413`) → `Origin` + `X-CSRF-Token` (`403`) → JWT + `demo_sessions` ativo (`401`) → sessão rate limit (`20/10m` agenda, `10/10m` chat/confirmação; `429`/`503` fail-closed) → Zod (`400`) → Policy (`404`) → transação PostgreSQL com `version = :expected` / `23P01` / `23505` (`409`).
5. **Leituras autenticadas (`GET /api/*`, exceto `/api/services` público com limite leve por IP)**: JWT + `demo_sessions` ativo (`401`) → sessão rate limit `120/1m` (`429`) → Zod query (`400`) → Policy (`404`).

Qualquer falha durante seed de sessão, criação de agendamento+outbox, resposta no chat+outbox ou processamento do worker reverte integralmente a transação.

---

## Must never

| # | Mechanism |
| --- | --- |
| N1 | `AuthorizationContext` extraído exclusivamente do JWT + `demo_sessions` ativo; Policies (`src/domain/policies/`) checadas nos Use Cases; todo repositório privado filtra `demo_session_id`; FKs compostas `(demo_session_id, id)` no PostgreSQL (`prisma/migrations/`) impedem referências cruzadas. |
| N2 | Constraint PostgreSQL `EXCLUDE USING gist (demo_session_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status <> 'CANCELADO')` (`btree_gist`) em `prisma/migrations/`, capturando erro `23P01` e retornando HTTP `409`. |
| N3 | Atualização condicional transacional (`version = :expected` e transição válida em `AppointmentEntity`), PK composta `(consumer, event_id)` em `processed_events` inserida na mesma transação antes do `ack`, checagem de existência prévia (evitando retry inútil em sessão limpa) e descarte de versões antigas ou status terminais (`CANCELADO`/`CONCLUIDO`) em `worker/consumers/`. |
| N4 | Cookies `HttpOnly` para JWT e refresh (nunca lidos/gravados em `localStorage` ou URLs), redator de logger estruturado compartilhado em `src/shared/logger.ts` removendo tokens/PII/segredos em `web` e `worker`, e ausência total de clientes HTTP externos de mensageria. |
| N5 | `POST /api/chat/replies` retorna `202 Accepted` sem alterar `appointments.status`; UI `/whatsapp` entra em estado `Processando` bloqueando cliques até que o polling de 5s (`useVisibilityPolling`) receba o novo status persistido pelo worker (ou exibe recuperação após falha DLQ / timeout de 30s). |
| N6 | `CsrfOriginGuard` (`Origin` estrito no bootstrap `POST /api/demo/session`; `Origin` + `X-CSRF-Token` nas demais mutações) e lookup obrigatório em `demo_sessions` (`revoked_at IS NULL AND expires_at > now()`) em todas as rotas autenticadas antes de qualquer escrita. |

---

## Risks & Concerns

| Concern | Location (file:line) | Impact | Mitigation |
| --- | --- | --- | --- |
| Host local sem `docker` instalado | Ambiente local | `docker compose up` não pode ser executado neste host para validação runtime. | Criar `Dockerfile` e `docker-compose.yml` válidos para Dokploy (incluindo `TRUSTED_PROXY_HOPS` em `web`); testar integração contra PostgreSQL/RabbitMQ via `.env` quando disponíveis e usar doubles isolados onde o daemon estiver ausente (`INFRA-02`). |
| Repositório Git ainda não inicializado | Raiz do projeto | Sem `.git`, não é possível criar commits por fatia nem rodar `check_commit.py`. | Usuário fará login na conta GitHub e `git init` antes da execução de S1. |
| Prisma não suporta `EXCLUDE USING gist` no DSL | `prisma/schema.prisma` | `prisma migrate` não gera automaticamente a constraint de exclusão. | Escrever a migração SQL raw com `CREATE EXTENSION IF NOT EXISTS btree_gist;` e `ALTER TABLE ... ADD CONSTRAINT ... EXCLUDE USING gist`, e validar via teste concorrente. |
| Polling em múltiplas abas vs rate limit (120/min por sessão) | `src/hooks/use-visibility-polling.ts` | Várias abas abertas simultaneamente podem saturar o orçamento de leituras. | Pausar polling quando `document.hidden === true`, respeitar `Retry-After` em `429` e documentar o ajuste de limite no README. |
| Reload após expiração de 15m do JWT | `src/hooks/use-demo-session.tsx` | Cookie `demo_refresh` tem `Path=/api/demo/refresh`, então não vai para `/api/demo/session`. | Chamar `POST /api/demo/refresh` com mutex single-flight antes de recorrer a `POST /api/demo/session`. |

---

## Tech Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Test runner | Vitest + React Testing Library + jsdom | Rápido em TypeScript/ESM, imprime nomes individuais com `--reporter=verbose` para o `check_proofs.py` e cobre unidade, integração e UI. |
| JWT library | `jose` | Compatível com Node e Edge runtime do Next.js; allowlist explícita de algoritmo (`HS256`), `issuer`, `audience` e `exp`. |
| RabbitMQ client | `amqplib` | Suporta `createConfirmChannel`, `prefetch`, `ack`/`nack` manual e headers de retry/DLX sem abstrações pesadas. |
| Validação de runtime | `zod` | Compartilha schemas entre Route Handlers, envelopes de evento da outbox e worker. |
| Ícones | `lucide-react` | Ícones SVG consistentes com `ui-ux-pro-max`, sem uso de emojis na interface. |
| Fuso horário | `date-fns-tz` | Conversão segura de `America/Sao_Paulo` para UTC e geração de slots livres em dias úteis. |
| Worker build | `tsc -p tsconfig.worker.json` | Compila `worker/` + código compartilhado de `src/domain/`, `src/messaging/` e `src/shared/` em `dist/worker/` para estágio Docker dedicado. |
