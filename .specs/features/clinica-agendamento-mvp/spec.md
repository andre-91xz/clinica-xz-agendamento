# Clinica Agendamento MVP Specification

**Approved**: 2026-12-24 - user: "pronto, crie na pasta clinica_xz_typescript o projeto"

## Problem Statement

A demo `clinica_agendamento` (*Clínica Lumière Estética*) precisa demonstrar em portfólio o ciclo completo de agendamento de estética: reserva pelo cliente, acompanhamento, painel administrativo, CRM enxuto e confirmação simulada via WhatsApp. Visitantes diferentes devem navegar em paralelo sem ver ou conflitar com os dados uns dos outros, e nenhuma mensagem real deve sair do servidor.

## Goals

- [ ] Entregar jornada ponta a ponta isolada por navegador (serviço → horário → criação → outbox → RabbitMQ → worker → chat simulado → confirmação/cancelamento → polling).
- [ ] Garantir proteção contra IDOR, CSRF, abuso básico, conflitos concorrentes de horário e eventos duplicados ou fora de ordem.
- [ ] Disponibilizar interface acessível em PT-BR (375px, 768px, 1024px e 1440px) com estados reais de carregamento, vazio, erro, conflito, processamento e sucesso.
- [ ] Empacotar `web`, `worker`, `postgres` e `rabbitmq` em `Dockerfile` e `docker-compose.yml` prontos para Dokploy sem expor serviços internos.

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
| --- | --- |
| WhatsApp Business real, SMS ou e-mail externo | Projeto é demo de portfólio; comunicação deve ser apenas simulada no PostgreSQL. |
| Pagamentos e faturamento | Fora do escopo do MVP definido nos planos. |
| Prontuário clínico ou dados reais de saúde | Uso estrito de dados fictícios por segurança e privacidade. |
| Múltiplos profissionais ou salas | MVP opera com recurso único de agenda por sessão demo. |
| Contas e papéis administrativos reais com senha | Admin e CRM são visões demonstrativas abertas da própria sessão. |
| CRUD completo de serviços | Catálogo é fixo, global, somente leitura e populado via seed. |
| Deploy automático ou push remoto sem autorização | Exige aprovação explícita do usuário fora desta spec. |

---

## Must never

| # | Must never | Criterion |
| --- | --- | --- |
| N1 | Sessão demo ler, listar ou alterar clientes, agendamentos ou mensagens de outra sessão (IDOR) | AUTH-03 |
| N2 | Dois agendamentos não cancelados da mesma sessão sobreporem o intervalo `[starts_at, ends_at)`, inclusive sob concorrência | BOOK-04 |
| N3 | Evento duplicado, fora de ordem ou resposta antiga reabrir agendamento `CANCELADO` ou `CONCLUIDO`, ou sobrescrever `version` mais recente | MSG-04 |
| N4 | JWT, refresh token, `JWT_SECRET` ou dados pessoais aparecerem em `localStorage`, URLs ou logs, ou haver envio de mensagem real externa | SEC-04 |
| N5 | Interface exibir agendamento como confirmado ou cancelado via chat antes de o worker persistir no PostgreSQL e a API retornar o novo status | CHAT-04 |
| N6 | Mutação (sessão, agendamento, admin ou chat) ser aceita sem proteção de origem/CSRF válida (origem estrita no bootstrap; origem + `X-CSRF-Token` nas demais mutações) ou com sessão revogada ou expirada | SEC-01 |

## External behavior

None - nenhuma API de terceiros é chamada; PostgreSQL e RabbitMQ são serviços internos do deploy e o fluxo de WhatsApp é inteiramente simulado no banco local.

## Assumptions & Open Questions

| Assumption / decision | Chosen default | Rationale | Confirmed? |
| --- | --- | --- | --- |
| Ambiente local sem Docker | Manter `Dockerfile` e `docker-compose.yml` para Dokploy; executar validações locais contra PostgreSQL e RabbitMQ via `.env` ou testes isolados quando os daemons não estiverem disponíveis. | O host atual não possui `docker` instalado, e o usuário aceitou a estratégia de verificação local. | y - Q5 |
| Repositório Git local | Usuário fará login na própria conta GitHub antes de `git init` e configuração de `remote` para `agendamento_clinica_xz_typescript`. | Evita usar a conta Git global existente no host. | y - Q5 |

