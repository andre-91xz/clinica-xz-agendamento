import { randomUUID } from 'node:crypto';
import type {
  DemoSessionRecord,
  DemoSessionRepository,
  DemoSessionWithVisitor,
  RateLimitRepository,
} from '@/application/ports/repositories';
import { DEMO_SESSION_SEED_CLIENTS } from '@/domain/catalog/seed-services';
import type { SessionClientSummary } from '@/domain/auth/authorization-context';

export interface InMemoryClientRow extends SessionClientSummary {
  demoSessionId: string;
}

export interface InMemoryAppointmentRow {
  id: string;
  demoSessionId: string;
  clientId: string;
  status: string;
}

export class InMemoryDemoSessionRepository implements DemoSessionRepository {
  sessions = new Map<string, DemoSessionRecord>();
  clients = new Map<string, InMemoryClientRow>();
  appointments = new Map<string, InMemoryAppointmentRow>();
  chatMessages = new Map<string, { id: string; demoSessionId: string }>();
  rateLimitCounters = new Map<string, { keyHash: string; windowStart: Date; expiresAt: Date }>();
  failOnSeed = false;

  async findActiveById(id: string, now: Date): Promise<DemoSessionWithVisitor | null> {
    const session = this.sessions.get(id);
    if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= now.getTime()) {
      return null;
    }
    const visitor = [...this.clients.values()].find(
      (c) => c.demoSessionId === id && c.isVisitor
    );
    if (!visitor) return null;
    return {
      session: { ...session },
      visitor: {
        id: visitor.id,
        name: visitor.name,
        phoneMasked: visitor.phoneMasked,
        isVisitor: visitor.isVisitor,
      },
    };
  }

  async findByRefreshTokenHash(hash: string): Promise<DemoSessionRecord | null> {
    const found = [...this.sessions.values()].find((s) => s.refreshTokenHash === hash);
    return found ? { ...found } : null;
  }

  async createAndSeedSession(input: {
    id: string;
    refreshTokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<DemoSessionWithVisitor> {
    // Transactional snapshot so seed failure rolls back session + clients + appointments.
    const sessionBackup = new Map(this.sessions);
    const clientsBackup = new Map(this.clients);
    const appointmentsBackup = new Map(this.appointments);

    try {
      const session: DemoSessionRecord = {
        id: input.id,
        refreshTokenHash: input.refreshTokenHash,
        expiresAt: input.expiresAt,
        revokedAt: null,
        seededAt: input.now,
        createdAt: input.now,
      };
      this.sessions.set(session.id, session);

      const visitor: InMemoryClientRow = {
        id: randomUUID(),
        demoSessionId: session.id,
        ...DEMO_SESSION_SEED_CLIENTS.visitor,
      };
      this.clients.set(visitor.id, visitor);

      if (this.failOnSeed) {
        throw new Error('Simulated seed failure');
      }

      const crmClients = DEMO_SESSION_SEED_CLIENTS.crmClients.map((def) => {
        const row: InMemoryClientRow = {
          id: randomUUID(),
          demoSessionId: session.id,
          ...def,
        };
        this.clients.set(row.id, row);
        return row;
      });

      this.appointments.set(randomUUID(), {
        id: randomUUID(),
        demoSessionId: session.id,
        clientId: visitor.id,
        status: 'AGENDADO',
      });
      this.appointments.set(randomUUID(), {
        id: randomUUID(),
        demoSessionId: session.id,
        clientId: crmClients[0].id,
        status: 'CONFIRMADO',
      });
      this.appointments.set(randomUUID(), {
        id: randomUUID(),
        demoSessionId: session.id,
        clientId: crmClients[1].id,
        status: 'AGENDADO',
      });

      return {
        session: { ...session },
        visitor: {
          id: visitor.id,
          name: visitor.name,
          phoneMasked: visitor.phoneMasked,
          isVisitor: visitor.isVisitor,
        },
      };
    } catch (error) {
      this.sessions = sessionBackup;
      this.clients = clientsBackup;
      this.appointments = appointmentsBackup;
      throw error;
    }
  }

  async rotateRefreshToken(input: {
    sessionId: string;
    expectedOldHash: string;
    newHash: string;
    now: Date;
  }): Promise<DemoSessionWithVisitor | null> {
    const session = this.sessions.get(input.sessionId);
    if (
      !session ||
      session.refreshTokenHash !== input.expectedOldHash ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= input.now.getTime()
    ) {
      return null;
    }
    session.refreshTokenHash = input.newHash;
    const visitor = [...this.clients.values()].find(
      (c) => c.demoSessionId === input.sessionId && c.isVisitor
    );
    if (!visitor) return null;
    return {
      session: { ...session },
      visitor: {
        id: visitor.id,
        name: visitor.name,
        phoneMasked: visitor.phoneMasked,
        isVisitor: visitor.isVisitor,
      },
    };
  }

  async revokeSession(sessionId: string, now: Date): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session && session.revokedAt === null) {
      session.revokedAt = now;
    }
  }

  async deleteExpiredSessions(now: Date, batchSize: number): Promise<number> {
    const expiredIds = [...this.sessions.values()]
      .filter((s) => s.expiresAt.getTime() <= now.getTime())
      .slice(0, batchSize)
      .map((s) => s.id);

    for (const id of expiredIds) {
      this.sessions.delete(id);
      for (const [cid, client] of this.clients.entries()) {
        if (client.demoSessionId === id) this.clients.delete(cid);
      }
      for (const [aid, appt] of this.appointments.entries()) {
        if (appt.demoSessionId === id) this.appointments.delete(aid);
      }
      for (const [mid, msg] of this.chatMessages.entries()) {
        if (msg.demoSessionId === id) this.chatMessages.delete(mid);
      }
    }
    return expiredIds.length;
  }

  async deleteExpiredRateLimitCounters(now: Date, batchSize: number): Promise<number> {
    const expiredKeys = [...this.rateLimitCounters.entries()]
      .filter(([, row]) => row.expiresAt.getTime() <= now.getTime())
      .slice(0, batchSize)
      .map(([key]) => key);

    for (const key of expiredKeys) {
      this.rateLimitCounters.delete(key);
    }
    return expiredKeys.length;
  }
}

export class InMemoryRateLimitRepository implements RateLimitRepository {
  counts = new Map<string, { count: number; expiresAt: Date }>();
  failNext = false;

  async increment(input: {
    keyHash: string;
    windowStart: Date;
    expiresAt: Date;
  }): Promise<number> {
    if (this.failNext) {
      throw new Error('Simulated rate limit DB outage');
    }
    const key = `${input.keyHash}:${input.windowStart.toISOString()}`;
    const existing = this.counts.get(key);
    if (!existing) {
      this.counts.set(key, { count: 1, expiresAt: input.expiresAt });
      return 1;
    }
    existing.count += 1;
    return existing.count;
  }
}
