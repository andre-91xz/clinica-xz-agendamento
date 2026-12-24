import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ForbiddenError,
  PayloadTooLargeError,
  RateLimitExceededError,
  ServiceUnavailableError,
  ValidationError,
} from '@/domain/auth/errors';
import { assertAllowedOrigin, assertCsrfAndOrigin } from '@/server/security/csrf-origin-guard';
import { parseJsonBody } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES, RateLimitService } from '@/server/security/rate-limit-service';
import { extractTrustedClientIp } from '@/server/security/trusted-ip';
import { formatLogEntry } from '@/shared/logger';
import { InMemoryRateLimitRepository } from '../helpers/in-memory-db';

const APP_URL = 'https://demo.clinicalumiere.test';

describe('Security guards & log redaction', () => {
  it('SEC-01 enforces strict origin on bootstrap and origin plus X-CSRF-Token on subsequent mutations', () => {
    const missingOrigin = new Request(`${APP_URL}/api/demo/session`, { method: 'POST' });
    expect(() => assertAllowedOrigin(missingOrigin, APP_URL)).toThrow(ForbiddenError);

    const evilOrigin = new Request(`${APP_URL}/api/demo/session`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(() => assertAllowedOrigin(evilOrigin, APP_URL)).toThrow(ForbiddenError);

    const refererOnly = new Request(`${APP_URL}/api/demo/session`, {
      method: 'POST',
      headers: { referer: `${APP_URL}/` },
    });
    expect(() => assertAllowedOrigin(refererOnly, APP_URL)).toThrow(ForbiddenError);

    const spoofPathOrigin = new Request(`${APP_URL}/api/demo/session`, {
      method: 'POST',
      headers: { origin: `${APP_URL}/spoof-path` },
    });
    expect(() => assertAllowedOrigin(spoofPathOrigin, APP_URL)).toThrow(ForbiddenError);

    const validOrigin = new Request(`${APP_URL}/api/demo/session`, {
      method: 'POST',
      headers: { origin: APP_URL },
    });
    expect(() => assertAllowedOrigin(validOrigin, APP_URL)).not.toThrow();

    const missingCsrf = new Request(`${APP_URL}/api/demo/reset`, {
      method: 'POST',
      headers: { origin: APP_URL, cookie: 'demo_csrf=abc123' },
    });
    expect(() => assertCsrfAndOrigin(missingCsrf, APP_URL)).toThrow(ForbiddenError);

    const wrongCsrf = new Request(`${APP_URL}/api/demo/reset`, {
      method: 'POST',
      headers: {
        origin: APP_URL,
        cookie: 'demo_csrf=abc123',
        'x-csrf-token': 'xyz789',
      },
    });
    expect(() => assertCsrfAndOrigin(wrongCsrf, APP_URL)).toThrow(ForbiddenError);

    const validCsrf = new Request(`${APP_URL}/api/demo/reset`, {
      method: 'POST',
      headers: {
        origin: APP_URL,
        cookie: 'demo_csrf=abc123',
        'x-csrf-token': 'abc123',
      },
    });
    expect(() => assertCsrfAndOrigin(validCsrf, APP_URL)).not.toThrow();
  });

  it('SEC-02 rejects payloads over 16 KB with 413 and invalid Zod payloads with 400 in PT-BR', async () => {
    const schema = z.object({
      name: z.string().min(2, 'Informe ao menos 2 caracteres.'),
    });

    const hugePayload = JSON.stringify({ name: 'a'.repeat(17 * 1024) });
    const hugeReq = new Request(`${APP_URL}/api/test`, {
      method: 'POST',
      body: hugePayload,
    });
    await expect(parseJsonBody(hugeReq, schema)).rejects.toBeInstanceOf(PayloadTooLargeError);

    const malformedReq = new Request(`${APP_URL}/api/test`, {
      method: 'POST',
      body: '{invalid json',
    });
    await expect(parseJsonBody(malformedReq, schema)).rejects.toBeInstanceOf(ValidationError);

    const invalidZodReq = new Request(`${APP_URL}/api/test`, {
      method: 'POST',
      body: JSON.stringify({ name: 'x' }),
    });
    await expect(parseJsonBody(invalidZodReq, schema)).rejects.toThrow(
      'Dados inválidos: Informe ao menos 2 caracteres.'
    );

    const okReq = new Request(`${APP_URL}/api/test`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Marina' }),
    });
    expect(await parseJsonBody(okReq, schema)).toEqual({ name: 'Marina' });
  });

  it('SEC-03 extracts trusted proxy IP safely, enforces limits and fails closed with 503', async () => {
    const directReq = new Request(APP_URL, {
      headers: { 'x-forwarded-for': '203.0.113.99' },
    });
    expect(extractTrustedClientIp(directReq, 0)).toBe('local');

    const proxiedReq = new Request(APP_URL, {
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.42' },
    });
    expect(extractTrustedClientIp(proxiedReq, 1)).toBe('203.0.113.42');
    expect(extractTrustedClientIp(proxiedReq, 2)).toBe('198.51.100.1');

    const shortChainReq = new Request(APP_URL, {
      headers: { 'x-forwarded-for': '203.0.113.42' },
    });
    expect(extractTrustedClientIp(shortChainReq, 2)).toBe('untrusted-proxy');

    const repo = new InMemoryRateLimitRepository();
    const clock = { now: () => new Date('2026-12-24T15:00:00.000Z') };
    const service = new RateLimitService(repo, clock);

    for (let i = 0; i < 5; i += 1) {
      await service.consume(RATE_LIMIT_RULES.SESSION_CREATE, '203.0.113.42');
    }
    await expect(
      service.consume(RATE_LIMIT_RULES.SESSION_CREATE, '203.0.113.42')
    ).rejects.toBeInstanceOf(RateLimitExceededError);

    repo.failNext = true;
    await expect(
      service.consume(RATE_LIMIT_RULES.SESSION_CREATE, '203.0.113.99')
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('SEC-04 redacts JWT, refresh tokens, secrets and PII from structured logs and never uses localStorage in session hook', () => {
    const rawLog = formatLogEntry('info', 'demo_event', {
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature',
      cookie: 'demo_access=secret',
      refreshToken: 'opaque-refresh-value',
      jwtSecret: 'super-secret-value',
      name: 'Marina Costa',
      phoneMasked: '(11) 9****-4102',
      eventId: 'evt-123',
      nested: {
        email: 'fake@example.com',
        queue: 'confirmation.requests',
      },
    });

    const parsed = JSON.parse(rawLog);
    expect(parsed.authorization).toBe('[REDACTED]');
    expect(parsed.cookie).toBe('[REDACTED]');
    expect(parsed.refreshToken).toBe('[REDACTED]');
    expect(parsed.jwtSecret).toBe('[REDACTED]');
    expect(parsed.name).toBe('[REDACTED]');
    expect(parsed.phoneMasked).toBe('[REDACTED]');
    expect(parsed.nested.email).toBe('[REDACTED]');
    expect(parsed.eventId).toBe('evt-123');
    expect(parsed.nested.queue).toBe('confirmation.requests');

    const hookPath = path.resolve(process.cwd(), 'src/hooks/use-demo-session.tsx');
    const hookSource = readFileSync(hookPath, 'utf8');
    expect(hookSource).not.toMatch(/localStorage|sessionStorage/);
  });
});
