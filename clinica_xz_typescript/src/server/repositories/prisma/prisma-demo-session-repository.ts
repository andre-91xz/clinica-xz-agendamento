import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { addDays, setHours, setMinutes, setSeconds, setMilliseconds, isWeekend } from 'date-fns';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import type {
  DemoSessionRecord,
  DemoSessionRepository,
  DemoSessionWithVisitor,
} from '@/application/ports/repositories';
import {
  DEMO_SESSION_SEED_CLIENTS,
  GLOBAL_SERVICES_SEED,
} from '@/domain/catalog/seed-services';

const CLINIC_TIMEZONE = 'America/Sao_Paulo';

function nextBusinessDaySlot(baseNow: Date, offsetBusinessDays: number, hour: number): Date {
  let cursor = toZonedTime(baseNow, CLINIC_TIMEZONE);
  let counted = 0;
  while (counted < offsetBusinessDays) {
    cursor = addDays(cursor, 1);
    if (!isWeekend(cursor)) {
      counted += 1;
    }
  }
  cursor = setHours(setMinutes(setSeconds(setMilliseconds(cursor, 0), 0), 0), hour);
  return fromZonedTime(cursor, CLINIC_TIMEZONE);
}

function mapSessionRecord(row: {
  id: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  seededAt: Date | null;
  createdAt: Date;
}): DemoSessionRecord {
  return {
    id: row.id,
    refreshTokenHash: row.refreshTokenHash,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    seededAt: row.seededAt,
    createdAt: row.createdAt,
  };
}

export class PrismaDemoSessionRepository implements DemoSessionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findActiveById(id: string, now: Date): Promise<DemoSessionWithVisitor | null> {
    const row = await this.prisma.demoSession.findFirst({
      where: {
        id,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      include: {
        clients: {
          where: { isVisitor: true },
          take: 1,
        },
      },
    });

    if (!row || row.clients.length === 0) {
      return null;
    }

    const visitor = row.clients[0];
    return {
      session: mapSessionRecord(row),
      visitor: {
        id: visitor.id,
        name: visitor.name,
        phoneMasked: visitor.phoneMasked,
        isVisitor: visitor.isVisitor,
      },
    };
  }

  async findByRefreshTokenHash(hash: string): Promise<DemoSessionRecord | null> {
    const row = await this.prisma.demoSession.findUnique({
      where: { refreshTokenHash: hash },
    });
    return row ? mapSessionRecord(row) : null;
  }

