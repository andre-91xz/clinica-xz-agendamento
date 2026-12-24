import type { Clock, DemoSessionRepository, JwtProvider } from '@/application/ports/repositories';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { UnauthorizedError } from '@/domain/auth/errors';
import { ACCESS_COOKIE_NAME, readCookieFromHeader } from './cookies';

export async function tryResolveSessionIdFromRequest(
  request: Request,
  jwtProvider: JwtProvider,
  now?: Date
): Promise<string | null> {
  const token = readCookieFromHeader(request.headers.get('cookie'), ACCESS_COOKIE_NAME);
  if (!token) return null;
  const verified = await jwtProvider.verifyAccessToken(token, now);
  return verified?.demoSessionId ?? null;
}

export async function tryResolveSessionIdForRevocation(
  request: Request,
  jwtProvider: JwtProvider
): Promise<string | null> {
  const token = readCookieFromHeader(request.headers.get('cookie'), ACCESS_COOKIE_NAME);
  if (!token) return null;
  const verified = await jwtProvider.verifyAccessTokenIgnoringExpiration(token);
  return verified?.demoSessionId ?? null;
}

export async function resolveAuthorizationContext(
  request: Request,
  deps: {
    jwtProvider: JwtProvider;
    sessionRepo: DemoSessionRepository;
    clock: Clock;
  }
): Promise<AuthorizationContext> {
  const now = deps.clock.now();
  const demoSessionId = await tryResolveSessionIdFromRequest(request, deps.jwtProvider, now);
  if (!demoSessionId) {
    throw new UnauthorizedError('Sessão não autenticada ou token expirado.');
  }

  const active = await deps.sessionRepo.findActiveById(demoSessionId, now);
  if (!active) {
    throw new UnauthorizedError('Sessão revogada ou expirada.');
  }

  return {
    demoSessionId: active.session.id,
    visitorClientId: active.visitor.id,
    sessionExpiresAt: active.session.expiresAt,
  };
}
