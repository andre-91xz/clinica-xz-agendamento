import { describe, expect, it } from 'vitest';
import { CreateAppointmentUseCase } from '@/application/use-cases/appointments/create-appointment.use-case';
import { RequestConfirmationUseCase } from '@/application/use-cases/appointments/request-confirmation.use-case';
import { RescheduleAppointmentUseCase } from '@/application/use-cases/appointments/reschedule-appointment.use-case';
import { UpdateAppointmentStatusUseCase } from '@/application/use-cases/appointments/update-appointment-status.use-case';
import { ConflictError, ResourceNotFoundError } from '@/domain/auth/errors';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import {
  InMemoryAppointmentRepository,
  InMemoryDemoSessionRepository,
  InMemoryServiceRepository,
} from '../helpers/in-memory-db';

function makeHarness() {
  const sessionRepo = new InMemoryDemoSessionRepository();
  const serviceRepo = new InMemoryServiceRepository();
  const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
  const tokens = new OpaqueTokenService();
  const now = new Date('2026-12-24T13:00:00.000Z');
  const clock = { now: () => new Date(now.getTime()) };
  return { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now };
}

describe('Admin use cases', () => {
  it('ADM-02 enforces state transitions, optimistic version lock and cross-session 404', async () => {
    const { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now } = makeHarness();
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
    const update = new UpdateAppointmentStatusUseCase(appointmentRepo, clock);
    const appt = await create.execute({
      ctx: ctxA,
      serviceId: serviceRepo.services[0].id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });

    // Cannot conclude directly from AGENDADO
    await expect(
      update.execute({ ctx: ctxA, appointmentId: appt.id, expectedVersion: 1, nextStatus: 'CONCLUIDO' })
    ).rejects.toBeInstanceOf(ConflictError);

    // Cross-session returns 404
    await expect(
      update.execute({ ctx: ctxB, appointmentId: appt.id, expectedVersion: 1, nextStatus: 'CANCELADO' })
    ).rejects.toBeInstanceOf(ResourceNotFoundError);

    // Cancel bumps version to 2
    const cancelled = await update.execute({
      ctx: ctxA,
      appointmentId: appt.id,
      expectedVersion: 1,
      nextStatus: 'CANCELADO',
    });
    expect(cancelled.status).toBe('CANCELADO');
    expect(cancelled.version).toBe(2);

    // Stale version rejected
    await expect(
      update.execute({ ctx: ctxA, appointmentId: appt.id, expectedVersion: 1, nextStatus: 'CANCELADO' })
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('ADM-03 reschedules active appointment preserving client/service, bumping version, resetting to AGENDADO and enqueueing outbox only for visitor', async () => {
    const { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now } = makeHarness();
    const sA = await sessionRepo.createAndSeedSession({
      id: tokens.generateUuid(),
      refreshTokenHash: 'hA',
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      now,
    });
    const ctxA = { demoSessionId: sA.session.id, visitorClientId: sA.visitor.id, sessionExpiresAt: sA.session.expiresAt };
    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    const reschedule = new RescheduleAppointmentUseCase(appointmentRepo, tokens, clock);

    const visitorAppt = await create.execute({
      ctx: ctxA,
      serviceId: serviceRepo.services[0].id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });
    const stored = appointmentRepo.appointments.get(visitorAppt.id)!;
    stored.status = 'CONFIRMADO';

    const rescheduled = await reschedule.execute({
      ctx: ctxA,
      appointmentId: visitorAppt.id,
      expectedVersion: 1,
      startsAtIso: '2026-12-29T14:00:00.000Z',
    });
    expect(rescheduled.status).toBe('AGENDADO');
    expect(rescheduled.version).toBe(2);
    expect(rescheduled.clientId).toBe(sA.visitor.id);
    expect(appointmentRepo.outboxEvents.size).toBe(2);

    // Non-visitor appointment reschedules without enqueueing confirmation chat prompt
    const nonVisitor = [...sessionRepo.clients.values()].find((c) => !c.isVisitor)!;
    const nvAppt = await appointmentRepo.createWithOutbox({
      id: tokens.generateUuid(),
      demoSessionId: sA.session.id,
      clientId: nonVisitor.id,
      serviceId: serviceRepo.services[2].id,
      startsAt: new Date('2026-12-30T13:00:00.000Z'),
      endsAt: new Date('2026-12-30T13:30:00.000Z'),
      outboxEvent: { id: tokens.generateUuid(), type: 'seed', payload: {} },
      now,
    });
    const outboxCountBefore = appointmentRepo.outboxEvents.size;
    const nvRescheduled = await reschedule.execute({
      ctx: ctxA,
      appointmentId: nvAppt.id,
      expectedVersion: 1,
      startsAtIso: '2026-12-30T15:00:00.000Z',
    });
    expect(nvRescheduled.version).toBe(2);
    expect(appointmentRepo.outboxEvents.size).toBe(outboxCountBefore);
  });

  it('ADM-04 increments version, resets status to AGENDADO and enqueues confirmation only for visitor active appointments', async () => {
    const { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now } = makeHarness();
    const sA = await sessionRepo.createAndSeedSession({
      id: tokens.generateUuid(),
      refreshTokenHash: 'hA',
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      now,
    });
    const ctxA = { demoSessionId: sA.session.id, visitorClientId: sA.visitor.id, sessionExpiresAt: sA.session.expiresAt };
    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    const reqConfirm = new RequestConfirmationUseCase(appointmentRepo, tokens, clock);

    const visitorAppt = await create.execute({
      ctx: ctxA,
      serviceId: serviceRepo.services[0].id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });
    appointmentRepo.appointments.get(visitorAppt.id)!.status = 'AGUARDANDO_CONFIRMACAO';

    const bumped = await reqConfirm.execute({
      ctx: ctxA,
      appointmentId: visitorAppt.id,
      expectedVersion: 1,
    });
    expect(bumped.status).toBe('AGENDADO');
    expect(bumped.version).toBe(2);

    const nonVisitor = [...sessionRepo.clients.values()].find((c) => !c.isVisitor)!;
    const nvAppt = await appointmentRepo.createWithOutbox({
      id: tokens.generateUuid(),
      demoSessionId: sA.session.id,
      clientId: nonVisitor.id,
      serviceId: serviceRepo.services[2].id,
      startsAt: new Date('2026-12-30T13:00:00.000Z'),
      endsAt: new Date('2026-12-30T13:30:00.000Z'),
      outboxEvent: { id: tokens.generateUuid(), type: 'seed', payload: {} },
      now,
    });
    await expect(
      reqConfirm.execute({ ctx: ctxA, appointmentId: nvAppt.id, expectedVersion: 1 })
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
