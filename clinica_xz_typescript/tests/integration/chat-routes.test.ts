import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postAppointments } from '@/app/api/appointments/route';
import { POST as postChatReply } from '@/app/api/chat/replies/route';
import { GET as getChat } from '@/app/api/chat/route';
import { GET as getClientById } from '@/app/api/clients/[id]/route';
import { POST as postSession } from '@/app/api/demo/session/route';
import { JwtService } from '@/server/auth/jwt-service';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import { setContainerForTests, type AppContainer } from '@/server/container';
import { RateLimitService } from '@/server/security/rate-limit-service';
import { ConfirmationReplyConsumer } from '../../worker/consumers/confirmation-reply.consumer';
import { ConfirmationRequestConsumer } from '../../worker/consumers/confirmation-request.consumer';
import { OutboxPublisher } from '../../worker/publisher';
import { FakeAmqpChannel } from '../helpers/fake-broker';
import {
  InMemoryAppointmentRepository,
  InMemoryChatRepository,
  InMemoryClientRepository,
  InMemoryDemoSessionRepository,
  InMemoryRateLimitRepository,
  InMemoryServiceRepository,
} from '../helpers/in-memory-db';

const ORIGIN = 'https://demo.clinicalumiere.test';

async function bootstrap() {
  const res = await postSession(
    new Request(`${ORIGIN}/api/demo/session`, { method: 'POST', headers: { origin: ORIGIN } })
  );
  const body = await res.json();
  const raw = res.headers.getSetCookie?.() ?? [];
  const accessPair = raw.find((c) => c.startsWith('demo_access='))?.split(';')[0] ?? '';
  const csrfPair = raw.find((c) => c.startsWith('demo_csrf='))?.split(';')[0] ?? '';
  return {
    visitorId: body.visitor.id as string,
    cookieHeader: `${accessPair}; ${csrfPair}`,
    csrfToken: csrfPair.split('=')[1] ?? '',
  };
}

