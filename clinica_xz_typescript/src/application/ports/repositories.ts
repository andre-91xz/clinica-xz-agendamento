import type { SessionClientSummary } from '@/domain/auth/authorization-context';

export interface DemoSessionRecord {
  id: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  seededAt: Date | null;
  createdAt: Date;
}

export interface DemoSessionWithVisitor {
  session: DemoSessionRecord;
  visitor: SessionClientSummary;
}

export interface DemoSessionRepository {
  findActiveById(id: string, now: Date): Promise<DemoSessionWithVisitor | null>;
  findByRefreshTokenHash(hash: string): Promise<DemoSessionRecord | null>;
  createAndSeedSession(input: {
    id: string;
    refreshTokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<DemoSessionWithVisitor>;
  rotateRefreshToken(input: {
    sessionId: string;
    expectedOldHash: string;
    newHash: string;
    now: Date;
  }): Promise<DemoSessionWithVisitor | null>;
  revokeSession(sessionId: string, now: Date): Promise<void>;
  deleteExpiredSessions(now: Date, batchSize: number): Promise<number>;
  deleteExpiredRateLimitCounters(now: Date, batchSize: number): Promise<number>;
}

export interface JwtProvider {
  signAccessToken(demoSessionId: string, now?: Date): Promise<{ token: string; expiresAt: Date }>;
  verifyAccessToken(token: string, now?: Date): Promise<{ demoSessionId: string } | null>;
}

export interface TokenGenerator {
  generateUuid(): string;
  generateRefreshToken(): string;
  generateCsrfToken(): string;
  hashToken(raw: string): string;
}

export interface RateLimitRepository {
  increment(input: { keyHash: string; windowStart: Date; expiresAt: Date }): Promise<number>;
}

export interface Clock {
  now(): Date;
}
