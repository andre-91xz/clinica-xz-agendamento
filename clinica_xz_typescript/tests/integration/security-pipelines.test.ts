import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postConfirmation } from '@/app/api/appointments/[id]/confirmation/route';
import { PATCH as patchAppointment } from '@/app/api/appointments/[id]/route';
import { GET as getAppointments, POST as postAppointments } from '@/app/api/appointments/route';
import { POST as postChatReply } from '@/app/api/chat/replies/route';
import { POST as postRefresh } from '@/app/api/demo/refresh/route';
import { POST as postReset } from '@/app/api/demo/reset/route';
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

describe('Security pipelines on demo API routes', () => {
  let container: AppContainer;
  let rateLimitRepo: InMemoryRateLimitRepository;

  beforeEach(() => {
    const sessionRepo = new InMemoryDemoSessionRepository();
    const serviceRepo = new InMemoryServiceRepository();
    const appointmentRepo = new InMemoryAppointmentRepository(sessionRepo.clients, serviceRepo);
    rateLimitRepo = new InMemoryRateLimitRepository();
    const clock = { now: () => new Date('2026-12-24T15:00:00.000Z') };
    container = {
      sessionRepo,
      clientRepo: new InMemoryClientRepository(sessionRepo.clients),
      serviceRepo,
      appointmentRepo,
      chatRepo: new InMemoryChatRepository(appointmentRepo.outboxEvents),
      rateLimitRepo,
      rateLimitService: new RateLimitService(rateLimitRepo, clock),
      jwtProvider: new JwtService({
        secret: 'security-pipeline-secret-32-chars-minimum',
        issuer: 'clinica-test',
        audience: 'clinica-web-test',
      }),
      tokenGenerator: new OpaqueTokenService(),
      clock,
      appUrl: ORIGIN,
      sessionTtlDays: 7,
      trustedProxyHops: 1,
    };
    setContainerForTests(container);
  });

  afterEach(() => {
    setContainerForTests(null);
  });

  it('SEC-01 rejects bootstrap without allowed origin (403) and rejects refresh/reset without valid CSRF token (403)', async () => {
    const badBootstrap = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: { origin: 'https://attacker.example' },
      })
    );
    expect(badBootstrap.status).toBe(403);

    const badRefresh = await postRefresh(
      new Request(`${ORIGIN}/api/demo/refresh`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: 'demo_csrf=tok1' },
      })
    );
    expect(badRefresh.status).toBe(403);

    const badReset = await postReset(
      new Request(`${ORIGIN}/api/demo/reset`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          cookie: 'demo_csrf=tok1',
          'x-csrf-token': 'tok2',
        },
      })
    );
    expect(badReset.status).toBe(403);
  });

  it('SEC-01 rejects missing CSRF with 403 BEFORE body validation on all mutating endpoints and rejects malformed cookies with 401', async () => {
    const reqInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    };
    const resCreate = await postAppointments(new Request(`${ORIGIN}/api/appointments`, reqInit));
    const resPatch = await patchAppointment(
      new Request(`${ORIGIN}/api/appointments/not-a-uuid`, { ...reqInit, method: 'PATCH' }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    const resConfirm = await postConfirmation(
      new Request(`${ORIGIN}/api/appointments/not-a-uuid/confirmation`, reqInit),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    const resReply = await postChatReply(new Request(`${ORIGIN}/api/chat/replies`, reqInit));

    expect(resCreate.status).toBe(403);
    expect(resPatch.status).toBe(403);
    expect(resConfirm.status).toBe(403);
    expect(resReply.status).toBe(403);

    const malformedCookieRes = await getAppointments(
      new Request(`${ORIGIN}/api/appointments?scope=mine`, {
        headers: { cookie: 'demo_access=%E0%A4%A' },
      })
    );
    expect(malformedCookieRes.status).toBe(401);
  });

  it('SEC-02 rejects oversized JSON body with HTTP 413', async () => {
    const res = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ pad: 'x'.repeat(17 * 1024) }),
      })
    );
    expect(res.status).toBe(413);
  });

  it('SEC-03 returns 429 with Retry-After after 5 session creations per IP and 503 when store fails', async () => {
    for (let i = 0; i < 5; i += 1) {
      const ok = await postSession(
        new Request(`${ORIGIN}/api/demo/session`, {
          method: 'POST',
          headers: {
            origin: ORIGIN,
            'x-forwarded-for': '203.0.113.10',
          },
        })
      );
      expect(ok.status).toBe(201);
    }

    const blocked = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-forwarded-for': '203.0.113.10',
        },
      })
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    rateLimitRepo.failNext = true;
    const outage = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-forwarded-for': '203.0.113.11',
        },
      })
    );
    expect(outage.status).toBe(503);
  });
});
