# Plano de implementação — Agenda de clínica de estética

**Objetivo:** construir uma demo web navegável que apresente o ciclo de agendamento, gestão, CRM e confirmação simulada por WhatsApp. O projeto é uma demonstração para portfólio, não um sistema clínico pronto para produção. Não registrar dados reais de saúde.

**Decisões do MVP:** Next.js App Router + TypeScript; PostgreSQL; RabbitMQ; worker Node.js/TypeScript separado; Prisma como ORM; Docker Compose e Dokploy. Atualização das telas por polling a cada 5 segundos, suspenso com a aba oculta. Um único recurso de agenda por sessão, sem seleção de profissional. Fuso padrão `America/Sao_Paulo`.

## 1. Visão geral da arquitetura

```mermaid
flowchart LR
 B[Navegador: cliente / admin / CRM / chat] -->|HTTPS + cookie da demo| W[Next.js: páginas e API]
 W -->|leitura e transações| P[(PostgreSQL)]
 O[Worker: publicador outbox] -->|lê eventos pendentes| P
 O -->|publisher confirms| R[RabbitMQ]
 R -->|eventos e respostas| C[Worker: consumidor]
 C -->|transação: mensagens e status| P
 B -->|polling a cada 5 s| W
```

A aplicação web atende a interface e valida as requisições. Na mesma transação que salva uma mudança relevante, grava um evento na tabela **outbox**. O worker publica os eventos pendentes e consome as filas. O simulador lê mensagens persistidas no PostgreSQL; não existe conexão com WhatsApp real. As telas consultam os dados atualizados via polling. Web e worker são processos separados, mesmo que compartilhem código de domínio.

**Isolamento e autenticação:** ao iniciar a demo, o servidor cria uma sessão com UUID aleatório e emite um JWT assinado de curta duração (ex.: 15 minutos) em cookie `HttpOnly`, `SameSite=Lax`, `Secure` em HTTPS. Um token de renovação opaco, aleatório e de alta entropia, também em cookie protegido, permite renovar o JWT por até 7 dias; somente seu hash fica no banco. O servidor valida assinatura, algoritmo permitido, emissor, audiência e expiração do JWT e consulta a sessão ativa no banco em toda requisição privada. O `demo_session_id` vem exclusivamente da sessão validada, nunca de parâmetros fornecidos pelo navegador. Todas as consultas e alterações de dados privados incluem a sessão resolvida. Mudanças exigem validação de origem e proteção CSRF (token ou cabeçalho anti-CSRF validado no servidor); `SameSite` é defesa complementar. Não gravar token no `localStorage`. Limpar cookies ou usar outro navegador cria outra demo; uma aba no mesmo navegador compartilha a sessão. Avisar que a sessão expira e que os dados podem ser removidos do servidor após o prazo. Essa separação é apropriada para demonstração, não substitui autenticação e autorização de produção.

**Escopo excluído:** WhatsApp Business real, mensagens externas, pagamentos, prontuários, login complexo, múltiplos profissionais/salas e CRUD completo de serviços.

## 2. Modelagem de dados

Usar UUIDs, `created_at`/`updated_at`, datas como `timestamptz` em UTC e apresentar no fuso da clínica. Todas as relações privadas carregam `demo_session_id`; usar chaves compostas `(demo_session_id, id)` e FKs compostas onde aplicável, evitando referências cruzadas entre sessões.

| Tabela | Campos principais | Finalidade |
|---|---|---|
| `demo_sessions` | `id`, `refresh_token_hash` único, `expires_at`, `revoked_at`, `created_at` | Identidade, renovação e revogação da demo. |
| `rate_limit_counters` | `key_hash`, `window_start`, `count`, `expires_at` | Contadores atômicos compartilhados para limites da aplicação; limpeza periódica. |
| `services` | `id`, `name`, `duration_minutes`, `price_cents`, `active` | Catálogo global somente leitura; serviços fictícios. |
| `clients` | `id`, `demo_session_id`, `name`, `phone_masked`, `is_visitor` | Cliente da sessão e clientes fictícios do CRM. Um visitante por sessão. |
| `appointments` | `id`, `demo_session_id`, `client_id`, `service_id`, `starts_at`, `ends_at`, `status`, `version` | Consulta, duração efetiva e controle de alterações concorrentes. |
| `chat_messages` | `id`, `demo_session_id`, `appointment_id`, `direction`, `body`, `kind`, `created_at` | Histórico do simulador; `kind` distingue pedido e resultado. |
| `outbox_events` | `id`, `demo_session_id`, `type`, `payload`, `created_at`, `published_at`, `locked_until` | Publicação assíncrona recuperável. |
| `processed_events` | `consumer`, `event_id`, `processed_at` | Deduplicação por consumidor; chave única `(consumer,event_id)`. |

