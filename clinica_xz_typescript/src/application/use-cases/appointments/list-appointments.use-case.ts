import { fromZonedTime } from 'date-fns-tz';
import type {
  AppointmentRecord,
  AppointmentRepository,
} from '@/application/ports/repositories';
import type { AppointmentStatus } from '@/domain/appointments/appointment-entity';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { CLINIC_TIMEZONE } from '@/domain/availability/availability-calculator';
import {
  AppointmentPolicy,
  type AppointmentScope,
} from '@/domain/policies/appointment-policy';

export class ListAppointmentsUseCase {
  constructor(private readonly appointmentRepo: AppointmentRepository) {}

  async execute(input: {
    ctx: AuthorizationContext;
    scope: AppointmentScope;
    date?: string;
    status?: AppointmentStatus;
    limit?: number;
    offset?: number;
  }): Promise<{ items: AppointmentRecord[]; total: number; limit: number; offset: number }> {
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
    const offset = Math.max(input.offset ?? 0, 0);

    const startsAtGte = input.date
      ? fromZonedTime(`${input.date}T00:00:00`, CLINIC_TIMEZONE)
      : undefined;
    const startsAtLt = input.date
      ? fromZonedTime(`${input.date}T23:59:59.999`, CLINIC_TIMEZONE)
      : undefined;

    const result = await this.appointmentRepo.list({
      demoSessionId: input.ctx.demoSessionId,
      clientId: input.scope === 'mine' ? input.ctx.visitorClientId : undefined,
      startsAtGte,
      startsAtLt,
      status: input.status,
      limit,
      offset,
    });

    const authorizedItems = result.items.filter((appt) =>
      AppointmentPolicy.canView(input.ctx, appt, input.scope)
    );

    return {
      items: authorizedItems,
      total: result.total,
      limit,
      offset,
    };
  }
}
