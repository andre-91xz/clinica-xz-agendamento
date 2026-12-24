import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as getClientById } from '@/app/api/clients/[id]/route';
import { GET as getClients } from '@/app/api/clients/route';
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
  return {
    visitorId: body.visitor.id as string,
    cookieHeader: accessPair,
  };
}

describe('CRM route handlers', () => {
  let container: AppContainer;

  beforeEach(() => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    const serviceRepo = new InMemoryServiceRepository();
    const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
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
        secret: 'crm-route-secret-32-chars-minimum-12345',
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

  it('CRM-01 lists session clients isolated per browser session', async () => {
    const sA = await bootstrap();
    const res = await getClients(
      new Request(`${ORIGIN}/api/clients`, { headers: { cookie: sA.cookieHeader } })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(3);
  });

  it('CRM-02 returns client detail for same session and 404 for cross-session ID', async () => {
    const sA = await bootstrap();
    const sB = await bootstrap();

    const okRes = await getClientById(
      new Request(`${ORIGIN}/api/clients/${sA.visitorId}`, {
        headers: { cookie: sA.cookieHeader },
      }),
      { params: Promise.resolve({ id: sA.visitorId }) }
    );
    expect(okRes.status).toBe(200);

    const crossRes = await getClientById(
      new Request(`${ORIGIN}/api/clients/${sB.visitorId}`, {
        headers: { cookie: sA.cookieHeader },
      }),
      { params: Promise.resolve({ id: sB.visitorId }) }
    );
    expect(crossRes.status).toBe(404);
  });
});
