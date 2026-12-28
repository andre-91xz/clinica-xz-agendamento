import { randomUUID } from 'node:crypto';
import type {
  AppointmentFilter,
  AppointmentRecord,
  AppointmentRepository,
  ChatMessageRecord,
  ChatRepository,
  ClientRecord,
  ClientRepository,
  DemoSessionRecord,
  DemoSessionRepository,
  DemoSessionWithVisitor,
  OutboxEventRecord,
  RateLimitRepository,
  ServiceRecord,
  ServiceRepository,
} from '@/application/ports/repositories';
import { DEMO_SESSION_SEED_CLIENTS, GLOBAL_SERVICES_SEED } from '@/domain/catalog/seed-services';
import { ConflictError } from '@/domain/auth/errors';
import type { SessionClientSummary } from '@/domain/auth/authorization-context';

export interface InMemoryClientRow extends SessionClientSummary {
  demoSessionId: string;
}

export class InMemoryClientRepository implements ClientRepository {
  constructor(
    private readonly clients: Map<string, InMemoryClientRow>,
    private readonly appointments?: Map<string, AppointmentRecord>
  ) {}

  private countAppointments(demoSessionId: string, clientId: string): number {
    if (!this.appointments) return 0;
    let total = 0;
    for (const appt of this.appointments.values()) {
      if (appt.demoSessionId === demoSessionId && appt.clientId === clientId) {
        total += 1;
      }
    }
    return total;
  }

  async listBySession(input: {
    demoSessionId: string;
    limit: number;
    offset: number;
  }): Promise<{ items: ClientRecord[]; total: number }> {
    const matched = [...this.clients.values()]
      .filter((c) => c.demoSessionId === input.demoSessionId)
      .sort((a, b) => Number(b.isVisitor) - Number(a.isVisitor) || a.name.localeCompare(b.name));

    return {
      items: matched
        .slice(input.offset, input.offset + input.limit)
        .map((c) => ({
          ...c,
          createdAt: new Date('2026-12-24T13:00:00.000Z'),
          appointmentCount: this.countAppointments(input.demoSessionId, c.id),
        })),
      total: matched.length,
    };
  }

  async findById(demoSessionId: string, clientId: string): Promise<ClientRecord | null> {
    const found = this.clients.get(clientId);
    if (!found || found.demoSessionId !== demoSessionId) return null;
    return {
      ...found,
      createdAt: new Date('2026-12-24T13:00:00.000Z'),
      appointmentCount: this.countAppointments(demoSessionId, found.id),
    };
  }
}

export class InMemoryServiceRepository implements ServiceRepository {
  services: ServiceRecord[] = GLOBAL_SERVICES_SEED.map((def, idx) => ({
    id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
    slug: def.slug,
    name: def.name,
    durationMinutes: def.durationMinutes,
    priceCents: def.priceCents,
    active: true,
  }));

  async listActive(): Promise<ServiceRecord[]> {
    return this.services.filter((s) => s.active).map((s) => ({ ...s }));
  }

  async findActiveById(id: string): Promise<ServiceRecord | null> {
    const found = this.services.find((s) => s.id === id && s.active);
    return found ? { ...found } : null;
  }
}

export class InMemoryAppointmentRepository implements AppointmentRepository {
  appointments = new Map<string, AppointmentRecord>();
  outboxEvents = new Map<string, OutboxEventRecord>();
  failNextOutbox = false;

  constructor(
    private readonly clients: Map<string, InMemoryClientRow>,
    private readonly serviceRepo: InMemoryServiceRepository
  ) {}

  async findActiveIntervals(input: {
    demoSessionId: string;
    rangeStart: Date;
    rangeEnd: Date;
    excludeAppointmentId?: string;
  }): Promise<Array<{ startsAt: Date; endsAt: Date }>> {
    return [...this.appointments.values()]
      .filter(
        (appt) =>
          appt.demoSessionId === input.demoSessionId &&
          appt.status !== 'CANCELADO' &&
          appt.id !== input.excludeAppointmentId &&
          appt.startsAt.getTime() < input.rangeEnd.getTime() &&
          appt.endsAt.getTime() > input.rangeStart.getTime()
      )
      .map((appt) => ({ startsAt: appt.startsAt, endsAt: appt.endsAt }));
  }

  async findById(
    demoSessionId: string,
    appointmentId: string
  ): Promise<AppointmentRecord | null> {
    const row = this.appointments.get(appointmentId);
    if (!row || row.demoSessionId !== demoSessionId) return null;
    return { ...row };
  }

