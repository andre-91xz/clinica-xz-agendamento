import { describe, expect, it } from 'vitest';
import { CreateAppointmentUseCase } from '@/application/use-cases/appointments/create-appointment.use-case';
import { GetAvailabilityUseCase } from '@/application/use-cases/appointments/get-availability.use-case';
import { ListServicesUseCase } from '@/application/use-cases/appointments/list-services.use-case';
import { ConflictError, ValidationError } from '@/domain/auth/errors';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import {
  InMemoryAppointmentRepository,
  InMemoryDemoSessionRepository,
  InMemoryServiceRepository,
} from '../helpers/in-memory-db';

function makeBookingHarness() {
  const sessionRepo = new InMemoryDemoSessionRepository();
  const serviceRepo = new InMemoryServiceRepository();
  const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
  const tokens = new OpaqueTokenService();
  // Thursday 2026-12-24 10:00 America/Sao_Paulo = 13:00Z
  const now = new Date('2026-12-24T13:00:00.000Z');
  const clock = { now: () => new Date(now.getTime()) };
  return { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now };
}

describe('Catalog, availability and booking use cases', () => {
  it('BOOK-01 lists the 4 seeded fictional services with expected durations and prices', async () => {
    const { serviceRepo } = makeBookingHarness();
    const listServices = new ListServicesUseCase(serviceRepo);

    const services = await listServices.execute();
    expect(services).toHaveLength(4);
    expect(services.map((s) => [s.name, s.durationMinutes, s.priceCents])).toEqual([
      ['Limpeza de Pele Profunda', 60, 18000],
      ['Drenagem Linfática Facial', 60, 16000],
      ['Toxina Botulínica', 30, 85000],
      ['Peeling Químico Suave', 30, 22000],
    ]);
  });

  it('BOOK-02 computes weekday 30-min slots 09h-18h America/Sao_Paulo respecting duration, past times and session isolation', async () => {
    const { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now } = makeBookingHarness();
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
    const availability = new GetAvailabilityUseCase(serviceRepo, appointmentRepo, clock);
    const limpeza60 = serviceRepo.services[0];

    // Weekend returns empty slots
    const saturday = await availability.execute({ ctx: ctxA, serviceId: limpeza60.id, date: '2026-12-26' });
    expect(saturday.slots).toEqual([]);

    // Outside 30-day window throws ValidationError
    await expect(
      availability.execute({ ctx: ctxA, serviceId: limpeza60.id, date: '2027-02-15' })
    ).rejects.toBeInstanceOf(ValidationError);

    // Next Monday 2026-12-28: 60-min service cannot start at 17:30 (ends 18:30 > 18:00)
    const monday = await availability.execute({ ctx: ctxA, serviceId: limpeza60.id, date: '2026-12-28' });
    expect(monday.slots[0]?.label).toBe('09:00');
    expect(monday.slots[monday.slots.length - 1]?.label).toBe('17:00');

    // Booking 09:00 (60m) in session A blocks 09:00 and 09:30 in A, leaves B completely free
    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    await create.execute({ ctx: ctxA, serviceId: limpeza60.id, startsAtIso: monday.slots[0].startsAt });

    const mondayAAfter = await availability.execute({ ctx: ctxA, serviceId: limpeza60.id, date: '2026-12-28' });
    expect(mondayAAfter.slots.some((s) => s.label === '09:00')).toBe(false);
    expect(mondayAAfter.slots.some((s) => s.label === '09:30')).toBe(false);
    expect(mondayAAfter.slots.some((s) => s.label === '10:00')).toBe(true);

    const mondayBAfter = await availability.execute({ ctx: ctxB, serviceId: limpeza60.id, date: '2026-12-28' });
    expect(mondayBAfter.slots.some((s) => s.label === '09:00')).toBe(true);
  });

  it('BOOK-03 persists AGENDADO v1 and outbox appointment.created atomically, rolling back on outbox failure', async () => {
    const { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now } = makeBookingHarness();
    const sA = await sessionRepo.createAndSeedSession({
      id: tokens.generateUuid(),
      refreshTokenHash: 'hA',
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      now,
    });
    const ctxA = { demoSessionId: sA.session.id, visitorClientId: sA.visitor.id, sessionExpiresAt: sA.session.expiresAt };
    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    const botox30 = serviceRepo.services[2];

    appointmentRepo.failNextOutbox = true;
    await expect(
      create.execute({ ctx: ctxA, serviceId: botox30.id, startsAtIso: '2026-12-28T13:00:00.000Z' })
    ).rejects.toThrow('Simulated outbox write failure');
    expect(appointmentRepo.appointments.size).toBe(0);
    expect(appointmentRepo.outboxEvents.size).toBe(0);

    const created = await create.execute({
      ctx: ctxA,
      serviceId: botox30.id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });
    expect(created.status).toBe('AGENDADO');
    expect(created.version).toBe(1);
    expect(appointmentRepo.outboxEvents.size).toBe(1);
    const outbox = [...appointmentRepo.outboxEvents.values()][0];
    expect(outbox.type).toBe('appointment.created');
    expect(outbox.payload.appointmentId).toBe(created.id);
    expect(outbox.payload.appointmentVersion).toBe(1);
  });

  it('BOOK-04 blocks overlapping concurrent reservations in same session while allowing same slot across sessions', async () => {
    const { sessionRepo, serviceRepo, appointmentRepo, tokens, clock, now } = makeBookingHarness();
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
    const limpeza60 = serviceRepo.services[0];

    const slotIso = '2026-12-28T14:00:00.000Z';
    const [first, second] = await Promise.allSettled([
      create.execute({ ctx: ctxA, serviceId: limpeza60.id, startsAtIso: slotIso }),
      create.execute({ ctx: ctxA, serviceId: limpeza60.id, startsAtIso: slotIso }),
    ]);

    const fulfilled = [first, second].filter((r) => r.status === 'fulfilled');
    const rejected = [first, second].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);

    // Same slot in another session succeeds
    const crossSession = await create.execute({
      ctx: ctxB,
      serviceId: limpeza60.id,
      startsAtIso: slotIso,
    });
    expect(crossSession.demoSessionId).toBe(sB.session.id);
  });
});