Criar índices em `(demo_session_id, starts_at)`, `(demo_session_id, client_id)` e `(demo_session_id, appointment_id, created_at)`; índice parcial para outbox pendente. `client_id` e `appointment_id` sempre validados por sessão. `services` é a única tabela de domínio compartilhada e não contém dados privados.

**Seed:** uma migração/seed idempotente insere serviços fixos (ex.: limpeza de pele 60 min, drenagem 60 min e botox 30 min, com preços ilustrativos). Na criação da sessão, gerar transacionalmente um visitante com nome e telefone claramente fictícios, dois clientes fictícios e consultas demonstrativas em datas futuras, próprias daquela sessão. Usar chave única para evitar seed duplicado. Se o seed falhar, reverter a criação e permitir nova tentativa. Não enviar mensagens automáticas para as consultas seed.

**Disponibilidade:** gerar horários em intervalos de 30 minutos, de segunda a sexta, 09h–18h, excluindo passado e ocupações ativas da mesma sessão. A duração do serviço determina o fim; não oferecer horários que terminem após o expediente. Seed e novas consultas usam as mesmas regras. Cancelados não ocupam horário; concluídos mantêm seu período histórico. Em transação, conferir serviço/data e inserir; garantir concorrência no banco com constraint de exclusão PostgreSQL (`btree_gist`, intervalo `[starts_at, ends_at)` e igualdade de `demo_session_id`) para status não cancelados. Uma colisão retorna HTTP 409 e solicita escolher outro horário. Cada sessão tem sua própria agenda fictícia, permitindo que visitantes diferentes reservem o mesmo horário sem conflito.

**Status e transições:** `AGENDADO` → `AGUARDANDO_CONFIRMACAO` → `CONFIRMADO` → `CONCLUIDO`; `CANCELADO` permitido a partir dos três primeiros. Admin pode concluir apenas confirmado, cancelar ativos e remarcar ativos. Remarcar preserva cliente e serviço, verifica disponibilidade, incrementa `version`, volta a `AGENDADO` e enfileira nova confirmação. Uma resposta antiga nunca altera a nova versão. Impedir transições inválidas com atualização condicional transacional. O CRM apresenta a mesma situação do agendamento; não há pipeline independente que possa divergir.

## 3. Arquitetura de mensageria

Exchange durável `clinic.events` do tipo `topic`; mensagens persistentes. Filas duráveis com consumidores e confirmação manual:

| Fila | Routing keys | Trabalho |
|---|---|---|
| `confirmation.requests` | `appointment.created`, `appointment.confirmation.requested` | Criar mensagem no chat e mudar status para aguardando. |
| `confirmation.replies` | `whatsapp.reply.received` | Validar resposta, alterar status e registrar mensagem final. |

Declarar também filas de retry com TTL e dead-letter de volta à exchange, uma por fila, e filas finais `.dlq`. Após até 3 tentativas com espera crescente (ex.: 5 s, 30 s, 2 min), enviar à DLQ e registrar erro sem dados pessoais. Erros permanentes (evento inválido) vão diretamente à DLQ. Falhas temporárias não recebem `ack` até que haja publicação confirmada na fila de retry; controlar tentativas explicitamente nos metadados. Reconectar ao RabbitMQ com espera progressiva. Monitorar quantidade na DLQ e eventos pendentes da outbox.