  async list(
    filter: AppointmentFilter
  ): Promise<{ items: AppointmentRecord[]; total: number }> {
    const matched = [...this.appointments.values()]
      .filter((appt) => {
        if (appt.demoSessionId !== filter.demoSessionId) return false;
        if (filter.clientId && appt.clientId !== filter.clientId) return false;
        if (filter.status && appt.status !== filter.status) return false;
        if (filter.startsAtGte && appt.startsAt.getTime() < filter.startsAtGte.getTime()) {
          return false;
        }
        if (filter.startsAtLt && appt.startsAt.getTime() >= filter.startsAtLt.getTime()) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

    return {
      items: matched
        .slice(filter.offset, filter.offset + filter.limit)
        .map((appt) => ({ ...appt })),
      total: matched.length,
    };
  }

  private hasOverlap(
    demoSessionId: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string
  ): boolean {
    return [...this.appointments.values()].some(
      (appt) =>
        appt.demoSessionId === demoSessionId &&
        appt.status !== 'CANCELADO' &&
        appt.id !== excludeId &&
        startsAt.getTime() < appt.endsAt.getTime() &&
        endsAt.getTime() > appt.startsAt.getTime()
    );
  }

  async createWithOutbox(input: {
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
  }): Promise<AppointmentRecord> {
    if (this.hasOverlap(input.demoSessionId, input.startsAt, input.endsAt)) {
      throw new ConflictError(
        'Este horário acabou de ser ocupado. Por favor, escolha outro horário disponível.'
      );
    }

    const client = this.clients.get(input.clientId);
    const service = await this.serviceRepo.findActiveById(input.serviceId);
    if (!client || client.demoSessionId !== input.demoSessionId || !service) {
      throw new Error('Invalid client or service for in-memory appointment creation.');
    }

    // Re-check synchronously after await to mirror PostgreSQL btree_gist atomic exclusion
    if (this.hasOverlap(input.demoSessionId, input.startsAt, input.endsAt)) {
      throw new ConflictError(
        'Este horário acabou de ser ocupado. Por favor, escolha outro horário disponível.'
      );
    }

    const apptBackup = new Map(this.appointments);
    const outboxBackup = new Map(this.outboxEvents);

    try {
      const record: AppointmentRecord = {
        id: input.id,
        demoSessionId: input.demoSessionId,
        clientId: input.clientId,
        clientName: client.name,
        clientPhoneMasked: client.phoneMasked,
        clientIsVisitor: client.isVisitor,
        serviceId: input.serviceId,
        serviceName: service.name,
        serviceDurationMinutes: service.durationMinutes,
        servicePriceCents: service.priceCents,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        status: 'AGENDADO',
        version: 1,
        asyncErrorVersion: null,
        asyncErrorAt: null,
        createdAt: input.now,
        updatedAt: input.now,
      };
      this.appointments.set(record.id, record);

      if (this.failNextOutbox) {
        this.failNextOutbox = false;
        throw new Error('Simulated outbox write failure');
      }

      this.outboxEvents.set(input.outboxEvent.id, {
        id: input.outboxEvent.id,
        demoSessionId: input.demoSessionId,
        type: input.outboxEvent.type,
        payload: input.outboxEvent.payload,
        createdAt: input.now,
        publishedAt: null,
        lockedUntil: null,
      });

      return { ...record };
    } catch (err) {
      this.appointments = apptBackup;
      this.outboxEvents = outboxBackup;
      throw err;
    }
  }

  async updateStatusConditional(input: {
    demoSessionId: string;
    appointmentId: string;
    expectedVersion: number;
    expectedCurrentStatus: AppointmentRecord['status'];
    nextStatus: AppointmentRecord['status'];
    now: Date;
  }): Promise<AppointmentRecord | null> {
    const existing = this.appointments.get(input.appointmentId);
    if (
      !existing ||
      existing.demoSessionId !== input.demoSessionId ||
      existing.version !== input.expectedVersion ||
      existing.status !== input.expectedCurrentStatus
    ) {
      return null;
    }
    const updated: AppointmentRecord = {
      ...existing,
      status: input.nextStatus,
      version: existing.version + 1,
      updatedAt: input.now,
    };
    this.appointments.set(updated.id, updated);
    return { ...updated };
  }

  async rescheduleWithOptionalOutbox(input: {
    demoSessionId: string;
    appointmentId: string;
    expectedVersion: number;
    expectedCurrentStatus: AppointmentRecord['status'];
    startsAt: Date;
    endsAt: Date;
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    } | null;
    now: Date;
  }): Promise<AppointmentRecord | null> {
    const existing = this.appointments.get(input.appointmentId);
    if (
      !existing ||
      existing.demoSessionId !== input.demoSessionId ||
      existing.version !== input.expectedVersion ||
      existing.status !== input.expectedCurrentStatus
    ) {
      return null;
    }
    if (this.hasOverlap(input.demoSessionId, input.startsAt, input.endsAt, input.appointmentId)) {
      throw new ConflictError(
        'Este horário acabou de ser ocupado. Por favor, escolha outro horário disponível.'
      );
    }

    const updated: AppointmentRecord = {
      ...existing,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      status: 'AGENDADO',
      version: existing.version + 1,
      asyncErrorAt: null,
      asyncErrorVersion: null,
      updatedAt: input.now,
    };
    this.appointments.set(updated.id, updated);
    if (input.outboxEvent) {
      this.outboxEvents.set(input.outboxEvent.id, {
        id: input.outboxEvent.id,
        demoSessionId: input.demoSessionId,
        type: input.outboxEvent.type,
        payload: input.outboxEvent.payload,
        createdAt: input.now,
        publishedAt: null,
        lockedUntil: null,
      });
    }
    return { ...updated };
  }

  async requestConfirmationWithOutbox(input: {
    demoSessionId: string;
    appointmentId: string;
    expectedVersion: number;
    expectedCurrentStatus: AppointmentRecord['status'];
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    };
    now: Date;
  }): Promise<AppointmentRecord | null> {
    const existing = this.appointments.get(input.appointmentId);
    if (
      !existing ||
      existing.demoSessionId !== input.demoSessionId ||
      existing.version !== input.expectedVersion ||
      existing.status !== input.expectedCurrentStatus
    ) {
      return null;
    }
    const updated: AppointmentRecord = {
      ...existing,
      status: 'AGENDADO',
      version: existing.version + 1,
      asyncErrorAt: null,
      asyncErrorVersion: null,
      updatedAt: input.now,
    };
    this.appointments.set(updated.id, updated);
    this.outboxEvents.set(input.outboxEvent.id, {
      id: input.outboxEvent.id,
      demoSessionId: input.demoSessionId,
      type: input.outboxEvent.type,
      payload: input.outboxEvent.payload,
      createdAt: input.now,
      publishedAt: null,
      lockedUntil: null,
    });
    return { ...updated };
  }
}

