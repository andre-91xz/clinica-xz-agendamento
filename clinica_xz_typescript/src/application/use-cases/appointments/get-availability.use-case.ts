import { fromZonedTime } from 'date-fns-tz';
import type {
  AppointmentRepository,
  Clock,
  ServiceRepository,
} from '@/application/ports/repositories';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ResourceNotFoundError } from '@/domain/auth/errors';
import {
  CLINIC_TIMEZONE,
  assertDateWithinWindow,
  computeAvailableSlots,
  type AvailableSlot,
} from '@/domain/availability/availability-calculator';

export interface GetAvailabilityResult {
  date: string;
  timezone: string;
  slots: AvailableSlot[];
}

export class GetAvailabilityUseCase {
  constructor(
    private readonly serviceRepo: ServiceRepository,
    private readonly appointmentRepo: AppointmentRepository,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    serviceId: string;
    date: string;
  }): Promise<GetAvailabilityResult> {
    const now = this.clock.now();
    assertDateWithinWindow(input.date, now);

    const service = await this.serviceRepo.findActiveById(input.serviceId);
    if (!service) {
      throw new ResourceNotFoundError('Serviço não encontrado.');
    }

    const rangeStart = fromZonedTime(`${input.date}T00:00:00`, CLINIC_TIMEZONE);
    const rangeEnd = fromZonedTime(`${input.date}T23:59:59.999`, CLINIC_TIMEZONE);

    const existingIntervals = await this.appointmentRepo.findActiveIntervals({
      demoSessionId: input.ctx.demoSessionId,
      rangeStart,
      rangeEnd,
    });

    const slots = computeAvailableSlots({
      date: input.date,
      durationMinutes: service.durationMinutes,
      existingIntervals,
      now,
    });

    return {
      date: input.date,
      timezone: CLINIC_TIMEZONE,
      slots,
    };
  }
}