O publicador reivindica registros pendentes com trava no banco, publica com `publisher confirms` e então marca como publicados. Queda após confirmação e antes da marcação pode duplicar publicação: consumidores são idempotentes. Em cada consumo, gravar `processed_events`, mudanças de status e mensagens na **mesma transação**; `ack` só após commit. Se o processo cair depois do commit, a redelivery é descartada pela chave única de deduplicação. Eventos fora de ordem, status incompatíveis e versões antigas são ignorados com registro de resultado, sem reabrir consultas canceladas ou concluídas.

**Envelope de exemplo:** IDs ilustrativos; data/hora em UTC. A sessão é referência interna do worker, não uma credencial de acesso.

```json
{
  "eventId": "51ad35be-d81d-4f43-8c29-a9bd32899af1",
  "eventType": "appointment.created",
  "occurredAt": "2026-06-15T12:00:00Z",
  "demoSessionId": "48d74827-52bc-4dfb-b978-7f878d33d6cc",
  "appointmentId": "e4a60f50-5af1-4d69-b7a0-4b9636a62d0c",
  "appointmentVersion": 1
}
```

```json
{
  "eventId": "2164bbf9-ff54-4714-b13d-c1b65f5d7f88",
  "eventType": "whatsapp.reply.received",
  "occurredAt": "2026-06-15T12:02:00Z",
  "demoSessionId": "48d74827-52bc-4dfb-b978-7f878d33d6cc",
  "appointmentId": "e4a60f50-5af1-4d69-b7a0-4b9636a62d0c",
  "appointmentVersion": 1,
  "reply": "CONFIRMAR"
}
```

**Ciclo:** (1) criação grava consulta `AGENDADO` e evento outbox; (2) publicador envia evento; (3) consumidor valida versão/status e, em uma transação, salva mensagem simulada e altera para `AGUARDANDO_CONFIRMACAO`; (4) visitante clica em confirmar/cancelar, API valida sessão, versão e status, grava resposta e evento outbox atomicamente; (5) consumidor atualiza para `CONFIRMADO`/`CANCELADO` e registra resposta final; (6) polling atualiza cliente, admin e CRM. A interface deve indicar “processando” após clique e bloquear respostas repetidas enquanto houver uma resposta pendente. Usar chave de idempotência por interação e rejeitar respostas concorrentes para a mesma versão. Admin pode solicitar confirmação novamente apenas para consulta ativa, com nova versão e nova mensagem; respostas anteriores ficam obsoletas.

**Exemplo no chat:**

> Clínica: Olá, Marina! Sua limpeza de pele está marcada para 18/06 às 14h. Confirma sua presença? **[Confirmar] [Cancelar]**
>
> Cliente: Confirmar
>
> Clínica: Agendamento confirmado. Até breve!

Se cancelar, substituir a última mensagem por “Agendamento cancelado.” Exibir erro e opção de tentar novamente se o processamento não se concluir; não prometer confirmação antes do retorno do servidor.

## 4. Telas, fluxos e endpoints

Barra de navegação fixa: **Agendar**, **Minhas consultas**, **Admin**, **CRM** e **WhatsApp simulado**. Em todas as telas, aviso: “Esta é uma demonstração. Seu perfil e suas consultas dependem dos dados deste navegador e expiram após 7 dias. Não informe dados reais.” Mostrar nome fictício e botão de reiniciar demonstração com confirmação; reiniciar invalida o cookie e cria nova sessão. Exclusão de dados antigos ocorre por tarefa de limpeza no servidor.

| Tela | Fluxo e estados |
|---|---|
| `/` | Serviço → data → horário → revisão → confirmação. Mostrar carregando, agenda vazia, colisão 409 e sucesso. |
| `/minhas-consultas` | Lista apenas do visitante; serviço, data, status e acesso ao chat; vazia/carregando/erro. |
| `/admin` | Lista filtrável por data/status; remarcar, cancelar, concluir e solicitar confirmação conforme transições; exibir processamento e conflitos. |
| `/crm` e `/crm/[id]` | Lista de clientes da sessão, ficha fictícia e histórico com status; vazio/erro. |
| `/whatsapp` | Conversas do visitante por agendamento, mensagens e ações; aguardando processamento, erro e resultados. |

