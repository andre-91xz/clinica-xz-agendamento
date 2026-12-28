# Clínica XZ Estética: demo de agendamento

Projeto de portfólio fullstack em TypeScript: agendamento de uma clínica de estética fictícia, com área do cliente, painel administrativo e CRM. A confirmação de presença acontece em um chat que **simula** o WhatsApp e passa por um fluxo assíncrono com RabbitMQ.

> Demonstração com dados fictícios. Nenhuma mensagem real é enviada, não há deploy público e você não deve informar dados pessoais.

## Telas

![Tela inicial](docs/screenshots/01-tela-inicial.png)

| WhatsApp do cliente (simulado) | Agendar |
| --- | --- |
| ![WhatsApp simulado](docs/screenshots/02-whatsapp-cliente.png) | ![Agendar](docs/screenshots/03-agendar.png) |

| Minhas consultas | CRM |
| --- | --- |
| ![Minhas consultas](docs/screenshots/04-minhas-consultas.png) | ![CRM](docs/screenshots/05-crm.png) |

| Admin | Mobile |
| --- | --- |
| ![Painel admin](docs/screenshots/06-admin.png) | ![Versão mobile](docs/screenshots/07-mobile.png) |

## O que dá para fazer

- Agendar um serviço em horários úteis (segunda a sexta, 09h às 18h, próximos 30 dias).
- Ver as próprias consultas.
- Confirmar ou cancelar pelo chat simulado.
- Gerenciar consultas no painel admin (remarcar, cancelar, concluir, reenviar confirmação).
- Consultar clientes, histórico e conversa no CRM.

Cada navegador recebe uma sessão demo isolada, com validade de 7 dias (padrão).

## Arquitetura

A aplicação web (Next.js) e o worker são processos separados. Ao criar um agendamento, o registro e o evento vão para o PostgreSQL na mesma transação (*transactional outbox*). O worker publica os eventos pendentes no RabbitMQ e consome as filas.

```mermaid
sequenceDiagram
    participant UI as Navegador
    participant Web as Next.js (API)
    participant DB as PostgreSQL
    participant W as Worker
    participant MQ as RabbitMQ
    UI->>Web: cria agendamento
    Web->>DB: agendamento + outbox (mesma transação)
    W->>DB: lê outbox pendente
    W->>MQ: publica (publisher confirms)
    MQ->>W: confirmation.requests
    W->>DB: AGUARDANDO_CONFIRMACAO + mensagem no chat
    UI->>Web: responde Confirmar ou Cancelar
    Web->>DB: resposta + outbox
    W->>MQ: publica a resposta
    MQ->>W: confirmation.replies
    W->>DB: CONFIRMADO ou CANCELADO
    UI->>Web: polling a cada 5 s
```

- **Falhas:** até 3 retentativas (5 s, 30 s, 2 min) e depois *dead-letter queue*.
- **Duplicidade:** eventos já processados são registrados em `processed_events`.
- **Concorrência:** versão por agendamento e constraint de exclusão (`btree_gist`) contra horários sobrepostos na mesma sessão.
- **Camadas:** `domain`, `application` (casos de uso e portas) e `server` (repositórios Prisma, autenticação, segurança).
- **Segurança da demo:** JWT curto em cookie `HttpOnly`, refresh token rotativo, checagem de `Origin` e CSRF, validação com Zod e rate limit.

## Stack

TypeScript, Next.js 15 (App Router), React 19, Tailwind CSS 4, Prisma 6, PostgreSQL 16, RabbitMQ 3.13, amqplib, jose, Zod, Vitest e Testing Library.

## Como rodar localmente

Requisitos: Node.js 22 a 24, pnpm 12.30.1, PostgreSQL 16 e RabbitMQ.

Se você não tiver PostgreSQL e RabbitMQ instalados, pode subi-los com Docker (o `docker-compose.yml` não publica as portas deles no host, por isso os comandos avulsos):

```bash
docker run -d --name clinica-pg -p 127.0.0.1:5432:5432 \
  -e POSTGRES_DB=clinica_demo -e POSTGRES_USER=clinica_user -e POSTGRES_PASSWORD=troque_esta_senha postgres:16

docker run -d --name clinica-mq -p 127.0.0.1:5672:5672 \
  -e RABBITMQ_DEFAULT_USER=clinica_mq -e RABBITMQ_DEFAULT_PASS=troque_esta_senha rabbitmq:3.13-management
```

Depois:

```bash
cd clinica_xz_typescript
pnpm install --frozen-lockfile
cp .env.example .env
```

No `.env`, para rodar fora do Docker Compose, ajuste:

```ini
APP_URL=http://localhost:3002
JWT_SECRET=um_valor_aleatorio_com_32_caracteres_ou_mais
DATABASE_URL=postgresql://clinica_user:troque_esta_senha@localhost:5432/clinica_demo
RABBITMQ_URL=amqp://clinica_mq:troque_esta_senha@localhost:5672
```

`APP_URL` precisa ser exatamente o endereço aberto no navegador, senão a API recusa as requisições.

```bash
pnpm prisma:generate
pnpm exec prisma migrate deploy
pnpm exec tsx prisma/seed.ts

# terminal 1: web em http://localhost:3002
pnpm dev

# terminal 2: worker
pnpm worker:build
node --env-file=.env dist/worker/worker/index.js
```

Sem o worker, os agendamentos são salvos, mas a mensagem de confirmação não chega ao chat.

## Testes

```bash
pnpm test        # Vitest: unitários, integração e interface
pnpm typecheck   # web e worker
pnpm lint
```

A suíte padrão usa substitutos em memória. Os testes contra PostgreSQL e RabbitMQ reais ficam desativados até você definir `LIVE_DATABASE_URL` e `LIVE_RABBITMQ_URL` (use um banco e um broker só de teste).

## Limitações

- O WhatsApp é simulado: não há integração com a API do WhatsApp Business, e-mail, SMS ou pagamentos.
- Admin e CRM são abertos dentro da sessão demo; não há login administrativo.
- Um único profissional e uma única agenda por sessão.
- A interface atualiza por polling, não em tempo real.
- Não está publicado online e não foi usado por clientes.
- O `Dockerfile` e o `docker-compose.yml` ainda **não tiveram o build testado**. O Compose foi pensado para ficar atrás de um proxy reverso e não aplica migrações nem seed automaticamente.

Desenvolvido com apoio de IA (Claude Code).
