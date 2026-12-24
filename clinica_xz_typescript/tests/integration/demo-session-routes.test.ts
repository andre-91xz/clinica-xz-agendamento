import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postRefresh } from '@/app/api/demo/refresh/route';
import { POST as postReset } from '@/app/api/demo/reset/route';
import { POST as postSession } from '@/app/api/demo/session/route';
import { UnauthorizedError } from '@/domain/auth/errors';
import { JwtService } from '@/server/auth/jwt-service';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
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

function extractSetCookies(response: Response): Map<string, string> {
  const raw = response.headers.getSetCookie?.() ?? [];
  const map = new Map<string, string>();
  for (const line of raw) {
    const [pair] = line.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) {
      map.set(pair.slice(0, idx).trim(), line);
    }
  }
  return map;
}

function cookiePair(setCookieLine: string | undefined): string {
  if (!setCookieLine) return '';
  return setCookieLine.split(';')[0];
}

function cookieValue(setCookieLine: string | undefined): string {
  const pair = cookiePair(setCookieLine);
  const idx = pair.indexOf('=');
  return idx > 0 ? pair.slice(idx + 1) : '';
}

describe('Demo session route handlers', () => {
  let container: AppContainer;
  let repo: InMemoryDemoSessionRepository;
  let currentTime: Date;

  beforeEach(() => {
    repo = new InMemoryDemoSessionRepository();
    const serviceRepo = new InMemoryServiceRepository();
    const appointmentRepo = new InMemoryAppointmentRepository(repo.clients, serviceRepo);
    const rateLimitRepo = new InMemoryRateLimitRepository();
    currentTime = new Date('2026-12-24T15:00:00.000Z');
    const clock = { now: () => new Date(currentTime.getTime()) };
    container = {
      sessionRepo: repo,
      clientRepo: new InMemoryClientRepository(repo.clients),
      serviceRepo,
      appointmentRepo,
      chatRepo: new InMemoryChatRepository(appointmentRepo.outboxEvents),
      rateLimitRepo,
      rateLimitService: new RateLimitService(rateLimitRepo, clock),
      jwtProvider: new JwtService({
        secret: 'integration-test-secret-with-32-chars-min',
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

  it('AUTH-01 sets protected HttpOnly JWT, scoped refresh cookie and CSRF cookie on bootstrap', async () => {
    const res = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: { origin: ORIGIN },
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.sessionId).toBeTruthy();
    expect(body.visitor.name).toContain('Visitante');

    const cookies = extractSetCookies(res);
    const accessLine = cookies.get('demo_access') ?? '';
    const refreshLine = cookies.get('demo_refresh') ?? '';
    const csrfLine = cookies.get('demo_csrf') ?? '';

    expect(accessLine).toMatch(/HttpOnly/i);
    expect(accessLine).toMatch(/SameSite=Lax/i);
    expect(accessLine).toMatch(/Secure/i);
    expect(refreshLine).toMatch(/HttpOnly/i);
    expect(refreshLine).toMatch(/Path=\/api\/demo\/refresh/i);
    expect(refreshLine).toMatch(/Secure/i);
    expect(csrfLine).not.toMatch(/HttpOnly/i);

    const repeat = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          cookie: `${cookiePair(accessLine)}; ${cookiePair(csrfLine)}`,
        },
      })
    );
    expect(repeat.status).toBe(200);
    const repeatBody = await repeat.json();
    expect(repeatBody.sessionId).toBe(body.sessionId);
  });

  it('AUTH-02 rotates demo_refresh cookie and rejects replay with HTTP 401', async () => {
    const initial = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: { origin: ORIGIN },
      })
    );
    const initialCookies = extractSetCookies(initial);
    const oldRefreshPair = cookiePair(initialCookies.get('demo_refresh'));
    const csrfPair = cookiePair(initialCookies.get('demo_csrf'));
    const csrfToken = cookieValue(initialCookies.get('demo_csrf'));

    const rotated = await postRefresh(
      new Request(`${ORIGIN}/api/demo/refresh`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': csrfToken,
          cookie: `${oldRefreshPair}; ${csrfPair}`,
        },
      })
    );
    expect(rotated.status).toBe(200);

    const replay = await postRefresh(
      new Request(`${ORIGIN}/api/demo/refresh`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': csrfToken,
          cookie: `${oldRefreshPair}; ${csrfPair}`,
        },
      })
    );
    expect(replay.status).toBe(401);
  });

  it('AUTH-03 and AUTH-04 reject revoked JWT immediately after POST /api/demo/reset', async () => {
    const first = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: { origin: ORIGIN },
      })
    );
    const firstBody = await first.json();
    const firstCookies = extractSetCookies(first);
    const firstAccessPair = cookiePair(firstCookies.get('demo_access'));
    const firstRefreshPair = cookiePair(firstCookies.get('demo_refresh'));
    const csrfPair = cookiePair(firstCookies.get('demo_csrf'));
    const csrfToken = cookieValue(firstCookies.get('demo_csrf'));

    const ctxBefore = await resolveAuthorizationContext(
      new Request(`${ORIGIN}/api/appointments`, {
        headers: { cookie: firstAccessPair },
      }),
      {
        jwtProvider: container.jwtProvider,
        sessionRepo: container.sessionRepo,
        clock: container.clock,
      }
    );
    expect(ctxBefore.demoSessionId).toBe(firstBody.sessionId);

    const reset = await postReset(
      new Request(`${ORIGIN}/api/demo/reset`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': csrfToken,
          cookie: `${firstAccessPair}; ${firstRefreshPair}; ${csrfPair}`,
        },
      })
    );
    expect(reset.status).toBe(201);
    const resetBody = await reset.json();
    expect(resetBody.sessionId).not.toBe(firstBody.sessionId);

    await expect(
      resolveAuthorizationContext(
        new Request(`${ORIGIN}/api/appointments`, {
          headers: { cookie: firstAccessPair },
        }),
        {
          jwtProvider: container.jwtProvider,
          sessionRepo: container.sessionRepo,
          clock: container.clock,
        }
      )
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('AUTH-04 revokes expired demo_access session on POST /api/demo/reset even when demo_refresh cookie is absent', async () => {
    const first = await postSession(
      new Request(`${ORIGIN}/api/demo/session`, {
        method: 'POST',
        headers: { origin: ORIGIN },
      })
    );
    const firstCookies = extractSetCookies(first);
    const firstAccessPair = cookiePair(firstCookies.get('demo_access'));
    const firstRefreshPair = cookiePair(firstCookies.get('demo_refresh'));
    const csrfPair = cookiePair(firstCookies.get('demo_csrf'));
    const csrfToken = cookieValue(firstCookies.get('demo_csrf'));

    // Advance 16 minutes so demo_access expires (browser omits demo_refresh on /api/demo/reset)
    currentTime = new Date(currentTime.getTime() + 16 * 60 * 1000);

    const reset = await postReset(
      new Request(`${ORIGIN}/api/demo/reset`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': csrfToken,
          cookie: `${firstAccessPair}; ${csrfPair}`,
        },
      })
    );
    expect(reset.status).toBe(201);

    const oldRefreshRes = await postRefresh(
      new Request(`${ORIGIN}/api/demo/refresh`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'x-csrf-token': csrfToken,
          cookie: `${firstRefreshPair}; ${csrfPair}`,
        },
      })
    );
    expect(oldRefreshRes.status).toBe(401);
  });
});
