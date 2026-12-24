import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as getAppointments, POST as postAppointments } from '@/app/api/appointments/route';
import { GET as getAvailability } from '@/app/api/availability/route';
import { GET as getServices } from '@/app/api/services/route';
import { POST as postSession } from '@/app/api/demo/session/route';
import { JwtService } from '@/server/auth/jwt-service';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import { setContainerForTests, type AppContainer } from '@/server/container';
import { RateLimitService } from '@/server/security/rate-limit-service';
import {
  InMemoryAppointmentRepository,
  InMemoryChatRepository,
  InMemoryClientRepository,
  InMemoryDemoSessionRepository,
  InMemoryRateLimitRepository,
  InMemoryServiceRepository,
} from '../helpers/in-memory-db';

const ORIGIN = 'https://demo.clinicalumiere.test';

async function bootstrapSession() {
  const res = await postSession(
    new Request(`${ORIGIN}/api/demo/session`, {
      method: 'POST',
      headers: { origin: ORIGIN },
    })
  );
  const body = await res.json();
  const rawCookies = res.headers.getSetCookie?.() ?? [];
  const accessPair = rawCookies.find((c) => c.startsWith('demo_access='))?.split(';')[0] ?? '';
  const csrfPair = rawCookies.find((c) => c.startsWith('demo_csrf='))?.split(';')[0] ?? '';
  const csrfToken = csrfPair.split('=')[1] ?? '';
  return {
    sessionId: body.sessionId as string,
    cookieHeader: `${accessPair}; ${csrfPair}`,
    csrfToken,
  };
}

describe('Booking and my appointments routes', () => {
  let container: AppContainer;
  let appointmentRepo: InMemoryAppointmentRepository;
  let serviceRepo: InMemoryServiceRepository;
  let sessionRepo: InMemoryDemoSessionRepository;

  beforeEach(() => {
    sessionRepo = new InMemoryDemoSessionRepository();
    serviceRepo = new InMemoryServiceRepository();
    appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
    const rateLimitRepo = new InMemoryRateLimitRepository();
    const clock = { now: () => new Date('2026-12-24T13:00:00.000Z') };
    container = {
      sessionRepo,
      clientRepo: new InMemoryClientRepository(sessionRepo.clients),
      serviceRepo,
      appointmentRepo,
      chatRepo: new InMemoryChatRepository(appointmentRepo.outboxEvents),
      rateLimitRepo,
      rateLimitService: new RateLimitService(rateLimitRepo, clock),
      jwtProvider: new JwtService({
        secret: 'booking-integration-secret-32-chars-min',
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

  it('BOOK-01 returns global services catalog over HTTP 200', async () => {
    const res = await getServices(new Request(`${ORIGIN}/api/services`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.services).toHaveLength(4);
  });

  it('BOOK-02, BOOK-03, BOOK-04 handle availability, creation (201 + outbox) and overlap conflict (409)', async () => {
    const session = await bootstrapSession();
    const limpeza60 = serviceRepo.services[0];

    const availRes = await getAvailability(
      new Request(`${ORIGIN}/api/availability?serviceId=${limpeza60.id}&date=2026-12-28`, {
        headers: { cookie: session.cookieHeader },
      })
    );
    expect(availRes.status).toBe(200);
    const availBody = await availRes.json();
    expect(availBody.timezone).toBe('America/Sao_Paulo');
    expect(availBody.slots.length).toBeGreaterThan(0);

    const chosenSlot = availBody.slots[0].startsAt as string;
    const createRes = await postAppointments(
      new Request(`${ORIGIN}/api/appointments`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': session.csrfToken,
          cookie: session.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ serviceId: limpeza60.id, startsAt: chosenSlot }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    expect(createdBody.appointment.status).toBe('AGENDADO');
    expect(createdBody.appointment.version).toBe(1);
    expect(appointmentRepo.outboxEvents.size).toBe(1);

    const conflictRes = await postAppointments(
      new Request(`${ORIGIN}/api/appointments`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': session.csrfToken,
          cookie: session.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ serviceId: limpeza60.id, startsAt: chosenSlot }),
      })
    );
    expect(conflictRes.status).toBe(409);
  });

  it('MINE-01 lists only the current visitor appointments and isolates sessions', async () => {
    const sA = await bootstrapSession();
    const sB = await bootstrapSession();
    const botox30 = serviceRepo.services[2];

    await postAppointments(
      new Request(`${ORIGIN}/api/appointments`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': sA.csrfToken,
          cookie: sA.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ serviceId: botox30.id, startsAt: '2026-12-28T13:00:00.000Z' }),
      })
    );

    const listA = await getAppointments(
      new Request(`${ORIGIN}/api/appointments?scope=mine`, {
        headers: { cookie: sA.cookieHeader },
      })
    );
    const bodyA = await listA.json();
    expect(bodyA.items).toHaveLength(1);

    const listB = await getAppointments(
      new Request(`${ORIGIN}/api/appointments?scope=mine`, {
        headers: { cookie: sB.cookieHeader },
      })
    );
    const bodyB = await listB.json();
    expect(bodyB.items).toHaveLength(0);
  });
});