Usar Route Handlers JSON em `/api` (Server Actions opcionais somente como camada equivalente, sem duplicar regras). Toda rota resolve a sessão por cookie no servidor; validar entrada com Zod e executar regras em serviços de domínio.

| Método e rota | Finalidade |
|---|---|
| `POST /api/demo/session` | Inicializar/recuperar sessão e seed; cookie definido pelo servidor. |
| `POST /api/demo/reset` | Revogar sessão e token de renovação anteriores e criar outra. |
| `POST /api/demo/refresh` | Validar e rotacionar o token de renovação, emitindo novo JWT e invalidando o anterior. |
| `GET /api/services` | Listar catálogo. |
| `GET /api/availability?serviceId=...&date=...` | Calcular horários da sessão. |
| `POST /api/appointments` | Criar consulta e evento outbox na mesma transação. |
| `GET /api/appointments?scope=mine` | Consultas do visitante; `scope=admin` lista todas da sessão. |
| `PATCH /api/appointments/:id` | Remarcar, cancelar ou concluir conforme regra e versão informada. |
| `POST /api/appointments/:id/confirmation` | Solicitar confirmação para versão vigente; criar evento. |
| `GET /api/clients` e `GET /api/clients/:id` | Listar clientes e histórico isolados. |
| `GET /api/chat?appointmentId=...` | Mensagens da consulta do visitante. |
| `POST /api/chat/replies` | Registrar resposta e evento; aceitar apenas consulta do visitante. |

Retornar `400` para dados inválidos, `404` para recurso inexistente ou de outra sessão, `409` para versão/status/horário conflitante e `503` em indisponibilidade temporária. Admin e CRM são visões abertas da **própria demo**, não contas administrativas reais.

### Autenticação e proteção contra abuso

A autenticação é automática e anônima: não há senha nem conta real. JWT identifica a sessão demo; não confiar em IDs ou papéis enviados pelo cliente. O cookie de renovação tem caminho restrito ao endpoint de renovação; ao expirar ou ser revogado, exigir nova sessão. Rotacionar o token de renovação atomicamente e rejeitar reutilização. O segredo de assinatura deve ser longo, aleatório, mantido no servidor e nunca exposto ao frontend; definir `JWT_SECRET`, `JWT_ISSUER` e `JWT_AUDIENCE` nas variáveis de ambiente. Não registrar tokens em logs. Sessões revogadas deixam de funcionar imediatamente porque o servidor consulta seu estado mesmo com JWT válido. A renovação, a criação de sessão e o reset também exigem proteção CSRF/origem.

Aplicar limites em camadas: no proxy de borda, limitar conexões e requisições por IP antes de chegar ao Next.js; na aplicação, aplicar limites por sessão e IP usando contadores atômicos no PostgreSQL, compartilhados entre réplicas, sem confiar em cabeçalhos de IP arbitrários. Configurar IP real somente por proxy confiável. Parâmetros iniciais ajustáveis:

| Operação | Limite inicial |
|---|---|
| Criação e reinício de sessão | 5 por IP a cada 15 minutos |
| Renovação de sessão | 20 por IP a cada 15 minutos e 10 por sessão a cada 15 minutos |
| Criar/remarcar/cancelar agendamento | 20 por sessão a cada 10 minutos |
| Resposta no chat e pedido de confirmação | 10 por sessão a cada 10 minutos |
| Leituras e polling | 120 por sessão por minuto; ajuste conforme número de abas |

Ao exceder, retornar `429` com `Retry-After` e mensagem amigável, sem criar eventos. Limitar tamanho de corpo (ex.: 16 KB em rotas JSON), validar payloads, restringir intervalos de datas e paginação, estabelecer timeout, limitar conexões ao banco e concorrência do worker e controlar retenção das filas. Expirar contadores antigos periodicamente. Para não sobrecarregar o próprio banco em ataque volumétrico, aplicar limites de borda antes do PostgreSQL; se a proteção de borda ou de contadores falhar, operações de escrita e criação de sessão devem falhar fechadas com `503`. Ajustar limites após testes para evitar bloquear indevidamente usuários atrás do mesmo IP. Não existe garantia de impedir todo ataque de negação de serviço: ataques volumétricos podem exigir proteção externa na infraestrutura.

