import { NextResponse } from 'next/server';
import {
  DomainError,
  RateLimitExceededError,
} from '@/domain/auth/errors';
import { logger } from '@/shared/logger';

export function mapErrorToResponse(error: unknown, routeTag: string): NextResponse {
  if (error instanceof RateLimitExceededError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.max(1, Math.ceil(error.retryAfterSeconds))),
        },
      }
    );
  }

  if (error instanceof DomainError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.statusCode }
    );
  }

  logger.error('api_unexpected_error', { route: routeTag, error });
  return NextResponse.json(
    { error: 'Não foi possível concluir a operação agora. Tente novamente.', code: 'INTERNAL_ERROR' },
    { status: 500 }
  );
}
