# clinica-agendamento-mvp proofs

**HEAD**: f8b7205
**Tree**: clean
**Shell**: /usr/bin/bash -o pipefail
**Result**: 41 pass, 0 fail

| Check | Proof | Result |
| --- | --- | --- |
| AUTH-01 | `run unit` | pass |
| AUTH-02 | `run unit` | pass |
| AUTH-03 | `run unit` | pass |
| AUTH-04 | `run unit` | pass |
| AUTH-05 | `run unit` | pass |
| SEC-01 | `run unit` | pass |
| SEC-02 | `run unit` | pass |
| SEC-03 | `run unit` | pass |
| SEC-04 | `run unit` | pass |
| NAV-01 | `run ui` | pass |
| NAV-02 | `run ui` | pass |
| BOOK-01 | `run unit` | pass |
| BOOK-02 | `run unit` | pass |
| BOOK-03 | `run unit` | pass |
| BOOK-04 | `run unit` | pass |
| BOOK-05 | `run ui` | pass |
| MINE-01 | `run integration` | pass |
| ADM-01 | `run integration` | pass |
| ADM-02 | `run unit` | pass |
| ADM-03 | `run unit` | pass |
| ADM-04 | `run unit` | pass |
| ADM-05 | `run ui` | pass |
| CRM-01 | `run unit` | pass |
| CRM-02 | `run unit` | pass |
| MSG-01 | `run unit` | pass |
| MSG-02 | `run unit` | pass |
| MSG-03 | `run integration` | pass |
| MSG-04 | `run integration` | pass |
| MSG-05 | `run integration` | pass |
| MSG-06 | `run unit` | pass |
| CHAT-01 | `run unit` | pass |
| CHAT-02 | `run unit` | pass |
| CHAT-03 | `run ui` | pass |
| CHAT-04 | `run ui` | pass |
| CHAT-05 | `run ui` | pass |
| INFRA-01 | `run unit` | pass |
| INFRA-02 | `run unit` | pass |
| Build | `pnpm --dir clinica_xz_typescript build` | pass |
| Build | `pnpm --dir clinica_xz_typescript typecheck` | pass |
| Build | `pnpm --dir clinica_xz_typescript lint` | pass |
| Build | `pnpm --dir clinica_xz_typescript test` | pass |

## Output

`Run unit` - exit 0

```

stderr | tests/unit/security-guards.test.ts > Security guards & log redaction > SEC-03 extracts trusted proxy IP safely, enforces limits and fails closed with 503
{"timestamp":"2026-12-24T22:30:02.703Z","level":"warn","event":"untrusted_proxy_headers","reason":"forwarded_chain_shorter_than_hops","hops":2,"partsCount":1}

stderr | tests/unit/security-guards.test.ts > Security guards & log redaction > SEC-03 extracts trusted proxy IP safely, enforces limits and fails closed with 503
{"timestamp":"2026-12-24T22:30:02.704Z","level":"error","event":"rate_limit_store_error","rule":"session_create_ip","error":{"errorType":"Error","message":"Simulated rate limit DB outage"}}

stderr | tests/unit/worker-messaging.test.ts > Worker messaging topology, publisher and retry/DLQ > MSG-02 sends invalid payloads directly to DLQ without retrying
{"timestamp":"2026-12-24T22:30:03.882Z","level":"error","event":"message_routed_to_dlq","queue":"confirmation.requests.dlq","reasonCode":"invalid_json"}

stderr | tests/unit/worker-messaging.test.ts > Worker messaging topology, publisher and retry/DLQ > MSG-06 retries transient failures up to 3 times, records async error on DLQ and grows reconnect backoff
{"timestamp":"2026-12-24T22:30:03.884Z","level":"warn","event":"confirmation_reply_retried","eventId":"11111111-1111-4111-8111-111111111111","eventType":"whatsapp.reply.received","queue":"confirmation.replies","retryAttempt":1,"error":{"errorType":"Error","message":"DB temporarily down"}}

stderr | tests/unit/worker-messaging.test.ts > Worker messaging topology, publisher and retry/DLQ > MSG-06 retries transient failures up to 3 times, records async error on DLQ and grows reconnect backoff
{"timestamp":"2026-12-24T22:30:03.885Z","level":"error","event":"message_routed_to_dlq","queue":"confirmation.replies.dlq","reasonCode":"max_retries_exceeded","eventId":"11111111-1111-4111-8111-111111111111","eventType":"whatsapp.reply.received"}
```

