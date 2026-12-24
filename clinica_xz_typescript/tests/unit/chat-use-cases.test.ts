import { describe, expect, it } from 'vitest';
import { CreateAppointmentUseCase } from '@/application/use-cases/appointments/create-appointment.use-case';
import { GetChatMessagesUseCase } from '@/application/use-cases/chat/get-chat-messages.use-case';
import { SubmitChatReplyUseCase } from '@/application/use-cases/chat/submit-chat-reply.use-case';
import { ConflictError, ResourceNotFoundError } from '@/domain/auth/errors';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import {
  InMemoryAppointmentRepository,
  InMemoryChatRepository,
  InMemoryDemoSessionRepository,
  InMemoryServiceRepository,
} from '../helpers/in-memory-db';

describe('Chat use cases', () => {
  it('CHAT-01 restricts chat reading to the visitor own appointments and exposes async processingError', async () => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    const serviceRepo = new InMemoryServiceRepository();
    const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
    const chatRepo = new InMemoryChatRepository(appointmentRepo.outboxEvents);
    const tokens = new OpaqueTokenService();
    const now = new Date('2026-12-24T13:00:00.000Z');
    const clock = { now: () => new Date(now.getTime()) };

    const sA = await sessionRepo.createAndSeedSession({
      id: tokens.generateUuid(),
      refreshTokenHash: 'hA',
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      now,
    });
    const sB = await sessionRepo.createAndSeedSession({
      id: tokens.generateUuid(),
      refreshTokenHash: 'hB',
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      now,
    });
    const ctxA = { demoSessionId: sA.session.id, visitorClientId: sA.visitor.id, sessionExpiresAt: sA.session.expiresAt };
    const ctxB = { demoSessionId: sB.session.id, visitorClientId: sB.visitor.id, sessionExpiresAt: sB.session.expiresAt };

    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    const appt = await create.execute({
      ctx: ctxA,
      serviceId: serviceRepo.services[0].id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });

    const getChat = new GetChatMessagesUseCase(appointmentRepo, chatRepo);
    await expect(getChat.execute({ ctx: ctxB, appointmentId: appt.id })).rejects.toBeInstanceOf(
      ResourceNotFoundError
    );

    const stored = appointmentRepo.appointments.get(appt.id)!;
    stored.asyncErrorVersion = 1;
    stored.asyncErrorAt = now;

    const thread = await getChat.execute({ ctx: ctxA, appointmentId: appt.id });
    expect(thread.processingError?.message).toContain('processamento assíncrono');
  });

  it('CHAT-02 records reply + outbox without altering status and rejects duplicate or stale-version replies with 409', async () => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    const serviceRepo = new InMemoryServiceRepository();
    const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
    const chatRepo = new InMemoryChatRepository(appointmentRepo.outboxEvents);
    const tokens = new OpaqueTokenService();
    const now = new Date('2026-12-24T13:00:00.000Z');
    const clock = { now: () => new Date(now.getTime()) };

    const sA = await sessionRepo.createAndSeedSession({
      id: tokens.generateUuid(),
      refreshTokenHash: 'hA',
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      now,
    });
    const ctxA = { demoSessionId: sA.session.id, visitorClientId: sA.visitor.id, sessionExpiresAt: sA.session.expiresAt };
    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    const appt = await create.execute({
      ctx: ctxA,
      serviceId: serviceRepo.services[0].id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });

    const submit = new SubmitChatReplyUseCase(appointmentRepo, chatRepo, tokens, clock);
    // Cannot reply while still AGENDADO
    await expect(
      submit.execute({
        ctx: ctxA,
        appointmentId: appt.id,
        expectedVersion: 1,
        reply: 'CONFIRMAR',
        idempotencyKey: 'key-12345678',
      })
    ).rejects.toBeInstanceOf(ConflictError);

    appointmentRepo.appointments.get(appt.id)!.status = 'AGUARDANDO_CONFIRMACAO';
    const msg = await submit.execute({
      ctx: ctxA,
      appointmentId: appt.id,
      expectedVersion: 1,
      reply: 'CONFIRMAR',
      idempotencyKey: 'key-12345678',
    });
    expect(msg.body).toBe('Confirmar');
    // N5: status MUST remain AGUARDANDO_CONFIRMACAO until worker consumes the event
    expect(appointmentRepo.appointments.get(appt.id)?.status).toBe('AGUARDANDO_CONFIRMACAO');

    // Duplicate reply for same version rejected with 409
    await expect(
      submit.execute({
        ctx: ctxA,
        appointmentId: appt.id,
        expectedVersion: 1,
        reply: 'CANCELAR',
        idempotencyKey: 'key-99999999',
      })
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
