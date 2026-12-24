import type { Clock, DemoSessionRepository, JwtProvider, TokenGenerator } from '@/application/ports/repositories';
import { JwtService } from '@/server/auth/jwt-service';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import { getPrismaClient } from '@/server/repositories/prisma/client';
import { PrismaDemoSessionRepository } from '@/server/repositories/prisma/prisma-demo-session-repository';

export interface AppContainer {
  sessionRepo: DemoSessionRepository;
  jwtProvider: JwtProvider;
  tokenGenerator: TokenGenerator;
  clock: Clock;
  appUrl: string;
  sessionTtlDays: number;
}

let testOverride: AppContainer | null = null;

export function setContainerForTests(container: AppContainer | null): void {
  testOverride = container;
}

export function getContainer(): AppContainer {
  if (testOverride) {
    return testOverride;
  }

  const secret = process.env.JWT_SECRET;
  const issuer = process.env.JWT_ISSUER ?? 'clinica-lumiere-demo';
  const audience = process.env.JWT_AUDIENCE ?? 'clinica-lumiere-web';
  const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
  const sessionTtlDays = Number(process.env.SESSION_TTL_DAYS ?? '7');

  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET environment variable must have at least 32 characters.');
  }

  return {
    sessionRepo: new PrismaDemoSessionRepository(getPrismaClient()),
    jwtProvider: new JwtService({ secret, issuer, audience }),
    tokenGenerator: new OpaqueTokenService(),
    clock: { now: () => new Date() },
    appUrl,
    sessionTtlDays: Number.isFinite(sessionTtlDays) && sessionTtlDays > 0 ? sessionTtlDays : 7,
  };
}
