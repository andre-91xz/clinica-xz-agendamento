import { createHash } from 'node:crypto';
import type { Clock, RateLimitRepository } from '@/application/ports/repositories';
import {
  RateLimitExceededError,
  ServiceUnavailableError,
} from '@/domain/auth/errors';
import { logger } from '@/shared/logger';

export interface RateLimitRule {
  name: string;
  limit: number;
  windowSeconds: number;
  failClosed: boolean;
}

export const RATE_LIMIT_RULES = {
  SESSION_CREATE: {
    name: 'session_create_ip',
    limit: 5,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  SESSION_RESET: {
    name: 'session_reset_ip',
    limit: 5,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  SESSION_REFRESH_IP: {
    name: 'session_refresh_ip',
    limit: 20,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  SESSION_REFRESH_SESSION: {
    name: 'session_refresh_session',
    limit: 10,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  APPOINTMENT_WRITE: {
    name: 'appointment_write_session',
    limit: 20,
    windowSeconds: 10 * 60,
    failClosed: true,
  },
  CHAT_OR_CONFIRM: {
    name: 'chat_or_confirm_session',
    limit: 10,
    windowSeconds: 10 * 60,
    failClosed: true,
  },
  READ_POLLING: {
    name: 'read_polling',
    limit: 120,
    windowSeconds: 60,
    failClosed: false,
  },
} as const satisfies Record<string, RateLimitRule>;

export class RateLimitService {
  constructor(
    private readonly repo: RateLimitRepository,
    private readonly clock: Clock
  ) {}

  async consume(rule: RateLimitRule, subject: string): Promise<void> {
    const now = this.clock.now();
    const windowMs = rule.windowSeconds * 1000;
    const windowStartMs = Math.floor(now.getTime() / windowMs) * windowMs;
    const windowStart = new Date(windowStartMs);
    const expiresAt = new Date(windowStartMs + windowMs);
    const keyHash = createHash('sha256')
      .update(`${rule.name}:${subject}`, 'utf8')
      .digest('hex');

    let count: number;
    try {
      count = await this.repo.increment({ keyHash, windowStart, expiresAt });
    } catch (error) {
      logger.error('rate_limit_store_error', { rule: rule.name, error });
      if (rule.failClosed) {
        throw new ServiceUnavailableError(
          'Proteção de limite de requisições indisponível no momento. Tente novamente em instantes.'
        );
      }
      return;
    }

    if (count > rule.limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)
      );
      throw new RateLimitExceededError(retryAfterSeconds);
    }
  }
}