## 5. Configuração e deploy no Dokploy

Estrutura sugerida:

```text
src/
  app/                 # páginas e Route Handlers
  components/          # formulários, agenda, CRM e chat
  domain/              # regras de domínio e transições
  server/              # sessão, repositórios e serviços
  messaging/           # contratos, outbox e RabbitMQ
worker/                # processo publicador e consumidores
prisma/                # schema, migrations e seed global
Dockerfile             # estágios web e worker
docker-compose.yml     # web, worker, postgres e rabbitmq
.env.example
README.md
```

Um Compose único pode usar o mesmo contexto de build com alvos diferentes:

```yaml
services:
  web:
    build: { context: ., target: web }
    environment:
      DATABASE_URL: ${DATABASE_URL}
      APP_URL: ${APP_URL}
      SESSION_TTL_DAYS: ${SESSION_TTL_DAYS}
      JWT_SECRET: ${JWT_SECRET}
      JWT_ISSUER: ${JWT_ISSUER}
      JWT_AUDIENCE: ${JWT_AUDIENCE}
      TZ: America/Sao_Paulo
    restart: unless-stopped
    depends_on:
      postgres: { condition: service_healthy }
    expose: ["3000"]
  worker:
    build: { context: ., target: worker }
    environment:
      DATABASE_URL: ${DATABASE_URL}
      RABBITMQ_URL: ${RABBITMQ_URL}
      TZ: America/Sao_Paulo
    restart: unless-stopped
    depends_on:
      postgres: { condition: service_healthy }
      rabbitmq: { condition: service_healthy }
  postgres:
    image: postgres:16
    environment:
      POSTGRES_DB: ${POSTGRES_DB}
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes: ["postgres_data:/var/lib/postgresql/data"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 10
    restart: unless-stopped
  rabbitmq:
    image: rabbitmq:3.13-management
    environment:
      RABBITMQ_DEFAULT_USER: ${RABBITMQ_USER}
      RABBITMQ_DEFAULT_PASS: ${RABBITMQ_PASSWORD}
    volumes: ["rabbitmq_data:/var/lib/rabbitmq"]
    healthcheck:
      test: ["CMD", "rabbitmq-diagnostics", "-q", "ping"]
      interval: 10s
      timeout: 10s
      retries: 10
    restart: unless-stopped
volumes:
  postgres_data:
  rabbitmq_data:
```

