import { describe, expect, it } from 'vitest';
import { CreateAppointmentUseCase } from '@/application/use-cases/appointments/create-appointment.use-case';
import { UpdateAppointmentStatusUseCase } from '@/application/use-cases/appointments/update-appointment-status.use-case';
import { GetClientDetailUseCase } from '@/application/use-cases/clients/get-client-detail.use-case';
import { ListClientsUseCase } from '@/application/use-cases/clients/list-clients.use-case';
import { ResourceNotFoundError } from '@/domain/auth/errors';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import {
  InMemoryAppointmentRepository,
  InMemoryClientRepository,
  InMemoryDemoSessionRepository,
  InMemoryServiceRepository,
} from '../helpers/in-memory-db';

describe('CRM use cases', () => {
  it('CRM-01 lists only fictional clients belonging to the authenticated session', async () => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    const clientRepo = new InMemoryClientRepository(sessionRepo.clients);
    const tokens = new OpaqueTokenService();
    const now = new Date('2026-12-24T13:00:00.000Z');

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
    const list = new ListClientsUseCase(clientRepo);
    const res = await list.execute({ ctx: ctxA });

    expect(res.items).toHaveLength(3);
    expect(res.items.every((c) => c.demoSessionId === sA.session.id)).toBe(true);
    expect(res.items.some((c) => c.id === sB.visitor.id)).toBe(false);
  });

  it('CRM-02 returns exact appointment status single source of truth and rejects cross-session lookup with 404', async () => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    const clientRepo = new InMemoryClientRepository(sessionRepo.clients);
    const serviceRepo = new InMemoryServiceRepository();
    const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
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
    const create = new CreateAppointmentUseCase(serviceRepo, appointmentRepo, tokens, clock);
    const update = new UpdateAppointmentStatusUseCase(appointmentRepo, clock);
    const detail = new GetClientDetailUseCase(clientRepo, appointmentRepo);

    const appt = await create.execute({
      ctx: ctxA,
      serviceId: serviceRepo.services[0].id,
      startsAtIso: '2026-12-28T13:00:00.000Z',
    });
    await update.execute({
      ctx: ctxA,
      appointmentId: appt.id,
      expectedVersion: 1,
      nextStatus: 'CANCELADO',
    });

    const found = await detail.execute({ ctx: ctxA, clientId: sA.visitor.id });
    expect(found.appointments[0]?.status).toBe('CANCELADO');
    expect(found.appointments[0]?.version).toBe(2);

    await expect(
      detail.execute({ ctx: ctxA, clientId: sB.visitor.id })
    ).rejects.toBeInstanceOf(ResourceNotFoundError);
  });
});
