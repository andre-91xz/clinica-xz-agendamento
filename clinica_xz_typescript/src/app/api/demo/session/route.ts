import { NextResponse } from 'next/server';
import { InitDemoSessionUseCase } from '@/application/use-cases/session/init-demo-session.use-case';
import {
  CSRF_COOKIE_NAME,
  applySessionCookies,
  isSecureRequest,
  readCookieFromHeader,
} from '@/server/auth/cookies';
import { tryResolveSessionIdFromRequest } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { assertAllowedOrigin } from '@/server/security/csrf-origin-guard';
import { assertBodySizeWithinLimit } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';
import { extractTrustedClientIp } from '@/server/security/trusted-ip';

export async function POST(request: Request) {
  try {
    const container = getContainer();
    await assertBodySizeWithinLimit(request);
    assertAllowedOrigin(request, container.appUrl);

    const existingSessionId = await tryResolveSessionIdFromRequest(
      request,
      container.jwtProvider,
      container.clock.now()
    );
    const existingCsrfToken = readCookieFromHeader(
      request.headers.get('cookie'),
      CSRF_COOKIE_NAME
    );

    const now = container.clock.now();
    const activeExisting = existingSessionId
      ? await container.sessionRepo.findActiveById(existingSessionId, now)
      : null;

    if (!activeExisting) {
      const clientIp = extractTrustedClientIp(request, container.trustedProxyHops);
      await container.rateLimitService.consume(RATE_LIMIT_RULES.SESSION_CREATE, clientIp);
    }

    const useCase = new InitDemoSessionUseCase(
      container.sessionRepo,
      container.jwtProvider,
      container.tokenGenerator,
      container.clock,
      container.sessionTtlDays
    );

    const result = await useCase.execute({
      existingSessionId: activeExisting ? activeExisting.session.id : null,
      existingCsrfToken,
    });

    const response = NextResponse.json(
      {
        sessionId: result.sessionId,
        visitor: {
          id: result.visitor.id,
          name: result.visitor.name,
          phoneMasked: result.visitor.phoneMasked,
        },
        expiresAt: result.expiresAt.toISOString(),
        csrfToken: result.csrfToken,
      },
      { status: result.created ? 201 : 200 }
    );

    applySessionCookies(response, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken: result.csrfToken,
      secure: isSecureRequest(container.appUrl),
    });

    return response;
  } catch (error) {
    return mapErrorToResponse(error, 'POST /api/demo/session');
  }
}
