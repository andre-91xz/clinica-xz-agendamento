import type { NextResponse } from 'next/server';

export const ACCESS_COOKIE_NAME = 'demo_access';
export const REFRESH_COOKIE_NAME = 'demo_refresh';
export const CSRF_COOKIE_NAME = 'demo_csrf';

export const ACCESS_COOKIE_MAX_AGE_SECONDS = 15 * 60;
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export function isSecureRequest(appUrl: string): boolean {
  return appUrl.startsWith('https://');
}

export function applySessionCookies(
  response: NextResponse,
  input: {
    accessToken: string;
    refreshToken?: string | null;
    csrfToken: string;
    secure: boolean;
  }
): void {
  response.cookies.set(ACCESS_COOKIE_NAME, input.accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: input.secure,
    path: '/',
    maxAge: ACCESS_COOKIE_MAX_AGE_SECONDS,
  });

  if (input.refreshToken) {
    response.cookies.set(REFRESH_COOKIE_NAME, input.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: input.secure,
      path: '/api/demo/refresh',
      maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
    });
  }

  response.cookies.set(CSRF_COOKIE_NAME, input.csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    secure: input.secure,
    path: '/',
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  });
}

export function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      const value = trimmed.slice(eqIdx + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }
  return null;
}