**Open questions:** none - all resolved or logged above

## Answers

- Q1 Escopo da especificação (MVP único vs specs separadas): "aceito, o repo é agendamento_clinica_xz_typescript, vai ter que logar com o meu git, o git atual é da outra conta, me passe os comandos para eu fazer o logoin" - criteria AUTH-01, BOOK-01, ADM-01, CRM-01, MSG-01, CHAT-01
- Q2 Telas de referência no Doop vs plano de interface: "aceito, o repo é agendamento_clinica_xz_typescript, vai ter que logar com o meu git, o git atual é da outra conta, me passe os comandos para eu fazer o logoin" - criteria NAV-01, NAV-02, BOOK-05
- Q3 Identidade, catálogo seed, janela de 30 dias e cancelamento via chat: "aceito, o repo é agendamento_clinica_xz_typescript, vai ter que logar com o meu git, o git atual é da outra conta, me passe os comandos para eu fazer o logoin" - criteria BOOK-01, BOOK-02, MINE-01, CHAT-02
- Q4 Lista Must never (N1 a N6): "aceito, o repo é agendamento_clinica_xz_typescript, vai ter que logar com o meu git, o git atual é da outra conta, me passe os comandos para eu fazer o logoin" - criteria AUTH-03, BOOK-04, MSG-04, SEC-04, CHAT-04, SEC-01
- Q5 Ambiente local (Git local em agendamento_clinica_xz_typescript, Docker para Dokploy e testes locais): "aceito, o repo é agendamento_clinica_xz_typescript, vai ter que logar com o meu git, o git atual é da outra conta, me passe os comandos para eu fazer o logoin" - criteria INFRA-01, INFRA-02

## User Stories

### P1: Sessão Demo Isolada, Segurança Base e Navegação

**User Story**: As a visitante, I want uma sessão demo automática, isolada e segura com navegação clara para que eu teste a clínica sem expor ou misturar dados com outros navegadores.

**Why P1**: Sem sessão autenticada, isolamento por sessão, CSRF e rate limit, nenhuma rota privada é segura para o restante do MVP.

**Acceptance Criteria**:

1. **AUTH-01** WHEN `POST /api/demo/session` é chamado sem sessão ativa válida THEN the system SHALL criar `demo_sessions` com UUID aleatório, emitir cookie `HttpOnly` (`SameSite=Lax`, `Secure` em HTTPS) com JWT de 15 minutos e cookie opaco de refresh restrito a `/api/demo/refresh` válido por 7 dias (armazenando apenas o hash), e executar seed transacional idempotente com 1 visitante fictício, 2 clientes fictícios e consultas futuras sem mensagens automáticas, revertendo toda a transação se o seed falhar.
2. **AUTH-02** WHEN `POST /api/demo/refresh` recebe um refresh token válido THEN the system SHALL rotacionar o token atomicamente e emitir um novo JWT; IF o refresh token for reutilizado, revogado ou expirado THEN the system SHALL rejeitar com HTTP 401.
3. **AUTH-03** The system SHALL resolver `demo_session_id` exclusivamente a partir do JWT validado (assinatura, algoritmo permitido, `JWT_ISSUER`, `JWT_AUDIENCE` e expiração) e do registro ativo em `demo_sessions`, aplicar policies isoladas em Clean Architecture dentro dos casos de uso junto com filtros `demo_session_id` nos repositórios e FKs compostas `(demo_session_id, id)`, e retornar HTTP 404 para recursos inexistentes ou de outra sessão.
4. **AUTH-04** WHEN `POST /api/demo/reset` é chamado THEN the system SHALL revogar a sessão e o refresh token anteriores, invalidando imediatamente requisições privadas futuras com o JWT antigo (HTTP 401), e criar uma nova sessão isolada com cookies atualizados.
5. **AUTH-05** WHEN a rotina periódica de limpeza de expiração é executada no `worker` (a cada 60 minutos, em lotes limitados, ou via script CLI dedicado) THEN the system SHALL remover registros `demo_sessions` expirados (após 7 dias) junto com seus dados privados associados (`clients`, `appointments`, `chat_messages`, `outbox_events`, `processed_events`) e entradas vencidas de `rate_limit_counters`.
6. **SEC-01** IF o bootstrap `POST /api/demo/session` receber requisição sem `Origin` estrito igual a `APP_URL` THEN the system SHALL rejeitar com HTTP 403 (ao aceitar, emite o cookie CSRF); IF qualquer outra rota mutável (`POST /api/demo/reset`, `POST /api/demo/refresh`, `POST`/`PATCH /api/appointments*`, `POST /api/chat/replies`) receber requisição sem origem permitida ou sem `X-CSRF-Token` válido THEN the system SHALL rejeitar com HTTP 403; IF a sessão estiver revogada ou expirada em rota autenticada THEN the system SHALL rejeitar com HTTP 401.
7. **SEC-02** IF qualquer payload JSON exceder 16 KB THEN the system SHALL rejeitar com HTTP 413; IF a validação Zod falhar ou contiver datas fora do intervalo permitido THEN the system SHALL rejeitar com HTTP 400 e mensagem clara em PT-BR.
8. **SEC-03** WHEN uma requisição atinge os limites de `rate_limit_counters` no PostgreSQL (5/15 min por IP para criar/resetar sessão; 20/15 min por IP e 10/15 min por sessão para refresh; 20/10 min por sessão para mutações de agenda; 10/10 min por sessão para chat/confirmação; 120/1 min por sessão para leituras/polling) usando apenas IP de proxy confiável THEN the system SHALL retornar HTTP 429 com `Retry-After` sem criar eventos; IF o controle de rate limit ou banco falhar em escrita ou criação de sessão THEN the system SHALL falhar fechado com HTTP 503.
9. **SEC-04** The system SHALL manter JWT, refresh tokens, `JWT_SECRET`, senhas de banco/broker e dados pessoais fora de `localStorage`, URLs e logs, e SHALL nunca acionar APIs externas de WhatsApp, SMS ou e-mail.
10. **NAV-01** The system SHALL exibir navegação fixa acessível com **Agendar**, **Minhas consultas**, **Admin**, **CRM** e **WhatsApp simulado**, menu compacto no mobile, destaque de rota ativa, foco visível por teclado, contraste WCAG AA (>=4,5:1) e respeito a `prefers-reduced-motion`, operando sem scroll horizontal em 375px, 768px, 1024px e 1440px.
11. **NAV-02** The system SHALL exibir em todas as telas o aviso `"Esta é uma demonstração. Seu perfil e suas consultas dependem dos dados deste navegador e expiram após 7 dias. Não informe dados reais."`, o nome fictício do visitante da sessão e o botão **Reiniciar demonstração** com diálogo de confirmação explicando a perda de acesso aos dados atuais.

**Independent Test**: Abrir duas sessões HTTP isoladas, validar emissão/rotação/revogação de JWT e refresh, confirmar 403 sem CSRF, 404 em acesso cruzado, 429 no limite e 413 acima de 16 KB.

---

### P1: Catálogo, Disponibilidade e Agendamento do Cliente

**User Story**: As a visitante, I want escolher serviço, data e horário disponíveis e acompanhar minhas consultas para que eu complete o agendamento com clareza mesmo em caso de conflito.

**Why P1**: Entrega o fluxo principal de valor do usuário final e garante a invariante de exclusão de conflitos no banco.

**Acceptance Criteria**:

1. **BOOK-01** WHEN `GET /api/services` é chamado THEN the system SHALL retornar os 4 serviços fictícios globais populados via seed idempotente da *Clínica Lumière Estética*: Limpeza de Pele Profunda (60 min, 18000 centavos), Drenagem Linfática Facial (60 min, 16000 centavos), Toxina Botulínica (30 min, 85000 centavos) e Peeling Químico Suave (30 min, 22000 centavos).
2. **BOOK-02** WHEN `GET /api/availability?serviceId=...&date=...` é chamado THEN the system SHALL calcular slots de 30 minutos de segunda a sexta entre 09:00 e 18:00 em `America/Sao_Paulo` nos próximos 30 dias corridos, excluindo horários passados, slots com término após 18:00 e agendamentos não cancelados da própria sessão, mantendo o mesmo horário livre em sessões distintas.
3. **BOOK-03** WHEN `POST /api/appointments` recebe serviço e horário válidos THEN the system SHALL gravar em uma única transação o agendamento com `status = AGENDADO`, `version = 1` e timestamps UTC (`timestamptz`) junto com o evento `appointment.created` em `outbox_events`, revertendo tudo se qualquer etapa falhar.
4. **BOOK-04** IF duas requisições concorrentes tentarem reservar intervalos `[starts_at, ends_at)` sobrepostos para a mesma sessão com status diferente de `CANCELADO` THEN the system SHALL bloquear a sobreposição pela constraint de exclusão `btree_gist` no PostgreSQL e retornar HTTP 409 com mensagem clara pedindo outro horário.
5. **BOOK-05** WHEN o visitante percorre `/` (serviço → data → horário → revisão → confirmação) THEN the system SHALL exibir carregando, dia sem horários, conflito 409 (atualizando disponibilidade e preservando escolhas válidas), desabilitar envio enquanto pendente contra clique duplo e exibir resumo com status real e atalhos para `/minhas-consultas` e `/whatsapp` somente após retorno 201 da API.
6. **MINE-01** WHEN o visitante acessa `/minhas-consultas` (via `GET /api/appointments?scope=mine`) THEN the system SHALL listar apenas agendamentos do visitante com serviço, data/hora em `America/Sao_Paulo`, indicador de status com texto e ícone SVG e link para a conversa em `/whatsapp`, com estados de carregamento, vazio (atalho para `/`), erro com nova tentativa e polling a cada 5 segundos pausado com a aba oculta.

**Independent Test**: Reservar o mesmo horário em duas requisições simultâneas na mesma sessão (esperado: um 201 e um 409) e na segunda sessão (esperado: 201), conferindo outbox e tela `/minhas-consultas`.

---

### P2: Painel Administrativo e CRM Enxuto

**User Story**: As a avaliador da demo, I want gerenciar agendamentos no painel admin e consultar fichas de clientes no CRM para que eu valide transições de estado, remarcação e fonte única de verdade.

**Why P2**: Completa a visão de operação da clínica mantendo consistência entre agenda e CRM na mesma sessão demo.

**Acceptance Criteria**:

1. **ADM-01** WHEN `/admin` é aberto (via `GET /api/appointments?scope=admin`) THEN the system SHALL listar todos os agendamentos da sessão filtráveis por data e status, exibindo cliente fictício, serviço, data/hora e status, com estados de carregamento, vazio, erro e polling a cada 5 segundos pausado com a aba oculta.
2. **ADM-02** WHEN `PATCH /api/appointments/:id` solicita mudança de status THEN the system SHALL aplicar atualização condicional transacional exigindo `version` vigente e permitir `CONCLUIDO` apenas a partir de `CONFIRMADO` e `CANCELADO` apenas a partir de `AGENDADO`, `AGUARDANDO_CONFIRMACAO` ou `CONFIRMADO`; IF a transição ou versão for inválida THEN the system SHALL retornar HTTP 409.
3. **ADM-03** WHEN `PATCH /api/appointments/:id` remarca um agendamento ativo THEN the system SHALL preservar cliente e serviço, validar `expectedVersion`, disponibilidade e constraint de exclusão, incrementar `version`, voltar `status` para `AGENDADO` e, apenas se o cliente for o visitante (`is_visitor = true`), gravar `appointment.confirmation.requested` em `outbox_events` na mesma transação; IF houver conflito de horário ou versão THEN the system SHALL retornar HTTP 409.
4. **ADM-04** WHEN `POST /api/appointments/:id/confirmation` é chamado para um agendamento ativo do visitante (`is_visitor = true`) com `expectedVersion` vigente THEN the system SHALL incrementar `version`, voltar `status` para `AGENDADO` e gravar `appointment.confirmation.requested` em `outbox_events` na mesma transação para que respostas de versões anteriores fiquem obsoletas; IF o agendamento não for do visitante, não estiver ativo ou tiver versão divergente THEN the system SHALL rejeitar com HTTP 409 (ou 404 para outra sessão).
5. **ADM-05** WHILE o usuário opera `/admin`, the system SHALL habilitar apenas ações permitidas pelo status e tipo de cliente atual (indicando clientes fictícios sem chat simulado), exigir diálogo de confirmação antes de cancelar, oferecer datas e horários disponíveis ao remarcar e exibir erros `409`, `429` e `503` sem ocultar a causa.
6. **CRM-01** WHEN `/crm` é aberto (via `GET /api/clients`) THEN the system SHALL listar apenas clientes fictícios da sessão com estados de carregamento, vazio e erro.
7. **CRM-02** WHEN `/crm/[id]` é aberto (via `GET /api/clients/:id`) THEN the system SHALL exibir nome fictício, telefone mascarado e histórico cronológico refletindo exatamente `appointments.status` sem status paralelo; IF o cliente não existir ou pertencer a outra sessão THEN the system SHALL retornar HTTP 404 e exibir estado de não encontrado.

