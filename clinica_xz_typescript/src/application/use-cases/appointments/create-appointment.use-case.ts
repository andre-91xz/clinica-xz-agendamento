import type {
  AppointmentRecord,
  AppointmentRepository,
  Clock,
  ServiceRepository,
  TokenGenerator,
} from '@/application/ports/repositories';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import {
  ConflictError,
  ResourceNotFoundError,
  ValidationError,
} from '@/domain/auth/errors';
import { isSlotWithinBusinessHours } from '@/domain/availability/availability-calculator';

export class CreateAppointmentUseCase {
  constructor(
    private readonly serviceRepo: ServiceRepository,
    private readonly appointmentRepo: AppointmentRepository,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    serviceId: string;
    startsAtIso: string;
  }): Promise<AppointmentRecord> {
    const now = this.clock.now();
    const startsAt = new Date(input.startsAtIso);
    if (Number.isNaN(startsAt.getTime())) {
      throw new ValidationError('Horário inválido.');
    }

    const service = await this.serviceRepo.findActiveById(input.serviceId);
    if (!service) {
      throw new ResourceNotFoundError('Serviço não encontrado.');
    }

    if (!isSlotWithinBusinessHours(startsAt, service.durationMinutes, now)) {
      throw new ValidationError(
        'Escolha um horário útil (segunda a sexta, 09h às 18h) dentro dos próximos 30 dias.'
      );
    }

    const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);
    const existing = await this.appointmentRepo.findActiveIntervals({
      demoSessionId: input.ctx.demoSessionId,
      rangeStart: startsAt,
      rangeEnd: endsAt,
    });
    if (existing.length > 0) {
      throw new ConflictError(
        'Este horário acabou de ser ocupado. Por favor, escolha outro horário disponível.'
      );
    }

    const appointmentId = this.tokenGenerator.generateUuid();
    const eventId = this.tokenGenerator.generateUuid();

    return this.appointmentRepo.createWithOutbox({
      id: appointmentId,
      demoSessionId: input.ctx.demoSessionId,
      clientId: input.ctx.visitorClientId,
      serviceId: service.id,
      startsAt,
      endsAt,
      outboxEvent: {
        id: eventId,
        type: 'appointment.created',
        payload: {
          eventId,
          eventType: 'appointment.created',
          occurredAt: now.toISOString(),
          demoSessionId: input.ctx.demoSessionId,
          appointmentId,
          appointmentVersion: 1,
        },
      },
      now,
    });
  }
}
