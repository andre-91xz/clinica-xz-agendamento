import { NextResponse } from 'next/server';
import { RefreshDemoSessionUseCase } from '@/application/use-cases/session/refresh-demo-session.use-case';
import {
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  applySessionCookies,
  isSecureRequest,
  readCookieFromHeader,
} from '@/server/auth/cookies';
import { getContainer } from '@/server/container';
import { mapErrorToResponse } from '@/server/http/error-mapper';

export async function POST(request: Request) {
  try {
    const container = getContainer();
    const cookieHeader = request.headers.get('cookie');
    const rawRefreshToken = readCookieFromHeader(cookieHeader, REFRESH_COOKIE_NAME);
    const existingCsrfToken = readCookieFromHeader(cookieHeader, CSRF_COOKIE_NAME);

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
