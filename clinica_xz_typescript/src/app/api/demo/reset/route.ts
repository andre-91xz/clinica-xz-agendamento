import { NextResponse } from 'next/server';
import { ResetDemoSessionUseCase } from '@/application/use-cases/session/reset-demo-session.use-case';
import {
  REFRESH_COOKIE_NAME,
  applySessionCookies,
  isSecureRequest,
  readCookieFromHeader,
} from '@/server/auth/cookies';
import { tryResolveSessionIdFromRequest } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { assertCsrfAndOrigin } from '@/server/security/csrf-origin-guard';
import { assertBodySizeWithinLimit } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';
import { extractTrustedClientIp } from '@/server/security/trusted-ip';

export async function POST(request: Request) {
  try {
    const container = getContainer();
    await assertBodySizeWithinLimit(request);
    assertCsrfAndOrigin(request, container.appUrl);

    const clientIp = extractTrustedClientIp(request, container.trustedProxyHops);
    await container.rateLimitService.consume(RATE_LIMIT_RULES.SESSION_RESET, clientIp);

    const previousSessionId = await tryResolveSessionIdFromRequest(
      request,
      container.jwtProvider,
      container.clock.now()
    );
    const previousRawRefreshToken = readCookieFromHeader(
      request.headers.get('cookie'),
      REFRESH_COOKIE_NAME
    );

    const useCase = new ResetDemoSessionUseCase(
      container.sessionRepo,
      container.jwtProvider,
      container.tokenGenerator,
      container.clock,
      container.sessionTtlDays
    );

    const result = await useCase.execute({
      previousSessionId,
      previousRawRefreshToken,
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
      { status: 201 }
    );

    applySessionCookies(response, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken: result.csrfToken,
      secure: isSecureRequest(container.appUrl),
    });

    return response;
  } catch (error) {
    return mapErrorToResponse(error, 'POST /api/demo/reset');
  }
}
