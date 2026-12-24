# Clinica Agendamento MVP Context

**Gathered:** 2026-12-24
**Spec:** `.specs/features/clinica-agendamento-mvp/spec.md`
**Status:** Ready for spec approval

---

## Feature Boundary

MVP completo da demo de portfólio `clinica_agendamento` (clínica fictícia *Clínica Lumière Estética*): sessão demo isolada por navegador com JWT em cookie protegido e refresh token rotativo, agendamento pelo cliente, consultas do visitante, painel administrativo demonstrativo, CRM enxuto com status único, mensageria assíncrona via outbox transacional e RabbitMQ com worker independente, e simulador explícito de WhatsApp sincronizado por polling.

---

## Implementation Decisions

### Escopo e priorização da especificação

- Uma especificação única (`clinica-agendamento-mvp`) organizada em P1 (fundação, sessão/isolamento, navegação e jornada do cliente), P2 (painel admin e CRM enxuto) e P3 (outbox, RabbitMQ, worker independente, WhatsApp simulado e infraestrutura/testes), executada em fatias verticais curtas.

### Direção visual e referências de interface

- Nenhuma captura vinculante do Doop foi fornecida. Seguir `PLANO_INTERFACE.md` e `ui-ux-pro-max` (paleta serena de clínica de estética, tipografia legível, responsividade em 375px, 768px, 1024px e 1440px, WCAG AA e respeito a `prefers-reduced-motion`).

### Identidade, catálogo seed, disponibilidade e cancelamento

- Nome fictício da clínica: *Clínica Lumière Estética*.
- Catálogo global seed (idempotente, somente leitura):
  - Limpeza de Pele Profunda — 60 min — R\$ 180,00
  - Drenagem Linfática Facial — 60 min — R\$ 160,00
  - Toxina Botulínica — 30 min — R\$ 850,00
  - Peeling Químico Suave — 30 min — R\$ 220,00
- Janela de disponibilidade: próximos 30 dias corridos, segunda a sexta, 09:00–18:00 (`America/Sao_Paulo`), intervalos de 30 minutos, excluindo horários passados, slots cujo término ultrapassa 18:00 e agendamentos não cancelados da própria sessão.
- Cancelamento pelo visitante ocorre apenas pelo botão **Cancelar** em `/whatsapp`; `/minhas-consultas` exibe status e link para o chat; `/admin` concentra cancelar, remarcar, concluir e reenviar confirmação.

### Regras invioláveis (`Must never`)

- Confirmadas N1–N6: isolamento entre sessões (IDOR), exclusão de conflitos de horário na mesma sessão, integridade de status/versão contra duplicatas e eventos antigos, ausência de segredos em armazenamento/logs ou envio real, ausência de falsa confirmação no chat antes da persistência do worker, e proteção CSRF/origem + sessão ativa em toda mutação.

### Ambiente local e versionamento

- Repositório previsto: `agendamento_clinica_xz_typescript`.
- O usuário fará login com a própria conta Git/GitHub antes do `git init` / remote.
- Máquina local sem `docker`; manter `Dockerfile` e `docker-compose.yml` prontos para Dokploy. Validações locais usam PostgreSQL e RabbitMQ via `.env` quando disponíveis e testes isolados onde os serviços externos não estiverem rodando.

### Agent's Discretion

- Estrutura interna de componentes React, tokens visuais alinhados ao `ui-ux-pro-max` e escolha de bibliotecas leves compatíveis com Next.js App Router e TypeScript (detalhados na fase de Design).

### Declined / Undiscussed Gray Areas → Assumptions

- Nenhuma área foi recusada; todas as 5 decisões iniciais foram aceitas pelo usuário.

---

## Specific References

- `AGENTS.md`
- `clinica_contexto_geral_projeto/implementacao_backend/PLANO_IMPLEMENTACAO.md`
- `clinica_contexto_geral_projeto/implementacao_interface/PLANO_INTERFACE.md`
- `.agents/skills/controle-acesso-clean-architecture/SKILL.md`
- `.agents/skills/ui-ux-pro-max-skill-2.5.0/.claude/skills/ui-ux-pro-max/SKILL.md`

---

## Deferred Ideas

None - discussion stayed within feature scope.
