# STATE

## Decisions

### AD-001
- **Decision**: Aplicar autorização em camadas com policies de Clean Architecture nos Use Cases, filtro obrigatório por `demo_session_id` nos repositórios e chaves estrangeiras compostas `(demo_session_id, id)` no PostgreSQL; acesso cruzado entre sessões retorna HTTP 404.
- **Reason**: Defesa em profundidade contra IDOR e enumeration sem depender de middleware ou interface.
- **Trade-off**: Mais código de mapeamento e chaves compostas nas tabelas privadas em troca de isolamento garantido pelo banco e testável em unidade.
- **Scope**: `src/domain/policies/`, `src/application/use-cases/`, `src/server/repositories/`, `prisma/schema.prisma`
- **Date**: 2026-12-24
- **Status**: active

### AD-002
- **Decision**: Garantir exclusão de conflitos de horário no PostgreSQL com constraint `EXCLUDE USING gist (demo_session_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status <> 'CANCELADO')` via extensão `btree_gist`.
- **Reason**: Checagens em memória ou na UI não impedem race conditions sob requisições concorrentes.
- **Trade-off**: Exige SQL raw nas migrações do Prisma porque o DSL do Prisma não expressa constraints de exclusão nativamente.
- **Scope**: `prisma/migrations/`, `src/application/use-cases/appointments/`
- **Date**: 2026-12-24
- **Status**: active

### AD-003
- **Decision**: Desacoplar mensageria com tabela transacional `outbox_events` e processo `worker/` independente conectado ao RabbitMQ (`clinic.events` topic, publisher confirms, retry 5s/30s/2m, `.dlq` e deduplicação transacional em `processed_events` antes do `ack`), sem integração externa de WhatsApp.
- **Reason**: Evita perda de eventos entre commit no banco e publicação no broker, garantindo idempotência sob redelivery e reinício.
- **Trade-off**: Dois processos de runtime (`web` e `worker`) e eventual consistency de poucos segundos até o worker atualizar o banco.
- **Scope**: `src/messaging/`, `worker/`, `prisma/schema.prisma`
- **Date**: 2026-12-24
- **Status**: active

### AD-004
- **Decision**: Sincronizar telas exclusivamente por polling HTTP a cada 5 segundos pausado com `document.visibilityState === 'hidden'`, sem WebSockets/SSE ou confirmação otimista no simulador de WhatsApp.
- **Reason**: Mantém a infraestrutura simples e compatível com Dokploy e garante que a interface exiba apenas o estado persistido no PostgreSQL.
- **Trade-off**: Atualizações chegam com atraso de até 5 segundos em vez de tempo real instantâneo.
- **Scope**: `src/components/`, `src/app/`, `src/hooks/`
- **Date**: 2026-12-24
- **Status**: active

## Testing

> Confirmado pelo usuário em 2026-12-24 ("pronto, crie na pasta clinica_xz_typescript o projeto"). Projeto em `clinica_xz_typescript/` com `pnpm`.

| Code layer | Test type | Depth | Location | Command |
| --- | --- | --- | --- | --- |
| Domain & Policies & Use Cases | unit | 1:1 com critérios da spec; todas as transições; caminhos permitidos e negados (cross-session e estado inválido) | `tests/unit/**/*.test.ts` | `pnpm --dir clinica_xz_typescript exec vitest run --reporter=verbose tests/unit` |
| API Routes, DB & Messaging Integration | integration | cada rota + auth/CSRF/rate limit/concorrência/outbox/idempotência do worker | `tests/integration/**/*.test.ts` | `pnpm --dir clinica_xz_typescript exec vitest run --reporter=verbose tests/integration` |
| UI Components & Pages | component | fluxo de reserva, ações admin, CRM, simulação WhatsApp, pausa do polling por visibilidade e acessibilidade | `tests/ui/**/*.test.tsx` | `pnpm --dir clinica_xz_typescript exec vitest run --reporter=verbose tests/ui` |
| Schema, Docker & Config | build | typecheck, lint, build Next.js, build TypeScript do worker e validação Prisma | - | `pnpm --dir clinica_xz_typescript build && pnpm --dir clinica_xz_typescript typecheck && pnpm --dir clinica_xz_typescript lint` |

## Handoff
