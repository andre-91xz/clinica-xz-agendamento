import { NextResponse } from 'next/server';
import { RefreshDemoSessionUseCase } from '@/application/use-cases/session/refresh-demo-session.use-case';
import { UnauthorizedError } from '@/domain/auth/errors';
import {
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  applySessionCookies,
  isSecureRequest,
  readCookieFromHeader,
} from '@/server/auth/cookies';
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
    await container.rateLimitService.consume(RATE_LIMIT_RULES.SESSION_REFRESH_IP, clientIp);

    const cookieHeader = request.headers.get('cookie');
    const rawRefreshToken = readCookieFromHeader(cookieHeader, REFRESH_COOKIE_NAME);
    const existingCsrfToken = readCookieFromHeader(cookieHeader, CSRF_COOKIE_NAME);

    if (!rawRefreshToken) {
      throw new UnauthorizedError('Token de renovação ausente.');
    }

    const sessionRow = await container.sessionRepo.findByRefreshTokenHash(
      container.tokenGenerator.hashToken(rawRefreshToken)
    );
    const now = container.clock.now();
    if (
      !sessionRow ||
      sessionRow.revokedAt !== null ||
      sessionRow.expiresAt.getTime() <= now.getTime()
    ) {
      throw new UnauthorizedError('Sessão inválida, revogada ou expirada.');
    }

    await container.rateLimitService.consume(
      RATE_LIMIT_RULES.SESSION_REFRESH_SESSION,
      sessionRow.id
    );

    const useCase = new RefreshDemoSessionUseCase(
      container.sessionRepo,
      container.jwtProvider,
      container.tokenGenerator,
      container.clock
    );

    const result = await useCase.execute({
      rawRefreshToken,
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
      { status: 200 }
    );

    applySessionCookies(response, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken: result.csrfToken,
      secure: isSecureRequest(container.appUrl),
    });

    return response;
  } catch (error) {
    return mapErrorToResponse(error, 'POST /api/demo/refresh');
  }
}