  async createAndSeedSession(input: {
    id: string;
    refreshTokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<DemoSessionWithVisitor> {
    return this.prisma.$transaction(async (tx) => {
      const services = [];
      for (const def of GLOBAL_SERVICES_SEED) {
        const svc = await tx.service.upsert({
          where: { slug: def.slug },
          update: {},
          create: {
            id: randomUUID(),
            slug: def.slug,
            name: def.name,
            durationMinutes: def.durationMinutes,
            priceCents: def.priceCents,
            active: true,
          },
        });
        services.push(svc);
      }

      const session = await tx.demoSession.create({
        data: {
          id: input.id,
          refreshTokenHash: input.refreshTokenHash,
          expiresAt: input.expiresAt,
          seededAt: input.now,
        },
      });

      const visitor = await tx.client.create({
        data: {
          id: randomUUID(),
          demoSessionId: session.id,
          name: DEMO_SESSION_SEED_CLIENTS.visitor.name,
          phoneMasked: DEMO_SESSION_SEED_CLIENTS.visitor.phoneMasked,
          isVisitor: true,
        },
      });

      const [clientA, clientB] = await Promise.all(
        DEMO_SESSION_SEED_CLIENTS.crmClients.map((client) =>
          tx.client.create({
            data: {
              id: randomUUID(),
              demoSessionId: session.id,
              name: client.name,
              phoneMasked: client.phoneMasked,
              isVisitor: false,
            },
          })
        )
      );

      const firstService = services[0];
      const secondService = services[1] ?? services[0];
      const thirdService = services[2] ?? services[0];

      const slot1Start = nextBusinessDaySlot(input.now, 1, 10);
      const slot2Start = nextBusinessDaySlot(input.now, 2, 14);
      const slot3Start = nextBusinessDaySlot(input.now, 3, 11);

      await tx.appointment.createMany({
        data: [
          {
            id: randomUUID(),
            demoSessionId: session.id,
            clientId: visitor.id,
            serviceId: firstService.id,
            startsAt: slot1Start,
            endsAt: new Date(slot1Start.getTime() + firstService.durationMinutes * 60_000),
            status: 'AGENDADO',
            version: 1,
          },
          {
            id: randomUUID(),
            demoSessionId: session.id,
            clientId: clientA.id,
            serviceId: secondService.id,
            startsAt: slot2Start,
            endsAt: new Date(slot2Start.getTime() + secondService.durationMinutes * 60_000),
            status: 'CONFIRMADO',
            version: 1,
          },
          {
            id: randomUUID(),
            demoSessionId: session.id,
            clientId: clientB.id,
            serviceId: thirdService.id,
            startsAt: slot3Start,
            endsAt: new Date(slot3Start.getTime() + thirdService.durationMinutes * 60_000),
            status: 'AGENDADO',
            version: 1,
          },
        ],
      });

      return {
        session: mapSessionRecord(session),
        visitor: {
          id: visitor.id,
          name: visitor.name,
          phoneMasked: visitor.phoneMasked,
          isVisitor: visitor.isVisitor,
        },
      };
    });
  }

  async rotateRefreshToken(input: {
    sessionId: string;
    expectedOldHash: string;
    newHash: string;
    now: Date;
  }): Promise<DemoSessionWithVisitor | null> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.demoSession.updateMany({
        where: {
          id: input.sessionId,
          refreshTokenHash: input.expectedOldHash,
          revokedAt: null,
          expiresAt: { gt: input.now },
        },
        data: {
          refreshTokenHash: input.newHash,
        },
      });

      if (updated.count !== 1) {
        return null;
      }

      const row = await tx.demoSession.findUnique({
        where: { id: input.sessionId },
        include: {
          clients: {
            where: { isVisitor: true },
            take: 1,
          },
        },
      });

      if (!row || row.clients.length === 0) {
        return null;
      }

      const visitor = row.clients[0];
      return {
        session: mapSessionRecord(row),
        visitor: {
          id: visitor.id,
          name: visitor.name,
          phoneMasked: visitor.phoneMasked,
          isVisitor: visitor.isVisitor,
        },
      };
    });
  }

  async revokeSession(sessionId: string, now: Date): Promise<void> {
    await this.prisma.demoSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
      },
    });
  }

  async deleteExpiredSessions(now: Date, batchSize: number): Promise<number> {
    const expired = await this.prisma.demoSession.findMany({
      where: {
        expiresAt: { lte: now },
      },
      select: { id: true },
      take: batchSize,
      orderBy: { expiresAt: 'asc' },
    });

    if (expired.length === 0) {
      return 0;
    }

    const result = await this.prisma.demoSession.deleteMany({
      where: {
        id: { in: expired.map((item) => item.id) },
      },
    });
    return result.count;
  }

  async deleteExpiredRateLimitCounters(now: Date, batchSize: number): Promise<number> {
    const expired = await this.prisma.rateLimitCounter.findMany({
      where: {
        expiresAt: { lte: now },
      },
      select: { keyHash: true, windowStart: true },
      take: batchSize,
      orderBy: { expiresAt: 'asc' },
    });

    if (expired.length === 0) {
      return 0;
    }

    let deleted = 0;
    for (const item of expired) {
      const res = await this.prisma.rateLimitCounter.deleteMany({
        where: {
          keyHash: item.keyHash,
          windowStart: item.windowStart,
        },
      });
      deleted += res.count;
    }
    return deleted;
  }
}
