import type {
  AppointmentRecord,
  AppointmentRepository,
  Clock,
  TokenGenerator,
} from '@/application/ports/repositories';
import { canRescheduleAppointment } from '@/domain/appointments/appointment-entity';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import {
  ConflictError,
  ResourceNotFoundError,
  ValidationError,
} from '@/domain/auth/errors';
import { isSlotWithinBusinessHours } from '@/domain/availability/availability-calculator';
import { AppointmentPolicy } from '@/domain/policies/appointment-policy';

export class RescheduleAppointmentUseCase {
  constructor(
    private readonly appointmentRepo: AppointmentRepository,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    appointmentId: string;
    expectedVersion: number;
    startsAtIso: string;
  }): Promise<AppointmentRecord> {
    const now = this.clock.now();
    const startsAt = new Date(input.startsAtIso);
    if (Number.isNaN(startsAt.getTime())) {
      throw new ValidationError('Novo horário inválido.');
    }

    const existing = await this.appointmentRepo.findById(
      input.ctx.demoSessionId,
      input.appointmentId
    );
    if (!existing || !AppointmentPolicy.canManage(input.ctx, existing)) {
      throw new ResourceNotFoundError('Agendamento não encontrado.');
    }

    if (existing.version !== input.expectedVersion) {
      throw new ConflictError(
        'Este agendamento foi alterado em outra aba. Atualize a tela e tente novamente.'
      );
    }

    if (!canRescheduleAppointment(existing.status)) {
      throw new ConflictError('Apenas agendamentos ativos podem ser remarcados.');
    }

    if (!isSlotWithinBusinessHours(startsAt, existing.serviceDurationMinutes, now)) {
      throw new ValidationError(
        'Escolha um horário útil (segunda a sexta, 09h às 18h) dentro dos próximos 30 dias.'
      );
    }

    const endsAt = new Date(startsAt.getTime() + existing.serviceDurationMinutes * 60_000);
    const overlapping = await this.appointmentRepo.findActiveIntervals({
      demoSessionId: input.ctx.demoSessionId,
      rangeStart: startsAt,
      rangeEnd: endsAt,
      excludeAppointmentId: existing.id,
    });
    if (overlapping.length > 0) {
      throw new ConflictError(
        'O novo horário já está ocupado. Escolha outro horário disponível.'
      );
    }

    const nextVersion = existing.version + 1;
    const outboxEvent = existing.clientIsVisitor
      ? (() => {
          const eventId = this.tokenGenerator.generateUuid();
          return {
            id: eventId,
            type: 'appointment.confirmation.requested',
            payload: {
              eventId,
              eventType: 'appointment.confirmation.requested',
              occurredAt: now.toISOString(),
              demoSessionId: input.ctx.demoSessionId,
              appointmentId: existing.id,
              appointmentVersion: nextVersion,
            },
          };
        })()
      : null;

    const updated = await this.appointmentRepo.rescheduleWithOptionalOutbox({
      demoSessionId: input.ctx.demoSessionId,
      appointmentId: existing.id,
      expectedVersion: existing.version,
      expectedCurrentStatus: existing.status,
      startsAt,
      endsAt,
      outboxEvent,
      now,
    });

    if (!updated) {
      throw new ConflictError(
        'Este agendamento foi alterado simultaneamente. Atualize a lista e tente novamente.'
      );
    }

    return updated;
  }
}