O exemplo pressupõe Dockerfile com estágios `web` e `worker`, comandos de inicialização próprios e compilação do worker. `DATABASE_URL` aponta para `postgres:5432`; `RABBITMQ_URL`, para `rabbitmq:5672`. URLs devem usar credenciais codificadas para URL. Definir `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `APP_URL`, `SESSION_TTL_DAYS`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL`, `RABBITMQ_USER`, `RABBITMQ_PASSWORD` e `RABBITMQ_URL` no ambiente do Dokploy; manter `.env.example` sem segredos. A interface do Dokploy escreve variáveis no `.env` do Compose, mas elas precisam ser explicitamente referenciadas em `environment` ou `env_file` para entrar nos containers. [Documentação Docker Compose do Dokploy](https://docs.dokploy.com/docs/core/docker-compose).

1. Criar repositório com Dockerfile, Compose e migrações; configurar serviço Compose no Dokploy apontando para o repositório e arquivo.
2. Configurar segredos e domínio HTTPS do serviço web na porta interna 3000 usando o mecanismo de domínio/Traefik do Dokploy; seguir a [documentação de exemplo](https://docs.dokploy.com/docs/core/docker-compose/example). Não publicar portas do banco, broker ou painel de gestão do RabbitMQ na internet.
3. Na primeira implantação e antes de disponibilizar uma nova versão, executar migrações e seed global idempotentes como etapa controlada, uma única vez; só iniciar tráfego após sucesso. Não rodar migrações em cada réplica. O worker deve tolerar indisponibilidade temporária dos serviços na inicialização e reconectar.
4. Confirmar persistência dos volumes, execução do worker, integridade da outbox, logs e fluxo ponta a ponta. Planejar backup dos volumes e limpeza de sessões vencidas, inclusive mensagens, eventos e deduplicações associadas, de forma consistente.

## 6. Cronograma em fases

Estimativa para uma pessoa com conhecimento da stack: **10–15 dias úteis**, variável conforme experiência e infraestrutura. Cada fase termina com uma entrega demonstrável.

### Fase 1 — Fundação e infraestrutura (1–2 dias)
- [ ] Criar projeto Next.js/TypeScript, lint, formatação, Dockerfile e Compose local; configurar PostgreSQL e RabbitMQ.
- [ ] Definir variáveis, healthchecks, conexão Prisma e estrutura inicial de domínio.
- [ ] Documentar como iniciar e parar o ambiente.
- **Conclusão:** serviços sobem localmente, aplicação acessa banco e worker conecta ao broker; sem segredos no repositório.

### Fase 2 — Banco e isolamento (2–3 dias)
- [ ] Criar migrações, relacionamentos compostos, índices e constraint de horários.
- [ ] Implementar JWT em cookie, renovação rotativa e revogação, proteção CSRF e seed global/por sessão idempotentes; criar limpeza de dados expirados.
- [ ] Configurar limites por IP na borda e por sessão na aplicação, com contadores compartilhados e retorno 429.
- [ ] Validar consultas filtradas e dados fictícios.
- **Conclusão:** dois navegadores isolados veem apenas seus próprios clientes e consultas; reinício e expiração funcionam; horário igual em sessões diferentes é permitido.

### Fase 3 — Agendamento cliente (2 dias)
- [ ] Criar catálogo, cálculo de disponibilidade, formulário e lista de consultas.
- [ ] Tratar duração, fuso, horário passado, conflito e mensagens de erro.
- **Conclusão:** cliente agenda e visualiza consulta; duas tentativas concorrentes no mesmo intervalo da mesma sessão resultam em uma criação e um conflito.

### Fase 4 — Admin e CRM (1–2 dias)
- [ ] Implementar lista, filtros, ficha e histórico; aplicar transições e remarcação atômica.
- [ ] Exibir estados vazios, carregamento e conflitos.
- **Conclusão:** admin gerencia apenas dados da própria sessão e CRM reflete o histórico e os status corretos.

### Fase 5 — Mensageria e simulador (2–3 dias)
- [ ] Implementar outbox, publisher confirms, exchange/filas, consumidores, retry, DLQ e deduplicação.
- [ ] Criar chat com confirmação/cancelamento, estado pendente e polling nas telas.
- [ ] Testar eventos duplicados, fora de ordem, resposta antiga, indisponibilidade e reinício do worker.
- **Conclusão:** criação → mensagem → resposta → status final aparece em todas as telas; duplicatas não criam efeitos extras e eventos pendentes são retomados após falha.

### Fase 6 — Qualidade, deploy e portfólio (2–3 dias)
- [ ] Testar regras de status, disponibilidade, isolamento e fluxo ponta a ponta em duas sessões simultâneas.
- [ ] Testar JWT expirado/adulterado, revogação e rotação, CSRF, limites por IP/sessão, resposta 429 e recuperação após a janela de bloqueio.
- [ ] Publicar no Dokploy com HTTPS, migrações controladas, volumes e worker independente; verificar logs e DLQ.
- [ ] Criar README com visão geral, decisões, instruções, limitações, capturas e link da demo; apresentar funcionalidades implementadas sem alegar integração real.
- **Conclusão:** demo implantada e reproduzível, com ciclo completo testado e evidências para portfólio.

**Validação final:** escopo limitado à demo; seed e agenda isolados por sessão; comunicação web → outbox → RabbitMQ → worker → banco → telas fecha o ciclo; Compose separa web e worker, preserva dados e mantém serviços internos. Nenhum código da aplicação está implementado por este documento.