describe('End-to-end chat simulation & worker propagation', () => {
  let container: AppContainer;
  let appointmentRepo: InMemoryAppointmentRepository;
  let chatRepo: InMemoryChatRepository;
  let serviceRepo: InMemoryServiceRepository;

  beforeEach(() => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    serviceRepo = new InMemoryServiceRepository();
    appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
    chatRepo = new InMemoryChatRepository(appointmentRepo.outboxEvents, appointmentRepo.appointments);
    const rateLimitRepo = new InMemoryRateLimitRepository();
    const clock = { now: () => new Date('2026-12-24T13:00:00.000Z') };
    container = {
      sessionRepo,
      clientRepo: new InMemoryClientRepository(sessionRepo.clients),
      serviceRepo,
      appointmentRepo,
      chatRepo,
      rateLimitRepo,
      rateLimitService: new RateLimitService(rateLimitRepo, clock),
      jwtProvider: new JwtService({
        secret: 'chat-e2e-secret-32-chars-minimum-123456',
        issuer: 'clinica-test',
        audience: 'clinica-web-test',
      }),
      tokenGenerator: new OpaqueTokenService(),
      clock,
      appUrl: ORIGIN,
      sessionTtlDays: 7,
      trustedProxyHops: 0,
    };
    setContainerForTests(container);
  });

  afterEach(() => {
    setContainerForTests(null);
  });

  it('CHAT-01 and CHAT-02 run full cycle create -> outbox -> worker -> reply (202) -> worker -> CRM sync', async () => {
    const s = await bootstrap();
    const createRes = await postAppointments(
      new Request(`${ORIGIN}/api/appointments`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          serviceId: serviceRepo.services[0].id,
          startsAt: '2026-12-28T13:00:00.000Z',
        }),
      })
    );
    const apptId = (await createRes.json()).appointment.id as string;

    const broker = new FakeAmqpChannel();
    const processed = new Set<string>();
    const persistence = {
      processConfirmationRequest: async (consumer: string, event: { eventId: string; appointmentId: string; demoSessionId: string; appointmentVersion: number }) => {
        const key = `${consumer}:${event.eventId}`;
        if (processed.has(key)) return 'duplicate' as const;
        processed.add(key);
        const appt = appointmentRepo.appointments.get(event.appointmentId)!;
        appt.status = 'AGUARDANDO_CONFIRMACAO';
        chatRepo.messages.set(randomUUID(), {
          id: randomUUID(),
          demoSessionId: event.demoSessionId,
          appointmentId: event.appointmentId,
          appointmentVersion: event.appointmentVersion,
          direction: 'CLINIC',
          kind: 'CONFIRMATION_REQUEST',
          body: 'Olá! Confirma sua presença?',
          idempotencyKey: null,
          createdAt: new Date('2026-12-24T13:01:00.000Z'),
        });
        return 'processed' as const;
      },
      processConfirmationReply: async (consumer: string, event: { eventId: string; appointmentId: string; demoSessionId: string; appointmentVersion: number; reply: 'CONFIRMAR' | 'CANCELAR' }) => {
        const key = `${consumer}:${event.eventId}`;
        if (processed.has(key)) return 'duplicate' as const;
        processed.add(key);
        const appt = appointmentRepo.appointments.get(event.appointmentId)!;
        appt.status = event.reply === 'CONFIRMAR' ? 'CONFIRMADO' : 'CANCELADO';
        chatRepo.messages.set(randomUUID(), {
          id: randomUUID(),
          demoSessionId: event.demoSessionId,
          appointmentId: event.appointmentId,
          appointmentVersion: event.appointmentVersion,
          direction: 'CLINIC',
          kind: 'CONFIRMATION_RESULT',
          body: 'Agendamento confirmado. Até breve!',
          idempotencyKey: null,
          createdAt: new Date('2026-12-24T13:02:00.000Z'),
        });
        return 'processed' as const;
      },
      recordAsyncError: async () => undefined,
    };

    const outboxStore = {
      claimPending: async () =>
        [...appointmentRepo.outboxEvents.values()]
          .filter((e) => !e.publishedAt)
          .map((e) => ({ id: e.id, demoSessionId: e.demoSessionId, type: e.type, payload: e.payload })),
      markPublished: async (ids: string[]) => {
        for (const id of ids) {
          const row = appointmentRepo.outboxEvents.get(id);
          if (row) row.publishedAt = new Date('2026-12-24T13:01:00.000Z');
        }
      },
      countPending: async () => 0,
    };

    const publisher = new OutboxPublisher(outboxStore, broker);
    await publisher.runBatch();
    const reqConsumer = new ConfirmationRequestConsumer(persistence, broker);
    await reqConsumer.handle({ content: broker.published[0]!.content, raw: 'e1' });

    const replyRes = await postChatReply(
      new Request(`${ORIGIN}/api/chat/replies`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          appointmentId: apptId,
          expectedVersion: 1,
          reply: 'CONFIRMAR',
          idempotencyKey: 'reply-key-123456',
        }),
      })
    );
    expect(replyRes.status).toBe(202);

    // Before worker processes reply, status MUST still be AGUARDANDO_CONFIRMACAO
    const chatBefore = await (
      await getChat(
        new Request(`${ORIGIN}/api/chat?appointmentId=${apptId}`, {
          headers: { cookie: s.cookieHeader },
        })
      )
    ).json();
    expect(chatBefore.appointmentStatus).toBe('AGUARDANDO_CONFIRMACAO');
    expect(chatBefore.pendingReply).toBe(true);

    // Publish + consume reply
    await publisher.runBatch();
    const replyConsumer = new ConfirmationReplyConsumer(persistence, broker);
    await replyConsumer.handle({ content: broker.published[1]!.content, raw: 'e2' });

    const chatAfter = await (
      await getChat(
        new Request(`${ORIGIN}/api/chat?appointmentId=${apptId}`, {
          headers: { cookie: s.cookieHeader },
        })
      )
    ).json();
    expect(chatAfter.appointmentStatus).toBe('CONFIRMADO');
    expect(chatAfter.pendingReply).toBe(false);
    expect(chatAfter.messages[2]?.body).toBe('Agendamento confirmado. Até breve!');

    // CRM reflects the exact same single source of truth status
    const crmDetail = await (
      await getClientById(
        new Request(`${ORIGIN}/api/clients/${s.visitorId}`, {
          headers: { cookie: s.cookieHeader },
        }),
        { params: Promise.resolve({ id: s.visitorId }) }
      )
    ).json();
    expect(crmDetail.appointments[0]?.status).toBe('CONFIRMADO');
  });

  it('CHAT-02 rejects concurrent reply atomically inside repository transaction when appointment was cancelled or superseded', async () => {
    const s = await bootstrap();
    const createRes = await postAppointments(
      new Request(`${ORIGIN}/api/appointments`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          serviceId: serviceRepo.services[0].id,
          startsAt: '2026-12-28T13:00:00.000Z',
        }),
      })
    );
    const apptId = (await createRes.json()).appointment.id as string;
    const appt = appointmentRepo.appointments.get(apptId)!;
    appt.status = 'AGUARDANDO_CONFIRMACAO';

    const originalFindById = appointmentRepo.findById.bind(appointmentRepo);
    appointmentRepo.findById = async (sid, id) => {
      const snapshot = await originalFindById(sid, id);
      // Simulate concurrent cancellation committed right after findById before write tx
      appt.status = 'CANCELADO';
      appt.version = 2;
      return snapshot;
    };

    const replyRes = await postChatReply(
      new Request(`${ORIGIN}/api/chat/replies`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          appointmentId: apptId,
          expectedVersion: 1,
          reply: 'CONFIRMAR',
          idempotencyKey: 'race-key-123456',
        }),
      })
    );
    expect(replyRes.status).toBe(409);
    expect(chatRepo.messages.size).toBe(0);
    expect(appointmentRepo.outboxEvents.size).toBe(1);
  });
});