export class InMemoryDemoSessionRepository implements DemoSessionRepository {
  sessions = new Map<string, DemoSessionRecord>();
  clients = new Map<string, InMemoryClientRow>();
  appointments = new Map<string, { id: string; demoSessionId: string; clientId: string; status: string }>();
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

export class InMemoryChatRepository implements ChatRepository {
  messages = new Map<string, ChatMessageRecord>();

  constructor(
    private readonly outboxEvents: Map<string, OutboxEventRecord>,
    private readonly appointments?: Map<string, AppointmentRecord>
  ) {}

  async listByAppointment(
    demoSessionId: string,
    appointmentId: string
  ): Promise<ChatMessageRecord[]> {
    return [...this.messages.values()]
      .filter((m) => m.demoSessionId === demoSessionId && m.appointmentId === appointmentId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((m) => ({ ...m }));
  }

  async createClientReplyWithOutbox(input: {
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
  }): Promise<ChatMessageRecord> {
    if (this.appointments) {
      const appt = this.appointments.get(input.appointmentId);
      if (
        !appt ||
        appt.demoSessionId !== input.demoSessionId ||
        appt.version !== input.appointmentVersion ||
        appt.status !== 'AGUARDANDO_CONFIRMACAO'
      ) {
        throw new ConflictError(
          'Esta solicitação de confirmação foi alterada ou já foi encerrada. Atualize a conversa.'
        );
      }
    }

    const duplicateKey = [...this.messages.values()].some(
      (m) =>
        m.demoSessionId === input.demoSessionId &&
        m.appointmentId === input.appointmentId &&
        m.idempotencyKey === input.idempotencyKey
    );
    const duplicateVersionReply = [...this.messages.values()].some(
      (m) =>
        m.demoSessionId === input.demoSessionId &&
        m.appointmentId === input.appointmentId &&
        m.appointmentVersion === input.appointmentVersion &&
        m.direction === 'CLIENT'
    );
    if (duplicateKey || duplicateVersionReply) {
      throw new ConflictError(
        'Já existe uma resposta registrada para esta confirmação. Aguarde o processamento.'
      );
    }

    const record: ChatMessageRecord = {
      id: input.id,
      demoSessionId: input.demoSessionId,
      appointmentId: input.appointmentId,
      appointmentVersion: input.appointmentVersion,
      direction: 'CLIENT',
      kind: 'CLIENT_REPLY',
      body: input.body,
      idempotencyKey: input.idempotencyKey,
      createdAt: input.now,
    };
    this.messages.set(record.id, record);
    this.outboxEvents.set(input.outboxEvent.id, {
      id: input.outboxEvent.id,
      demoSessionId: input.demoSessionId,
      type: input.outboxEvent.type,
      payload: input.outboxEvent.payload,
      createdAt: input.now,
      publishedAt: null,
      lockedUntil: null,
    });
    return { ...record };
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
