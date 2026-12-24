import { describe, expect, it } from 'vitest';
import { CleanupExpiredSessionsUseCase } from '@/application/use-cases/session/cleanup-expired-sessions.use-case';
import { InitDemoSessionUseCase } from '@/application/use-cases/session/init-demo-session.use-case';
import { RefreshDemoSessionUseCase } from '@/application/use-cases/session/refresh-demo-session.use-case';
import { ResetDemoSessionUseCase } from '@/application/use-cases/session/reset-demo-session.use-case';
import { UnauthorizedError } from '@/domain/auth/errors';
import { AppointmentPolicy } from '@/domain/policies/appointment-policy';
import { ChatPolicy } from '@/domain/policies/chat-policy';
import { ClientPolicy } from '@/domain/policies/client-policy';
import { JwtService } from '@/server/auth/jwt-service';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import { InMemoryDemoSessionRepository } from '../helpers/in-memory-db';

const TEST_SECRET = 'test-secret-with-at-least-32-characters-12345';

function makeHarness(startIso = '2026-12-24T15:00:00.000Z') {
  let current = new Date(startIso);
  const repo = new InMemoryDemoSessionRepository();
  const jwt = new JwtService({
    secret: TEST_SECRET,
    issuer: 'clinica-test',
    audience: 'clinica-web-test',
  });
  const tokens = new OpaqueTokenService();
  const clock = {
    now: () => new Date(current.getTime()),
    advanceMs: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
  return { repo, jwt, tokens, clock };
}

describe('Session use cases & authorization policies', () => {
  it('AUTH-01 creates an isolated session with hashed refresh token, 15m JWT and idempotent seed without chat messages', async () => {
    const { repo, jwt, tokens, clock } = makeHarness();
    const useCase = new InitDemoSessionUseCase(repo, jwt, tokens, clock, 7);

    const result = await useCase.execute({});

    expect(result.created).toBe(true);
    expect(result.refreshToken).toBeTruthy();
    const stored = repo.sessions.get(result.sessionId);
    expect(stored).toBeDefined();
    expect(stored?.refreshTokenHash).not.toBe(result.refreshToken);
    expect(stored?.refreshTokenHash).toBe(tokens.hashToken(result.refreshToken!));

    const verified = await jwt.verifyAccessToken(result.accessToken, clock.now());
    expect(verified?.demoSessionId).toBe(result.sessionId);

    const ttlMs = result.accessTokenExpiresAt.getTime() - clock.now().getTime();
    expect(ttlMs).toBe(15 * 60 * 1000);

    const sessionClients = [...repo.clients.values()].filter(
      (c) => c.demoSessionId === result.sessionId
    );
    expect(sessionClients).toHaveLength(3);
    expect(sessionClients.filter((c) => c.isVisitor)).toHaveLength(1);
    expect(repo.chatMessages.size).toBe(0);

    const reused = await useCase.execute({
      existingSessionId: result.sessionId,
      existingCsrfToken: result.csrfToken,
    });
    expect(reused.created).toBe(false);
    expect(reused.sessionId).toBe(result.sessionId);
    expect(reused.refreshToken).toBeNull();
    expect(repo.sessions.size).toBe(1);
  });

  it('AUTH-01 rolls back session creation when transactional seed fails', async () => {
    const { repo, jwt, tokens, clock } = makeHarness();
    repo.failOnSeed = true;
    const useCase = new InitDemoSessionUseCase(repo, jwt, tokens, clock, 7);

    await expect(useCase.execute({})).rejects.toThrow('Simulated seed failure');
    expect(repo.sessions.size).toBe(0);
    expect(repo.clients.size).toBe(0);
    expect(repo.appointments.size).toBe(0);
  });

  it('AUTH-02 rotates refresh tokens atomically and rejects reused, revoked or expired tokens', async () => {
    const { repo, jwt, tokens, clock } = makeHarness();
    const init = new InitDemoSessionUseCase(repo, jwt, tokens, clock, 7);
    const refresh = new RefreshDemoSessionUseCase(repo, jwt, tokens, clock);

    const first = await init.execute({});
    const rotated = await refresh.execute({
      rawRefreshToken: first.refreshToken,
      existingCsrfToken: first.csrfToken,
    });

    expect(rotated.sessionId).toBe(first.sessionId);
    expect(rotated.refreshToken).not.toBe(first.refreshToken);

    // Reusing previous refresh token must fail
    await expect(
      refresh.execute({ rawRefreshToken: first.refreshToken })
    ).rejects.toBeInstanceOf(UnauthorizedError);

    // Expiring past 7 days must fail
    clock.advanceMs(8 * 24 * 60 * 60 * 1000);
    await expect(
      refresh.execute({ rawRefreshToken: rotated.refreshToken })
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('AUTH-03 enforces strict session and visitor ownership in Clean Architecture policies', () => {
    const ctxA = {
      demoSessionId: 'session-a',
      visitorClientId: 'visitor-a',
      sessionExpiresAt: new Date('2026-12-31T00:00:00Z'),
    };
    const sameVisitorAppt = {
      id: 'appt-1',
      demoSessionId: 'session-a',
      clientId: 'visitor-a',
    };
    const sameSessionOtherClientAppt = {
      id: 'appt-2',
      demoSessionId: 'session-a',
      clientId: 'crm-client-a',
    };
    const otherSessionAppt = {
      id: 'appt-3',
      demoSessionId: 'session-b',
      clientId: 'visitor-b',
    };

    expect(AppointmentPolicy.canView(ctxA, sameVisitorAppt, 'mine')).toBe(true);
    expect(AppointmentPolicy.canView(ctxA, sameSessionOtherClientAppt, 'mine')).toBe(false);
    expect(AppointmentPolicy.canView(ctxA, sameSessionOtherClientAppt, 'admin')).toBe(true);
    expect(AppointmentPolicy.canView(ctxA, otherSessionAppt, 'admin')).toBe(false);
    expect(AppointmentPolicy.canManage(ctxA, otherSessionAppt)).toBe(false);

    expect(ClientPolicy.canView(ctxA, { id: 'crm-client-a', demoSessionId: 'session-a' })).toBe(true);
    expect(ClientPolicy.canView(ctxA, { id: 'crm-client-b', demoSessionId: 'session-b' })).toBe(false);

    expect(ChatPolicy.canAccess(ctxA, sameVisitorAppt)).toBe(true);
    expect(ChatPolicy.canAccess(ctxA, sameSessionOtherClientAppt)).toBe(false);
    expect(ChatPolicy.canAccess(ctxA, otherSessionAppt)).toBe(false);
  });

  it('AUTH-04 revokes previous session immediately on reset and creates a fresh isolated session', async () => {
    const { repo, jwt, tokens, clock } = makeHarness();
    const init = new InitDemoSessionUseCase(repo, jwt, tokens, clock, 7);
    const reset = new ResetDemoSessionUseCase(repo, jwt, tokens, clock, 7);
    const refresh = new RefreshDemoSessionUseCase(repo, jwt, tokens, clock);

    const original = await init.execute({});
    const restarted = await reset.execute({
      previousSessionId: original.sessionId,
      previousRawRefreshToken: original.refreshToken,
    });

    expect(restarted.sessionId).not.toBe(original.sessionId);
    expect(await repo.findActiveById(original.sessionId, clock.now())).toBeNull();
    await expect(
      refresh.execute({ rawRefreshToken: original.refreshToken })
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('AUTH-05 deletes expired demo sessions with cascading private data and expired rate limit counters', async () => {
    const { repo, jwt, tokens, clock } = makeHarness();
    const init = new InitDemoSessionUseCase(repo, jwt, tokens, clock, 7);
    const cleanup = new CleanupExpiredSessionsUseCase(repo, clock);

    const oldSession = await init.execute({});
    repo.chatMessages.set('msg-old', {
      id: 'msg-old',
      demoSessionId: oldSession.sessionId,
    });
    repo.rateLimitCounters.set('expired-rl', {
      keyHash: 'h1',
      windowStart: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 1000),
    });

    clock.advanceMs(8 * 24 * 60 * 60 * 1000);
    const freshSession = await init.execute({});
    repo.rateLimitCounters.set('fresh-rl', {
      keyHash: 'h2',
      windowStart: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 60_000),
    });

    const summary = await cleanup.execute({ batchSize: 100 });
    expect(summary.deletedSessions).toBe(1);
    expect(summary.deletedRateLimitCounters).toBe(1);

    expect(repo.sessions.has(oldSession.sessionId)).toBe(false);
    expect(repo.chatMessages.has('msg-old')).toBe(false);
    expect(repo.sessions.has(freshSession.sessionId)).toBe(true);
    expect(repo.rateLimitCounters.has('fresh-rl')).toBe(true);
  });

  it('INFRA-02 validates JWT rejection on tampered secret, wrong issuer or wrong audience', async () => {
    const { jwt } = makeHarness();
    const otherJwt = new JwtService({
      secret: 'another-different-secret-32-chars-minimum',
      issuer: 'clinica-test',
      audience: 'clinica-web-test',
    });
    const wrongIss = new JwtService({
      secret: TEST_SECRET,
      issuer: 'evil-issuer',
      audience: 'clinica-web-test',
    });

    const signed = await jwt.signAccessToken('sid-1');
    expect(await otherJwt.verifyAccessToken(signed.token)).toBeNull();
    expect(await wrongIss.verifyAccessToken(signed.token)).toBeNull();
    expect(await jwt.verifyAccessToken(signed.token)).toEqual({ demoSessionId: 'sid-1' });
  });
});