**Independent Test**: Remarcar um agendamento ativo, concluir um confirmado, tentar concluir um `AGENDADO` (esperado: 409), tentar acessar cliente de outra sessão (esperado: 404) e confirmar status idêntico entre `/admin` e `/crm/[id]`.

---

### P3: Mensageria Outbox/RabbitMQ, Worker Independente, WhatsApp Simulado e Infraestrutura

**User Story**: As a avaliador técnico, I want acompanhar o ciclo assíncrono completo (outbox → RabbitMQ → worker → chat simulado) com garantias de entrega e containerização para que eu valide robustez e prontidão para Dokploy.

**Why P3**: Fecha o ciclo assíncrono desacoplado e documenta o empacotamento para deploy reproduzível.

**Acceptance Criteria**:

1. **MSG-01** WHEN o worker encontra registros pendentes em `outbox_events` THEN the system SHALL reivindicá-los com trava `locked_until` no PostgreSQL, publicar mensagens persistentes na exchange durável topic `clinic.events` com `publisher confirms` e preencher `published_at` apenas após confirmação do broker.
2. **MSG-02** WHEN o worker inicializa a topologia RabbitMQ THEN the system SHALL declarar filas duráveis `confirmation.requests` (`appointment.created`, `appointment.confirmation.requested`) e `confirmation.replies` (`whatsapp.reply.received`), filas de retry com TTL crescente (3 tentativas: 5s, 30s, 2m) e filas finais `.dlq`, enviando eventos inválidos diretamente à `.dlq` sem registrar dados pessoais nos logs.
3. **MSG-03** WHEN o consumidor de `confirmation.requests` recebe evento válido THEN the system SHALL inserir `processed_events (consumer, event_id)`, gravar a mensagem simulada da clínica em `chat_messages` (com serviço, data e horário) e atualizar o agendamento para `AGUARDANDO_CONFIRMACAO` na mesma transação, enviando `ack` ao RabbitMQ somente após o commit.
4. **MSG-04** IF um consumidor receber `event_id` já registrado em `processed_events`, evento fora de ordem, status incompatível ou `appointmentVersion` antiga THEN the system SHALL descartar sem efeitos colaterais, sem reabrir agendamentos `CANCELADO` ou `CONCLUIDO` e sem sobrescrever versões mais recentes.
5. **MSG-05** WHEN o consumidor de `confirmation.replies` recebe `CONFIRMAR` ou `CANCELAR` válido THEN the system SHALL registrar `processed_events`, atualizar o status para `CONFIRMADO` ou `CANCELADO` e inserir a mensagem final (`"Agendamento confirmado. Até breve!"` ou `"Agendamento cancelado."`) na mesma transação, enviando `ack` somente após o commit.
6. **MSG-06** IF o RabbitMQ ficar temporariamente indisponível ou o worker reiniciar THEN the system SHALL reconectar com backoff progressivo, retomar eventos pendentes da outbox sem perda e registrar em logs estruturados (sem dados pessoais) a contagem de pendentes e encaminhamentos à DLQ.
7. **CHAT-01** WHEN `GET /api/chat?appointmentId=...` é chamado THEN the system SHALL retornar mensagens simuladas em ordem cronológica apenas para agendamentos do visitante da sessão; IF o agendamento for de outro cliente ou sessão THEN the system SHALL retornar HTTP 404.
8. **CHAT-02** WHEN `POST /api/chat/replies` recebe `CONFIRMAR` ou `CANCELAR` para agendamento do visitante em `AGUARDANDO_CONFIRMACAO` com `version` vigente e chave de idempotência THEN the system SHALL gravar a resposta do cliente e o evento `whatsapp.reply.received` em `outbox_events` na mesma transação; IF houver resposta duplicada ou concorrente para a mesma versão ou status/versão incompatível THEN the system SHALL rejeitar com HTTP 409.
9. **CHAT-03** WHEN o visitante abre `/whatsapp` THEN the system SHALL identificar explicitamente a tela como **simulação** (sem marcas oficiais do WhatsApp), listar conversas do visitante em ordem cronológica e exibir os botões **Confirmar** e **Cancelar** apenas em pedidos de confirmação ativos.
10. **CHAT-04** WHILE uma resposta enviada em `/whatsapp` aguarda processamento do worker, the system SHALL exibir **Processando**, bloquear cliques duplicados e só mostrar o resultado confirmado ou cancelado quando o polling de 5 segundos (pausado com aba oculta) receber o novo status persistido pela API, preservando posição de leitura e anunciando novidades via `aria-live`.
11. **CHAT-05** IF ocorrer erro de processamento assíncrono (sinalizado via DLQ/falha registrada para a versão ou timeout de 30s aguardando confirmação) ou retorno HTTP `409`, `429` ou `503` em `/whatsapp` THEN the system SHALL exibir mensagem clara de recuperação (orientando nova solicitação de confirmação em `/admin` quando necessário), respeitar `Retry-After` em `429` e desabilitar ações antigas quando o status ou versão mudar no servidor.
12. **INFRA-01** The system SHALL fornecer `Dockerfile` multi-stage (`web` e `worker`), `docker-compose.yml` (`web`, `worker`, `postgres:16`, `rabbitmq:3.13-management` com healthchecks, volumes persistentes e sem portas públicas para banco, broker ou painel de gestão), `.env.example` sem segredos reais e `README.md` com instruções e limitações da demo.
13. **INFRA-02** The system SHALL possuir testes automatizados locais cobrindo regras de domínio, isolamento, CSRF, concorrência, idempotência, transições e fluxos de UI usando PostgreSQL/RabbitMQ via `.env` quando disponíveis e doubles isolados onde os daemons externos não estiverem em execução.

**Independent Test**: Subir `web` + `worker` (ou testes de integração com Postgres/RabbitMQ), criar agendamento, verificar mensagem no chat simulado, enviar evento duplicado e resposta antiga (sem efeito), responder `CONFIRMAR` e confirmar propagação do status em `/whatsapp`, `/minhas-consultas`, `/admin` e `/crm/[id]`.

---

## Sources

- `AGENTS.md` - regras de produto, segurança, acessibilidade, skills e orquestração.
- `clinica_contexto_geral_projeto/implementacao_backend/PLANO_IMPLEMENTACAO.md` - arquitetura, modelagem, mensageria, endpoints, limites e deploy Dokploy.
- `clinica_contexto_geral_projeto/implementacao_interface/PLANO_INTERFACE.md` - direção visual, navegação, aviso da demo e critérios de aceitação por tela.
- `.agents/skills/controle-acesso-clean-architecture/SKILL.md` - policies isoladas em casos de uso e defesa em profundidade por sessão.
- `.agents/skills/ui-ux-pro-max-skill-2.5.0/.claude/skills/ui-ux-pro-max/SKILL.md` - diretrizes de acessibilidade, contraste, tipografia e responsividade.
