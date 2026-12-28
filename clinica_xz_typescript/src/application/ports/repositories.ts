import type { AppointmentStatus } from '@/domain/appointments/appointment-entity';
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

export interface ServiceRecord {
  id: string;
  slug: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  active: boolean;
}

export interface AppointmentRecord {
  id: string;
  demoSessionId: string;
  clientId: string;
  clientName: string;
  clientPhoneMasked: string;
  clientIsVisitor: boolean;
  serviceId: string;
  serviceName: string;
  serviceDurationMinutes: number;
  servicePriceCents: number;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  version: number;
  asyncErrorVersion: number | null;
  asyncErrorAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OutboxEventRecord {
  id: string;
  demoSessionId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: Date;
  publishedAt: Date | null;
  lockedUntil: Date | null;
}

export interface AppointmentFilter {
  demoSessionId: string;
  clientId?: string;
  startsAtGte?: Date;
  startsAtLt?: Date;
  status?: AppointmentStatus;
  limit: number;
  offset: number;
}

export interface ClientRecord extends SessionClientSummary {
  demoSessionId: string;
  createdAt: Date;
  appointmentCount?: number;
}

export interface ClientRepository {
  listBySession(input: {
    demoSessionId: string;
    limit: number;
    offset: number;
  }): Promise<{ items: ClientRecord[]; total: number }>;
  findById(demoSessionId: string, clientId: string): Promise<ClientRecord | null>;
}

export interface ServiceRepository {
  listActive(): Promise<ServiceRecord[]>;
  findActiveById(id: string): Promise<ServiceRecord | null>;
}

export interface AppointmentRepository {
  findActiveIntervals(input: {
    demoSessionId: string;
    rangeStart: Date;
    rangeEnd: Date;
    excludeAppointmentId?: string;
  }): Promise<Array<{ startsAt: Date; endsAt: Date }>>;
  findById(demoSessionId: string, appointmentId: string): Promise<AppointmentRecord | null>;
  list(filter: AppointmentFilter): Promise<{ items: AppointmentRecord[]; total: number }>;
  createWithOutbox(input: {
    id: string;
    demoSessionId: string;
    clientId: string;
    serviceId: string;
    startsAt: Date;
    endsAt: Date;
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    };
    now: Date;
  }): Promise<AppointmentRecord>;
  updateStatusConditional(input: {
    demoSessionId: string;
    appointmentId: string;
    expectedVersion: number;
    expectedCurrentStatus: AppointmentStatus;
    nextStatus: AppointmentStatus;
    now: Date;
  }): Promise<AppointmentRecord | null>;
  rescheduleWithOptionalOutbox(input: {
    demoSessionId: string;
    appointmentId: string;
    expectedVersion: number;
    expectedCurrentStatus: AppointmentStatus;
    startsAt: Date;
    endsAt: Date;
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    } | null;
    now: Date;
  }): Promise<AppointmentRecord | null>;
  requestConfirmationWithOutbox(input: {
    demoSessionId: string;
    appointmentId: string;
    expectedVersion: number;
    expectedCurrentStatus: AppointmentStatus;
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    };
    now: Date;
  }): Promise<AppointmentRecord | null>;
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
  verifyAccessTokenIgnoringExpiration(token: string): Promise<{ demoSessionId: string } | null>;
}

export interface TokenGenerator {
  generateUuid(): string;
  generateRefreshToken(): string;
  generateCsrfToken(): string;
  hashToken(raw: string): string;
}

export interface ChatMessageRecord {
  id: string;
  demoSessionId: string;
  appointmentId: string;
  appointmentVersion: number;
  direction: 'CLINIC' | 'CLIENT';
  kind: 'CONFIRMATION_REQUEST' | 'CLIENT_REPLY' | 'CONFIRMATION_RESULT';
  body: string;
  idempotencyKey: string | null;
  createdAt: Date;
}

export interface ChatRepository {
  listByAppointment(
    demoSessionId: string,
    appointmentId: string
  ): Promise<ChatMessageRecord[]>;
  createClientReplyWithOutbox(input: {
    id: string;
    demoSessionId: string;
    appointmentId: string;
    appointmentVersion: number;
    body: string;
    idempotencyKey: string;
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    };
    now: Date;
  }): Promise<ChatMessageRecord>;
}

export interface RateLimitRepository {
  increment(input: { keyHash: string; windowStart: Date; expiresAt: Date }): Promise<number>;
}

export interface Clock {
  now(): Date;
}
