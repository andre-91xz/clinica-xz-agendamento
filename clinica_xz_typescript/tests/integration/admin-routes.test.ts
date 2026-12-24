import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postConfirmation } from '@/app/api/appointments/[id]/confirmation/route';
import { PATCH as patchAppointment } from '@/app/api/appointments/[id]/route';
import { GET as getAppointments, POST as postAppointments } from '@/app/api/appointments/route';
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

async function bootstrap() {
  const res = await postSession(
    new Request(`${ORIGIN}/api/demo/session`, { method: 'POST', headers: { origin: ORIGIN } })
  );
  const body = await res.json();
  const raw = res.headers.getSetCookie?.() ?? [];
  const accessPair = raw.find((c) => c.startsWith('demo_access='))?.split(';')[0] ?? '';
  const csrfPair = raw.find((c) => c.startsWith('demo_csrf='))?.split(';')[0] ?? '';
  return {
    sessionId: body.sessionId as string,
    cookieHeader: `${accessPair}; ${csrfPair}`,
    csrfToken: csrfPair.split('=')[1] ?? '',
  };
}

describe('Admin route handlers', () => {
  let container: AppContainer;
  let appointmentRepo: InMemoryAppointmentRepository;
  let serviceRepo: InMemoryServiceRepository;

  beforeEach(() => {
    const sessionRepo = new InMemoryDemoSessionRepository();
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
        secret: 'admin-route-secret-32-chars-minimum-1234',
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

  it('ADM-01 filters session appointments by status on scope=admin', async () => {
    const s = await bootstrap();
    await postAppointments(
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

    const listRes = await getAppointments(
      new Request(`${ORIGIN}/api/appointments?scope=admin&status=AGENDADO`, {
        headers: { cookie: s.cookieHeader },
      })
    );
    expect(listRes.status).toBe(200);
    const body = await listRes.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0].status).toBe('AGENDADO');
  });

  it('ADM-02, ADM-03, ADM-04 handle cancel, reschedule, confirmation resend (202) and stale version (409)', async () => {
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
    const created = (await createRes.json()).appointment;

    const confirmRes = await postConfirmation(
      new Request(`${ORIGIN}/api/appointments/${created.id}/confirmation`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: 1 }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(confirmRes.status).toBe(202);
    expect((await confirmRes.json()).appointment.version).toBe(2);

    const stalePatch = await patchAppointment(
      new Request(`${ORIGIN}/api/appointments/${created.id}`, {
        method: 'PATCH',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'cancel', expectedVersion: 1 }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(stalePatch.status).toBe(409);

    const rescheduleRes = await patchAppointment(
      new Request(`${ORIGIN}/api/appointments/${created.id}`, {
        method: 'PATCH',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': s.csrfToken,
          cookie: s.cookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'reschedule',
          expectedVersion: 2,
          startsAt: '2026-12-29T14:00:00.000Z',
        }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(rescheduleRes.status).toBe(200);
    expect((await rescheduleRes.json()).appointment.version).toBe(3);
  });
});
