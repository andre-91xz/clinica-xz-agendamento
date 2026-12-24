import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  AppointmentFilter,
  AppointmentRecord,
  AppointmentRepository,
} from '@/application/ports/repositories';
import { ConflictError } from '@/domain/auth/errors';

function mapAppointment(row: {
  id: string;
  demoSessionId: string;
  clientId: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentRecord['status'];
  version: number;
  asyncErrorVersion: number | null;
  asyncErrorAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  client: { name: string; phoneMasked: string; isVisitor: boolean };
  service: { name: string; durationMinutes: number; priceCents: number };
}): AppointmentRecord {
  return {
    id: row.id,
    demoSessionId: row.demoSessionId,
    clientId: row.clientId,
    clientName: row.client.name,
    clientPhoneMasked: row.client.phoneMasked,
    clientIsVisitor: row.client.isVisitor,
    serviceId: row.serviceId,
    serviceName: row.service.name,
    serviceDurationMinutes: row.service.durationMinutes,
    servicePriceCents: row.service.priceCents,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    status: row.status,
    version: row.version,
    asyncErrorVersion: row.asyncErrorVersion,
    asyncErrorAt: row.asyncErrorAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isExclusionViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = error.meta as { code?: string; message?: string } | undefined;
    if (meta?.code === '23P01') return true;
    if (typeof error.message === 'string' && error.message.includes('23P01')) return true;
    if (typeof error.message === 'string' && error.message.includes('appointments_no_overlap_per_session')) {
      return true;
    }
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    if (typeof error.message === 'string' && error.message.includes('23P01')) return true;
    if (typeof error.message === 'string' && error.message.includes('appointments_no_overlap_per_session')) {
      return true;
    }
  }
  return false;
}

export class PrismaAppointmentRepository implements AppointmentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findActiveIntervals(input: {
    demoSessionId: string;
    rangeStart: Date;
    rangeEnd: Date;
    excludeAppointmentId?: string;
  }): Promise<Array<{ startsAt: Date; endsAt: Date }>> {
    const rows = await this.prisma.appointment.findMany({
      where: {
        demoSessionId: input.demoSessionId,
        status: { not: 'CANCELADO' },
        startsAt: { lt: input.rangeEnd },
        endsAt: { gt: input.rangeStart },
        ...(input.excludeAppointmentId ? { id: { not: input.excludeAppointmentId } } : {}),
      },
      select: { startsAt: true, endsAt: true },
    });
    return rows;
  }

  async findById(
    demoSessionId: string,
    appointmentId: string
  ): Promise<AppointmentRecord | null> {
    const row = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, demoSessionId },
      include: {
        client: { select: { name: true, phoneMasked: true, isVisitor: true } },
        service: { select: { name: true, durationMinutes: true, priceCents: true } },
      },
    });
    return row ? mapAppointment(row) : null;
  }

  async list(
    filter: AppointmentFilter
  ): Promise<{ items: AppointmentRecord[]; total: number }> {
    const where: Prisma.AppointmentWhereInput = {
      demoSessionId: filter.demoSessionId,
      ...(filter.clientId ? { clientId: filter.clientId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.startsAtGte || filter.startsAtLt
        ? {
            startsAt: {
              ...(filter.startsAtGte ? { gte: filter.startsAtGte } : {}),
              ...(filter.startsAtLt ? { lt: filter.startsAtLt } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        include: {
          client: { select: { name: true, phoneMasked: true, isVisitor: true } },
          service: { select: { name: true, durationMinutes: true, priceCents: true } },
        },
        orderBy: { startsAt: 'asc' },
        take: filter.limit,
        skip: filter.offset,
      }),
      this.prisma.appointment.count({ where }),
    ]);

    return {
      items: rows.map(mapAppointment),
      total,
    };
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
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.appointment.create({
          data: {
            id: input.id,
            demoSessionId: input.demoSessionId,
            clientId: input.clientId,
            serviceId: input.serviceId,
            startsAt: input.startsAt,
            endsAt: input.endsAt,
            status: 'AGENDADO',
            version: 1,
          },
          include: {
            client: { select: { name: true, phoneMasked: true, isVisitor: true } },
            service: { select: { name: true, durationMinutes: true, priceCents: true } },
          },
        });

        await tx.outboxEvent.create({
          data: {
            id: input.outboxEvent.id,
            demoSessionId: input.demoSessionId,
            type: input.outboxEvent.type,
            payload: input.outboxEvent.payload as Prisma.InputJsonValue,
          },
        });

        return mapAppointment(created);
      });
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw new ConflictError(
          'Este horário acabou de ser ocupado. Por favor, escolha outro horário disponível.'
        );
      }
      throw error;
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
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: {
          id: input.appointmentId,
          demoSessionId: input.demoSessionId,
          version: input.expectedVersion,
          status: input.expectedCurrentStatus,
        },
        data: {
          status: input.nextStatus,
          version: { increment: 1 },
          updatedAt: input.now,
        },
      });
      if (updated.count !== 1) return null;

      const row = await tx.appointment.findFirst({
        where: { id: input.appointmentId, demoSessionId: input.demoSessionId },
        include: {
          client: { select: { name: true, phoneMasked: true, isVisitor: true } },
          service: { select: { name: true, durationMinutes: true, priceCents: true } },
        },
      });
      return row ? mapAppointment(row) : null;
    });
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
    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.appointment.updateMany({
          where: {
            id: input.appointmentId,
            demoSessionId: input.demoSessionId,
            version: input.expectedVersion,
            status: input.expectedCurrentStatus,
          },
          data: {
            startsAt: input.startsAt,
            endsAt: input.endsAt,
            status: 'AGENDADO',
            version: { increment: 1 },
            asyncErrorAt: null,
            asyncErrorVersion: null,
            updatedAt: input.now,
          },
        });
        if (updated.count !== 1) return null;

        if (input.outboxEvent) {
          await tx.outboxEvent.create({
            data: {
              id: input.outboxEvent.id,
              demoSessionId: input.demoSessionId,
              type: input.outboxEvent.type,
              payload: input.outboxEvent.payload as Prisma.InputJsonValue,
            },
          });
        }

        const row = await tx.appointment.findFirst({
          where: { id: input.appointmentId, demoSessionId: input.demoSessionId },
          include: {
            client: { select: { name: true, phoneMasked: true, isVisitor: true } },
            service: { select: { name: true, durationMinutes: true, priceCents: true } },
          },
        });
        return row ? mapAppointment(row) : null;
      });
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw new ConflictError(
          'Este horário acabou de ser ocupado. Por favor, escolha outro horário disponível.'
        );
      }
      throw error;
    }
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
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: {
          id: input.appointmentId,
          demoSessionId: input.demoSessionId,
          version: input.expectedVersion,
          status: input.expectedCurrentStatus,
        },
        data: {
          status: 'AGENDADO',
          version: { increment: 1 },
          asyncErrorAt: null,
          asyncErrorVersion: null,
          updatedAt: input.now,
        },
      });
      if (updated.count !== 1) return null;

      await tx.outboxEvent.create({
        data: {
          id: input.outboxEvent.id,
          demoSessionId: input.demoSessionId,
          type: input.outboxEvent.type,
          payload: input.outboxEvent.payload as Prisma.InputJsonValue,
        },
      });

      const row = await tx.appointment.findFirst({
        where: { id: input.appointmentId, demoSessionId: input.demoSessionId },
        include: {
          client: { select: { name: true, phoneMasked: true, isVisitor: true } },
          service: { select: { name: true, durationMinutes: true, priceCents: true } },
        },
      });
      return row ? mapAppointment(row) : null;
    });
  }
}
