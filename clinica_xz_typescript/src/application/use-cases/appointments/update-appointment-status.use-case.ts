import type {
  AppointmentRecord,
  AppointmentRepository,
  Clock,
} from '@/application/ports/repositories';
import {
  canTransitionAppointmentStatus,
  type AppointmentStatus,
} from '@/domain/appointments/appointment-entity';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ConflictError, ResourceNotFoundError } from '@/domain/auth/errors';
import { AppointmentPolicy } from '@/domain/policies/appointment-policy';

export class UpdateAppointmentStatusUseCase {
  constructor(
    private readonly appointmentRepo: AppointmentRepository,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    appointmentId: string;
    expectedVersion: number;
    nextStatus: Extract<AppointmentStatus, 'CANCELADO' | 'CONCLUIDO'>;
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

    if (!canTransitionAppointmentStatus(existing.status, input.nextStatus)) {
      throw new ConflictError(
        `Transição de status inválida (${existing.status} → ${input.nextStatus}).`
      );
    }

    const updated = await this.appointmentRepo.updateStatusConditional({
      demoSessionId: input.ctx.demoSessionId,
      appointmentId: existing.id,
      expectedVersion: existing.version,
      expectedCurrentStatus: existing.status,
      nextStatus: input.nextStatus,
      now: this.clock.now(),
    });

    if (!updated) {
      throw new ConflictError(
        'Este agendamento foi alterado simultaneamente. Atualize a lista e tente novamente.'
      );
    }

    return updated;
  }
}
