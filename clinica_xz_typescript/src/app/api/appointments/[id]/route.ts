import { NextResponse } from 'next/server';
import { z } from 'zod';
import { RescheduleAppointmentUseCase } from '@/application/use-cases/appointments/reschedule-appointment.use-case';
import { UpdateAppointmentStatusUseCase } from '@/application/use-cases/appointments/update-appointment-status.use-case';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toAppointmentDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { assertCsrfAndOrigin } from '@/server/security/csrf-origin-guard';
import { parseJsonBody } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const uuidSchema = z.string().uuid('Identificador de agendamento inválido.');

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('cancel'),
    expectedVersion: z.number().int().min(1),
  }),
  z.object({
    action: z.literal('complete'),
    expectedVersion: z.number().int().min(1),
  }),
  z.object({
    action: z.literal('reschedule'),
    expectedVersion: z.number().int().min(1),
    startsAt: z.string().datetime({ offset: true, message: 'Novo horário inválido.' }),
  }),
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const container = getContainer();
    assertCsrfAndOrigin(request, container.appUrl);

    const ctx = await resolveAuthorizationContext(request, {
      jwtProvider: container.jwtProvider,
      sessionRepo: container.sessionRepo,
      clock: container.clock,
    });

    await container.rateLimitService.consume(
      RATE_LIMIT_RULES.APPOINTMENT_WRITE,
      ctx.demoSessionId
    );

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Identificador de agendamento inválido.');
    }

    const body = await parseJsonBody(request, patchSchema);

    if (body.action === 'reschedule') {
      const useCase = new RescheduleAppointmentUseCase(
        container.appointmentRepo,
        container.tokenGenerator,
        container.clock
      );
      const updated = await useCase.execute({
        ctx,
        appointmentId: parsedId.data,
        expectedVersion: body.expectedVersion,
        startsAtIso: body.startsAt,
      });
      return NextResponse.json({ appointment: toAppointmentDTO(updated) }, { status: 200 });
    }

    const useCase = new UpdateAppointmentStatusUseCase(
      container.appointmentRepo,
      container.clock
    );
    const updated = await useCase.execute({
      ctx,
      appointmentId: parsedId.data,
      expectedVersion: body.expectedVersion,
      nextStatus: body.action === 'cancel' ? 'CANCELADO' : 'CONCLUIDO',
    });

    return NextResponse.json({ appointment: toAppointmentDTO(updated) }, { status: 200 });
  } catch (error) {
    return mapErrorToResponse(error, 'PATCH /api/appointments/:id');
  }
}
