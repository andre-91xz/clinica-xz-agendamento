import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError } from '@/domain/auth/errors';
import { GLOBAL_SERVICES_SEED } from '@/domain/catalog/seed-services';
import { PrismaAppointmentRepository } from '@/server/repositories/prisma/prisma-appointment-repository';
import { PrismaChatRepository } from '@/server/repositories/prisma/prisma-chat-repository';
import { PrismaClientRepository } from '@/server/repositories/prisma/prisma-client-repository';
import { PrismaDemoSessionRepository } from '@/server/repositories/prisma/prisma-demo-session-repository';
import { PrismaRateLimitRepository } from '@/server/repositories/prisma/prisma-rate-limit-repository';
import { PrismaServiceRepository } from '@/server/repositories/prisma/prisma-service-repository';
import { runCleanupBatch } from '../../worker/cleanup';
import { PrismaWorkerPersistence } from '../../worker/consumers/prisma-worker-persistence';
import { PrismaOutboxStore } from '../../worker/publisher';

const LIVE_DB_URL = process.env.LIVE_DATABASE_URL;

function futureHour(daysAhead: number, hourUtc: number): Date {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + daysAhead);
  base.setUTCHours(hourUtc, 0, 0, 0);
  return base;
}

describe.skipIf(!LIVE_DB_URL)('PostgreSQL live integration', () => {
  let prisma: PrismaClient;
  let sessionRepo: PrismaDemoSessionRepository;
  let serviceRepo: PrismaServiceRepository;
  let clientRepo: PrismaClientRepository;
  let appointmentRepo: PrismaAppointmentRepository;
  let chatRepo: PrismaChatRepository;
  let rateLimitRepo: PrismaRateLimitRepository;
  let outboxStore: PrismaOutboxStore;
  let workerPersistence: PrismaWorkerPersistence;

  const createdSessionIds: string[] = [];
  const createdRateLimitKeys: string[] = [];

  async function createTrackedSession(expiresOffsetMs = 24 * 60 * 60 * 1000) {
    const id = randomUUID();
    const refreshTokenHash = `hash-${randomUUID()}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresOffsetMs);
    createdSessionIds.push(id);
    const created = await sessionRepo.createAndSeedSession({
      id,
      refreshTokenHash,
      expiresAt,
      now,
    });
    return { ...created, refreshTokenHash, now };
  }

  beforeAll(() => {
    prisma = new PrismaClient({
      datasources: { db: { url: LIVE_DB_URL } },
    });
    sessionRepo = new PrismaDemoSessionRepository(prisma);
    serviceRepo = new PrismaServiceRepository(prisma);
    clientRepo = new PrismaClientRepository(prisma);
    appointmentRepo = new PrismaAppointmentRepository(prisma);
    chatRepo = new PrismaChatRepository(prisma);
    rateLimitRepo = new PrismaRateLimitRepository(prisma);
    outboxStore = new PrismaOutboxStore(prisma);
    workerPersistence = new PrismaWorkerPersistence(prisma);
  });

  afterAll(async () => {
    if (createdSessionIds.length > 0) {
      await prisma.demoSession.deleteMany({
        where: { id: { in: createdSessionIds } },
      });
    }
    if (createdRateLimitKeys.length > 0) {
      await prisma.rateLimitCounter.deleteMany({
        where: { keyHash: { in: createdRateLimitKeys } },
      });
    }
    await prisma.$disconnect();
  });

  it('lists seeded global active services and fetches one by id', async () => {
    const services = await serviceRepo.listActive();
    expect(services).toHaveLength(GLOBAL_SERVICES_SEED.length);

    const found = await serviceRepo.findActiveById(services[0].id);
    expect(found).not.toBeNull();
    expect(found?.slug).toBe(services[0].slug);

    const missing = await serviceRepo.findActiveById(randomUUID());
    expect(missing).toBeNull();
  });

  it('manages demo session lifecycle, concurrent refresh rotation, revoke, and cascade delete', async () => {
    const created = await createTrackedSession();
    const { items: clients, total: clientTotal } = await clientRepo.listBySession({
      demoSessionId: created.session.id,
      limit: 10,
      offset: 0,
    });
    expect(clientTotal).toBe(3);
    expect(clients.filter((c) => c.isVisitor)).toHaveLength(1);
    expect(clients.filter((c) => !c.isVisitor)).toHaveLength(2);

    const { items: appointments, total: apptTotal } = await appointmentRepo.list({
      demoSessionId: created.session.id,
      limit: 10,
      offset: 0,
    });
    expect(apptTotal).toBe(3);
    expect(appointments.map((a) => a.status).sort()).toEqual([
      'AGENDADO',
      'AGENDADO',
      'CONFIRMADO',
    ]);

    const active = await sessionRepo.findActiveById(created.session.id, new Date());
    expect(active?.visitor.id).toBe(created.visitor.id);

    // Concurrent rotation: exactly one succeeds
    const rot1Hash = `rot-a-${randomUUID()}`;
    const rot2Hash = `rot-b-${randomUUID()}`;
    const rotations = await Promise.all([
      sessionRepo.rotateRefreshToken({
        sessionId: created.session.id,
        expectedOldHash: created.refreshTokenHash,
        newHash: rot1Hash,
        now: new Date(),
      }),
      sessionRepo.rotateRefreshToken({
        sessionId: created.session.id,
        expectedOldHash: created.refreshTokenHash,
        newHash: rot2Hash,
        now: new Date(),
      }),
    ]);
    expect(rotations.filter((r) => r !== null)).toHaveLength(1);
    expect(rotations.filter((r) => r === null)).toHaveLength(1);

    // Revoke hides session from findActiveById
    await sessionRepo.revokeSession(created.session.id, new Date());
    const afterRevoke = await sessionRepo.findActiveById(created.session.id, new Date());
    expect(afterRevoke).toBeNull();

    // Cascade delete for expired session across all private tables
    const expiring = await createTrackedSession(-60_000);
    const services = await serviceRepo.listActive();
    const apptId = randomUUID();
    const outboxId = randomUUID();
    await appointmentRepo.createWithOutbox({
      id: apptId,
      demoSessionId: expiring.session.id,
      clientId: expiring.visitor.id,
      serviceId: services[0].id,
      startsAt: futureHour(20, 14),
      endsAt: futureHour(20, 15),
      outboxEvent: {
        id: outboxId,
        type: 'appointment.created',
        payload: { test: true },
      },
      now: new Date(),
    });
    await prisma.chatMessage.create({
      data: {
        id: randomUUID(),
        demoSessionId: expiring.session.id,
        appointmentId: apptId,
        appointmentVersion: 1,
        direction: 'CLINIC',
        kind: 'CONFIRMATION_REQUEST',
        body: 'Teste cascade',
      },
    });
    await prisma.processedEvent.create({
      data: {
        consumer: 'test-cascade',
        eventId: randomUUID(),
        demoSessionId: expiring.session.id,
      },
    });

    const deletedCount = await sessionRepo.deleteExpiredSessions(new Date(), 50);
    expect(deletedCount).toBeGreaterThanOrEqual(1);

    expect(await prisma.client.count({ where: { demoSessionId: expiring.session.id } })).toBe(0);
    expect(await prisma.appointment.count({ where: { demoSessionId: expiring.session.id } })).toBe(0);
    expect(await prisma.chatMessage.count({ where: { demoSessionId: expiring.session.id } })).toBe(0);
    expect(await prisma.outboxEvent.count({ where: { demoSessionId: expiring.session.id } })).toBe(0);
    expect(await prisma.processedEvent.count({ where: { demoSessionId: expiring.session.id } })).toBe(0);
  });

  it('increments rate limit counters atomically under concurrency and deletes expired counters', async () => {
    const keyHash = `rl-conc-${randomUUID()}`;
    const expiredKey = `rl-exp-${randomUUID()}`;
    createdRateLimitKeys.push(keyHash, expiredKey);

    const windowStart = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    const expiresAt = new Date(windowStart.getTime() + 120_000);

    const counts = await Promise.all(
      Array.from({ length: 5 }, () =>
        rateLimitRepo.increment({ keyHash, windowStart, expiresAt })
      )
    );
    expect(counts.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);

    await rateLimitRepo.increment({
      keyHash: expiredKey,
      windowStart: new Date(Date.now() - 120_000),
      expiresAt: new Date(Date.now() - 60_000),
    });
    const removed = await sessionRepo.deleteExpiredRateLimitCounters(new Date(), 100);
    expect(removed).toBeGreaterThanOrEqual(1);

    const remainingExpired = await prisma.rateLimitCounter.count({
      where: { keyHash: expiredKey },
    });
    expect(remainingExpired).toBe(0);
  });

  it('enforces GiST exclusion constraint (23P01), cross-session isolation, cancel rebook, reschedule conflict, and composite FK', async () => {
    const sessionA = await createTrackedSession();
    const sessionB = await createTrackedSession();
    const services = await serviceRepo.listActive();
    const service = services[0];

    const slotStart = futureHour(30, 14);
    const slotEnd = new Date(slotStart.getTime() + 60 * 60_000);

    // Concurrent overlapping createWithOutbox in the same session -> 1 wins, 1 ConflictError (409)
    const appt1Id = randomUUID();
    const appt2Id = randomUUID();
    const results = await Promise.allSettled([
      appointmentRepo.createWithOutbox({
        id: appt1Id,
        demoSessionId: sessionA.session.id,
        clientId: sessionA.visitor.id,
        serviceId: service.id,
        startsAt: slotStart,
        endsAt: slotEnd,
        outboxEvent: {
          id: randomUUID(),
          type: 'appointment.created',
          payload: {
            eventId: randomUUID(),
            appointmentId: appt1Id,
          },
        },
        now: new Date(),
      }),
      appointmentRepo.createWithOutbox({
        id: appt2Id,
        demoSessionId: sessionA.session.id,
        clientId: sessionA.visitor.id,
        serviceId: service.id,
        startsAt: new Date(slotStart.getTime() + 30 * 60_000),
        endsAt: new Date(slotEnd.getTime() + 30 * 60_000),
        outboxEvent: {
          id: randomUUID(),
          type: 'appointment.created',
          payload: {
            eventId: randomUUID(),
            appointmentId: appt2Id,
          },
        },
        now: new Date(),
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect((rejected[0].reason as ConflictError).statusCode).toBe(409);

    const winner = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof appointmentRepo.createWithOutbox>>>).value;
    // Outbox event was inserted atomically only for the winner
    expect(
      await prisma.outboxEvent.count({ where: { demoSessionId: sessionA.session.id } })
    ).toBe(1);

    // Same slot in Session B succeeds (session-scoped exclusion constraint)
    const sessionBAppt = await appointmentRepo.createWithOutbox({
      id: randomUUID(),
      demoSessionId: sessionB.session.id,
      clientId: sessionB.visitor.id,
      serviceId: service.id,
      startsAt: slotStart,
      endsAt: slotEnd,
      outboxEvent: {
        id: randomUUID(),
        type: 'appointment.created',
        payload: { sessionB: true },
      },
      now: new Date(),
    });
    expect(sessionBAppt.demoSessionId).toBe(sessionB.session.id);

    // Cross-session client lookup returns null
    expect(await clientRepo.findById(sessionA.session.id, sessionB.visitor.id)).toBeNull();

    // Cross-session composite FK rejects inserting Session A appointment pointing to Session B client
    await expect(
      prisma.appointment.create({
        data: {
          id: randomUUID(),
          demoSessionId: sessionA.session.id,
          clientId: sessionB.visitor.id,
          serviceId: service.id,
          startsAt: futureHour(31, 14),
          endsAt: futureHour(31, 15),
          status: 'AGENDADO',
          version: 1,
        },
      })
    ).rejects.toThrow();

    // Reschedule into an occupied slot rejects with ConflictError (409)
    const otherStart = futureHour(32, 14);
    const otherEnd = futureHour(32, 15);
    const secondInA = await appointmentRepo.createWithOutbox({
      id: randomUUID(),
      demoSessionId: sessionA.session.id,
      clientId: sessionA.visitor.id,
      serviceId: service.id,
      startsAt: otherStart,
      endsAt: otherEnd,
      outboxEvent: {
        id: randomUUID(),
        type: 'appointment.created',
        payload: { second: true },
      },
      now: new Date(),
    });

    await expect(
      appointmentRepo.rescheduleWithOptionalOutbox({
        demoSessionId: sessionA.session.id,
        appointmentId: secondInA.id,
        expectedVersion: secondInA.version,
        expectedCurrentStatus: secondInA.status,
        startsAt: winner.startsAt,
        endsAt: winner.endsAt,
        outboxEvent: null,
        now: new Date(),
      })
    ).rejects.toBeInstanceOf(ConflictError);

    // Cancel winner -> same slot becomes available again
    const cancelled = await appointmentRepo.updateStatusConditional({
      demoSessionId: sessionA.session.id,
      appointmentId: winner.id,
      expectedVersion: winner.version,
      expectedCurrentStatus: 'AGENDADO',
      nextStatus: 'CANCELADO',
      now: new Date(),
    });
    expect(cancelled?.status).toBe('CANCELADO');
    expect(cancelled?.version).toBe(2);

    const rebooked = await appointmentRepo.createWithOutbox({
      id: randomUUID(),
      demoSessionId: sessionA.session.id,
      clientId: sessionA.visitor.id,
      serviceId: service.id,
      startsAt: winner.startsAt,
      endsAt: winner.endsAt,
      outboxEvent: {
        id: randomUUID(),
        type: 'appointment.created',
        payload: { rebooked: true },
      },
      now: new Date(),
    });
    expect(rebooked.status).toBe('AGENDADO');
  });

  it('guards chat replies with SELECT FOR UPDATE and enforces one client reply per appointment version', async () => {
    const session = await createTrackedSession();
    const services = await serviceRepo.listActive();
    const apptId = randomUUID();
    const appt = await appointmentRepo.createWithOutbox({
      id: apptId,
      demoSessionId: session.session.id,
      clientId: session.visitor.id,
      serviceId: services[0].id,
      startsAt: futureHour(40, 14),
      endsAt: futureHour(40, 15),
      outboxEvent: {
        id: randomUUID(),
        type: 'appointment.created',
        payload: { test: 'chat-guard' },
      },
      now: new Date(),
    });

    // Rejects reply while appointment is still AGENDADO
    await expect(
      chatRepo.createClientReplyWithOutbox({
        id: randomUUID(),
        demoSessionId: session.session.id,
        appointmentId: appt.id,
        appointmentVersion: appt.version,
        body: 'Confirmar',
        idempotencyKey: `idem-${randomUUID()}`,
        outboxEvent: {
          id: randomUUID(),
          type: 'whatsapp.reply.received',
          payload: { test: true },
        },
        now: new Date(),
      })
    ).rejects.toBeInstanceOf(ConflictError);

    // Move to AGUARDANDO_CONFIRMACAO
    const waiting = await appointmentRepo.updateStatusConditional({
      demoSessionId: session.session.id,
      appointmentId: appt.id,
      expectedVersion: appt.version,
      expectedCurrentStatus: 'AGENDADO',
      nextStatus: 'AGUARDANDO_CONFIRMACAO',
      now: new Date(),
    });
    expect(waiting?.status).toBe('AGUARDANDO_CONFIRMACAO');

    // Rejects stale version
    await expect(
      chatRepo.createClientReplyWithOutbox({
        id: randomUUID(),
        demoSessionId: session.session.id,
        appointmentId: appt.id,
        appointmentVersion: 99,
        body: 'Confirmar',
        idempotencyKey: `idem-${randomUUID()}`,
        outboxEvent: {
          id: randomUUID(),
          type: 'whatsapp.reply.received',
          payload: { test: true },
        },
        now: new Date(),
      })
    ).rejects.toBeInstanceOf(ConflictError);

    // Concurrent replies for the same version -> 1 succeeds, 1 ConflictError (partial unique index 23505)
    const replyResults = await Promise.allSettled([
      chatRepo.createClientReplyWithOutbox({
        id: randomUUID(),
        demoSessionId: session.session.id,
        appointmentId: appt.id,
        appointmentVersion: waiting!.version,
        body: 'CONFIRMAR',
        idempotencyKey: `idem-a-${randomUUID()}`,
        outboxEvent: {
          id: randomUUID(),
          type: 'whatsapp.reply.received',
          payload: { reply: 'CONFIRMAR' },
        },
        now: new Date(),
      }),
      chatRepo.createClientReplyWithOutbox({
        id: randomUUID(),
        demoSessionId: session.session.id,
        appointmentId: appt.id,
        appointmentVersion: waiting!.version,
        body: 'CANCELAR',
        idempotencyKey: `idem-b-${randomUUID()}`,
        outboxEvent: {
          id: randomUUID(),
          type: 'whatsapp.reply.received',
          payload: { reply: 'CANCELAR' },
        },
        now: new Date(),
      }),
    ]);

    const ok = replyResults.filter((r) => r.status === 'fulfilled');
    const failed = replyResults.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(ConflictError);

    // CHAT-02 invariant: appointment status remains AGUARDANDO_CONFIRMACAO until worker processes it
    const afterReply = await appointmentRepo.findById(session.session.id, appt.id);
    expect(afterReply?.status).toBe('AGUARDANDO_CONFIRMACAO');

    const messages = await chatRepo.listByAppointment(session.session.id, appt.id);
    expect(messages).toHaveLength(1);
  });

  it('supports outbox SKIP LOCKED claiming, worker persistence idempotency, async errors, and cleanup batch', async () => {
    const session = await createTrackedSession();
    const services = await serviceRepo.listActive();

    const apptId = randomUUID();
    const evt1Id = randomUUID();
    const evt2Id = randomUUID();
    await appointmentRepo.createWithOutbox({
      id: apptId,
      demoSessionId: session.session.id,
      clientId: session.visitor.id,
      serviceId: services[0].id,
      startsAt: futureHour(50, 14),
      endsAt: futureHour(50, 15),
      outboxEvent: {
        id: evt1Id,
        type: 'appointment.created',
        payload: { seq: 1 },
      },
      now: new Date(),
    });
    await prisma.outboxEvent.create({
      data: {
        id: evt2Id,
        demoSessionId: session.session.id,
        type: 'appointment.confirmation.requested',
        payload: { seq: 2 },
      },
    });

    const pendingBefore = await outboxStore.countPending();
    expect(pendingBefore).toBeGreaterThanOrEqual(2);

    // Two concurrent claimPending(1, ...) must claim two distinct rows via SKIP LOCKED
    const now = new Date();
    const [claimA, claimB] = await Promise.all([
      outboxStore.claimPending(1, 30_000, now),
      outboxStore.claimPending(1, 30_000, now),
    ]);
    expect(claimA).toHaveLength(1);
    expect(claimB).toHaveLength(1);
    expect(claimA[0].id).not.toBe(claimB[0].id);

    await outboxStore.markPublished([claimA[0].id, claimB[0].id], now);
    const pendingAfter = await outboxStore.countPending();
    expect(pendingAfter).toBe(pendingBefore - 2);

    // Confirmation request consumer: processed, duplicate, missing session
    const reqEventId = randomUUID();
    const reqEvent = {
      eventId: reqEventId,
      eventType: 'appointment.created' as const,
      occurredAt: new Date().toISOString(),
      demoSessionId: session.session.id,
      appointmentId: apptId,
      appointmentVersion: 1,
    };
    expect(await workerPersistence.processConfirmationRequest('req-consumer', reqEvent, now)).toBe(
      'processed'
    );
    expect(await workerPersistence.processConfirmationRequest('req-consumer', reqEvent, now)).toBe(
      'duplicate'
    );
    expect(
      await workerPersistence.processConfirmationRequest(
        'req-consumer',
        { ...reqEvent, eventId: randomUUID(), demoSessionId: randomUUID(), appointmentId: randomUUID() },
        now
      )
    ).toBe('discarded_missing_session');

    // recordAsyncError sets asyncErrorVersion and asyncErrorAt
    await workerPersistence.recordAsyncError({
      demoSessionId: session.session.id,
      appointmentId: apptId,
      appointmentVersion: 1,
      now,
    });
    const withError = await appointmentRepo.findById(session.session.id, apptId);
    expect(withError?.status).toBe('AGUARDANDO_CONFIRMACAO');
    expect(withError?.asyncErrorVersion).toBe(1);
    expect(withError?.asyncErrorAt).not.toBeNull();

    // Confirmation reply consumer: processed, duplicate, stale version
    const replyNow = new Date(now.getTime() + 1_000);
    const replyEventId = randomUUID();
    const replyEvent = {
      eventId: replyEventId,
      eventType: 'whatsapp.reply.received' as const,
      occurredAt: replyNow.toISOString(),
      demoSessionId: session.session.id,
      appointmentId: apptId,
      appointmentVersion: 1,
      reply: 'CONFIRMAR' as const,
    };
    expect(
      await workerPersistence.processConfirmationReply('reply-consumer', replyEvent, replyNow)
    ).toBe('processed');
    expect(
      await workerPersistence.processConfirmationReply('reply-consumer', replyEvent, replyNow)
    ).toBe('duplicate');
    expect(
      await workerPersistence.processConfirmationReply(
        'reply-consumer',
        { ...replyEvent, eventId: randomUUID(), appointmentVersion: 2 },
        replyNow
      )
    ).toBe('discarded_stale_or_invalid_state');

    const confirmed = await appointmentRepo.findById(session.session.id, apptId);
    expect(confirmed?.status).toBe('CONFIRMADO');
    expect(confirmed?.asyncErrorAt).toBeNull();

    const chatHistory = await chatRepo.listByAppointment(session.session.id, apptId);
    expect(chatHistory.map((m) => m.kind)).toEqual([
      'CONFIRMATION_REQUEST',
      'CONFIRMATION_RESULT',
    ]);

    // runCleanupBatch deletes expired session and expired rate limit row
    const expiredSession = await createTrackedSession(-60_000);
    const expiredRl = `rl-batch-${randomUUID()}`;
    createdRateLimitKeys.push(expiredRl);
    await rateLimitRepo.increment({
      keyHash: expiredRl,
      windowStart: new Date(Date.now() - 120_000),
      expiresAt: new Date(Date.now() - 60_000),
    });

    const cleanup = await runCleanupBatch(prisma, 100, new Date());
    expect(cleanup.deletedSessions).toBeGreaterThanOrEqual(1);
    expect(cleanup.deletedRateLimitCounters).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.demoSession.findUnique({ where: { id: expiredSession.session.id } })
    ).toBeNull();
  });
});
