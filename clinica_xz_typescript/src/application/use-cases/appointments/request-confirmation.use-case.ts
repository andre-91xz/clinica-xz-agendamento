import type {
  AppointmentRecord,
  AppointmentRepository,
  Clock,
  TokenGenerator,
} from '@/application/ports/repositories';
import { canRequestAppointmentConfirmation } from '@/domain/appointments/appointment-entity';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ConflictError, ResourceNotFoundError } from '@/domain/auth/errors';
import { AppointmentPolicy } from '@/domain/policies/appointment-policy';

export class RequestConfirmationUseCase {
  constructor(
    private readonly appointmentRepo: AppointmentRepository,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    appointmentId: string;
    expectedVersion: number;
  }): Promise<AppointmentRecord> {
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

    if (!canRequestAppointmentConfirmation(existing.status, existing.clientIsVisitor)) {
      if (!existing.clientIsVisitor) {
        throw new ConflictError(
          'A confirmação simulada via chat está disponível apenas para agendamentos do visitante.'
        );
      }
      throw new ConflictError('Apenas agendamentos ativos podem receber nova confirmação.');
    }

    const now = this.clock.now();
    const eventId = this.tokenGenerator.generateUuid();
    const nextVersion = existing.version + 1;

    const updated = await this.appointmentRepo.requestConfirmationWithOutbox({
      demoSessionId: input.ctx.demoSessionId,
      appointmentId: existing.id,
      expectedVersion: existing.version,
      expectedCurrentStatus: existing.status,
      outboxEvent: {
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
      },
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
