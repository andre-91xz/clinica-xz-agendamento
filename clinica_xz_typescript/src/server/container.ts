import type {
  AppointmentRepository,
  ChatRepository,
  ClientRepository,
  Clock,
  DemoSessionRepository,
  JwtProvider,
  RateLimitRepository,
  ServiceRepository,
  TokenGenerator,
} from '@/application/ports/repositories';
import { JwtService } from '@/server/auth/jwt-service';
import { OpaqueTokenService } from '@/server/auth/opaque-token-service';
import { getPrismaClient } from '@/server/repositories/prisma/client';
import { PrismaAppointmentRepository } from '@/server/repositories/prisma/prisma-appointment-repository';
import { PrismaChatRepository } from '@/server/repositories/prisma/prisma-chat-repository';
import { PrismaClientRepository } from '@/server/repositories/prisma/prisma-client-repository';
import { PrismaDemoSessionRepository } from '@/server/repositories/prisma/prisma-demo-session-repository';
import { PrismaRateLimitRepository } from '@/server/repositories/prisma/prisma-rate-limit-repository';
import { PrismaServiceRepository } from '@/server/repositories/prisma/prisma-service-repository';
import { RateLimitService } from '@/server/security/rate-limit-service';
import { resolveConfiguredProxyHops } from '@/server/security/trusted-ip';

export interface AppContainer {
  sessionRepo: DemoSessionRepository;
  clientRepo: ClientRepository;
  serviceRepo: ServiceRepository;
  appointmentRepo: AppointmentRepository;
  chatRepo: ChatRepository;
  rateLimitRepo: RateLimitRepository;
  rateLimitService: RateLimitService;
  jwtProvider: JwtProvider;
  tokenGenerator: TokenGenerator;
  clock: Clock;
  appUrl: string;
  sessionTtlDays: number;
  trustedProxyHops: number;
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

  const prisma = getPrismaClient();
  const clock: Clock = { now: () => new Date() };
  const rateLimitRepo = new PrismaRateLimitRepository(prisma);

  return {
    sessionRepo: new PrismaDemoSessionRepository(prisma),
    clientRepo: new PrismaClientRepository(prisma),
    serviceRepo: new PrismaServiceRepository(prisma),
    appointmentRepo: new PrismaAppointmentRepository(prisma),
    chatRepo: new PrismaChatRepository(prisma),
    rateLimitRepo,
    rateLimitService: new RateLimitService(rateLimitRepo, clock),
    jwtProvider: new JwtService({ secret, issuer, audience }),
    tokenGenerator: new OpaqueTokenService(),
    clock,
    appUrl,
    sessionTtlDays: Number.isFinite(sessionTtlDays) && sessionTtlDays > 0 ? sessionTtlDays : 7,
    trustedProxyHops: resolveConfiguredProxyHops(),
  };
}
