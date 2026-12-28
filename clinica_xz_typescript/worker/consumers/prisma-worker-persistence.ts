import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { formatInTimeZone } from 'date-fns-tz';
import type {
  ConfirmationRequestEvent,
  WhatsappReplyReceivedEvent,
} from '../../src/messaging/contracts';
import type { ConsumerProcessOutcome, WorkerPersistence } from './types';

const CLINIC_TIMEZONE = 'America/Sao_Paulo';

function isErrorCode(error: unknown, code: string): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002' && code === '23505') return true;
    if (error.code === 'P2003' && code === '23503') return true;
    const meta = error.meta as { code?: string } | undefined;
    if (meta?.code === code) return true;
  }
  return false;
}

export class PrismaWorkerPersistence implements WorkerPersistence {
  constructor(private readonly prisma: PrismaClient) {}

  async processConfirmationRequest(
    consumer: string,
    event: ConfirmationRequestEvent,
    now: Date
  ): Promise<ConsumerProcessOutcome> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Verify session & appointment exist BEFORE inserting processed_events (prevents FK 23503 retries after cleanup)
        const appt = await tx.appointment.findFirst({
          where: {
            id: event.appointmentId,
            demoSessionId: event.demoSessionId,
          },
          include: {
            client: { select: { name: true, isVisitor: true } },
            service: { select: { name: true } },
          },
        });
        if (!appt) {
          return 'discarded_missing_session';
        }

        await tx.processedEvent.create({
          data: {
            consumer,
            eventId: event.eventId,
            demoSessionId: event.demoSessionId,
            processedAt: now,
          },
        });

        if (appt.version !== event.appointmentVersion || appt.status !== 'AGENDADO') {
          return 'discarded_stale_or_invalid_state';
        }

        const updated = await tx.appointment.updateMany({
          where: {
            id: appt.id,
            demoSessionId: event.demoSessionId,
            version: event.appointmentVersion,
            status: 'AGENDADO',
          },
          data: {
            status: 'AGUARDANDO_CONFIRMACAO',
            updatedAt: now,
          },
        });
        if (updated.count !== 1) {
          return 'discarded_stale_or_invalid_state';
        }

        const dateLabel = formatInTimeZone(appt.startsAt, CLINIC_TIMEZONE, 'dd/MM');
        const timeLabel = formatInTimeZone(appt.startsAt, CLINIC_TIMEZONE, "HH'h'mm");
        const firstName = appt.client.name.split(' ')[0] ?? 'Visitante';

        await tx.chatMessage.create({
          data: {
            id: randomUUID(),
            demoSessionId: event.demoSessionId,
            appointmentId: appt.id,
            appointmentVersion: event.appointmentVersion,
            direction: 'CLINIC',
            kind: 'CONFIRMATION_REQUEST',
            body: `Olá, ${firstName}! Seu horário de ${appt.service.name} está marcado para ${dateLabel} às ${timeLabel}. Confirma sua presença?`,
            createdAt: now,
          },
        });

        return 'processed';
      });
    } catch (error) {
      if (isErrorCode(error, '23505')) return 'duplicate';
      if (isErrorCode(error, '23503')) return 'discarded_missing_session';
      throw error;
    }
  }

  async processConfirmationReply(
    consumer: string,
    event: WhatsappReplyReceivedEvent,
    now: Date
  ): Promise<ConsumerProcessOutcome> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const appt = await tx.appointment.findFirst({
          where: {
            id: event.appointmentId,
            demoSessionId: event.demoSessionId,
          },
        });
        if (!appt) {
          return 'discarded_missing_session';
        }

        await tx.processedEvent.create({
          data: {
            consumer,
            eventId: event.eventId,
            demoSessionId: event.demoSessionId,
            processedAt: now,
          },
        });

        if (
          appt.version !== event.appointmentVersion ||
          appt.status !== 'AGUARDANDO_CONFIRMACAO'
        ) {
          return 'discarded_stale_or_invalid_state';
        }

        const nextStatus = event.reply === 'CONFIRMAR' ? 'CONFIRMADO' : 'CANCELADO';
        const updated = await tx.appointment.updateMany({
          where: {
            id: appt.id,
            demoSessionId: event.demoSessionId,
            version: event.appointmentVersion,
            status: 'AGUARDANDO_CONFIRMACAO',
          },
          data: {
            status: nextStatus,
            asyncErrorAt: null,
            asyncErrorVersion: null,
            updatedAt: now,
          },
        });
        if (updated.count !== 1) {
          return 'discarded_stale_or_invalid_state';
        }

        await tx.chatMessage.create({
          data: {
            id: randomUUID(),
            demoSessionId: event.demoSessionId,
            appointmentId: appt.id,
            appointmentVersion: event.appointmentVersion,
            direction: 'CLINIC',
            kind: 'CONFIRMATION_RESULT',
            body:
              event.reply === 'CONFIRMAR'
                ? 'Agendamento confirmado. Até breve!'
                : 'Agendamento cancelado.',
            createdAt: now,
          },
        });

        return 'processed';
      });
    } catch (error) {
      if (isErrorCode(error, '23505')) return 'duplicate';
      if (isErrorCode(error, '23503')) return 'discarded_missing_session';
      throw error;
    }
  }

  async recordAsyncError(input: {
    demoSessionId: string;
    appointmentId: string;
    appointmentVersion: number;
    now: Date;
  }): Promise<void> {
    await this.prisma.appointment.updateMany({
      where: {
        id: input.appointmentId,
        demoSessionId: input.demoSessionId,
        version: input.appointmentVersion,
      },
      data: {
        asyncErrorVersion: input.appointmentVersion,
        asyncErrorAt: input.now,
      },
    });
  }
}
