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

export async function POST(request: Request) {
  try {
    const container = getContainer();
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