`Run integration` - exit 0

```
stdout | tests/integration/chat-routes.test.ts > End-to-end chat simulation & worker propagation > CHAT-01 and CHAT-02 run full cycle create -> outbox -> worker -> reply (202) -> worker -> CRM sync
{"timestamp":"2026-12-24T22:30:06.282Z","level":"info","event":"outbox_batch_published","count":1}

stdout | tests/integration/chat-routes.test.ts > End-to-end chat simulation & worker propagation > CHAT-01 and CHAT-02 run full cycle create -> outbox -> worker -> reply (202) -> worker -> CRM sync
{"timestamp":"2026-12-24T22:30:06.283Z","level":"info","event":"confirmation_reply_handled","eventId":"194e7121-2d06-4b35-842a-ed452ae20669","eventType":"whatsapp.reply.received","outcome":"processed"}

 ✓ |node| tests/integration/chat-routes.test.ts > End-to-end chat simulation & worker propagation > CHAT-01 and CHAT-02 run full cycle create -> outbox -> worker -> reply (202) -> worker -> CRM sync 27ms

 Test Files  7 passed (7)
      Tests  17 passed (17)
   Start at  19:30:04
   Duration  2.02s (transform 803ms, setup 535ms, import 11.74s, tests 162ms, environment 1ms)

stderr | tests/integration/security-pipelines.test.ts > Security pipelines on demo API routes > SEC-03 returns 429 with Retry-After after 5 session creations per IP and 503 when store fails
{"timestamp":"2026-12-24T22:30:06.227Z","level":"error","event":"rate_limit_store_error","rule":"session_create_ip","error":{"errorType":"Error","message":"Simulated rate limit DB outage"}}
```

`Run ui` - exit 0

```
RUN  v4.1.12 /home/dreqctykzx/Projeto Dev/Dev/development/Linkedin/Sistema_de_Agendamento_Project01_Linkedin_Typescript/clinica_agendamento/clinica_xz_typescript

 ✓ |ui| tests/ui/demo-shell.test.tsx > DemoShell navigation and demo notice > NAV-01 renders all 5 accessible navigation links with active route and mobile menu toggle 148ms
 ✓ |ui| tests/ui/demo-shell.test.tsx > DemoShell navigation and demo notice > NAV-02 displays persistent demo notice, visitor name and confirms before resetting demo 92ms
 ✓ |ui| tests/ui/crm-views.test.tsx > CRM views > CRM-01 renders session clients with links to individual profiles 79ms
 ✓ |ui| tests/ui/crm-views.test.tsx > CRM views > CRM-02 renders not-found UI cleanly on 404 client detail response 9ms
 ✓ |ui| tests/ui/whatsapp-simulator.test.tsx > WhatsappSimulator UI > CHAT-03, CHAT-04 and CHAT-05 clearly marks simulation, shows Processando without fake confirmation and surfaces processingError 109ms
 ✓ |ui| tests/ui/admin-dashboard.test.tsx > AdminDashboard UI > ADM-05 shows fictional client note, disables confirmation resend for non-visitor and confirms cancellation 130ms
 ✓ |ui| tests/ui/booking-and-mine.test.tsx > BookingWizard and MyAppointmentsView > BOOK-05 walks service -> date -> slot -> review, handles 409 refresh and confirms only on 201 185ms
 ✓ |ui| tests/ui/booking-and-mine.test.tsx > BookingWizard and MyAppointmentsView > MINE-01 displays empty state with link to booking page when visitor has no appointments 10ms

 Test Files  5 passed (5)
      Tests  8 passed (8)
   Start at  19:30:06
   Duration  2.08s (transform 383ms, setup 398ms, import 5.29s, tests 773ms, environment 1.82s)
```
