import { timingSafeEqual } from 'node:crypto';
import { ForbiddenError } from '@/domain/auth/errors';
import { CSRF_COOKIE_NAME, readCookieFromHeader } from '@/server/auth/cookies';

function parseExactOrigin(appUrl: string): string | null {
  try {
    return new URL(appUrl).origin;
  } catch {
    return null;
  }
}

export function assertAllowedOrigin(request: Request, appUrl: string): void {
  const expectedOrigin = parseExactOrigin(appUrl);
  if (!expectedOrigin) {
    throw new ForbiddenError('Configuração de origem permitida inválida.');
  }

  const originHeader = request.headers.get('origin')?.trim() ?? '';
  if (!originHeader || originHeader !== expectedOrigin) {
    throw new ForbiddenError('Origem da requisição não permitida.');
  }
}

export function assertCsrfAndOrigin(request: Request, appUrl: string): void {
  assertAllowedOrigin(request, appUrl);

  const csrfCookie = readCookieFromHeader(request.headers.get('cookie'), CSRF_COOKIE_NAME);
  const csrfHeader = request.headers.get('x-csrf-token')?.trim() ?? '';

  if (!csrfCookie || !csrfHeader) {
    throw new ForbiddenError('Token CSRF ausente.');
  }

  const cookieBuf = Buffer.from(csrfCookie, 'utf8');
  const headerBuf = Buffer.from(csrfHeader, 'utf8');
  if (cookieBuf.length !== headerBuf.length || !timingSafeEqual(cookieBuf, headerBuf)) {
    throw new ForbiddenError('Token CSRF inválido.');
  }
}
