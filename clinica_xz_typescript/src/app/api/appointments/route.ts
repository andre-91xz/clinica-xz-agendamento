import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CreateAppointmentUseCase } from '@/application/use-cases/appointments/create-appointment.use-case';
import { ListAppointmentsUseCase } from '@/application/use-cases/appointments/list-appointments.use-case';
import { APPOINTMENT_STATUSES, type AppointmentStatus } from '@/domain/appointments/appointment-entity';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toAppointmentDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { assertCsrfAndOrigin } from '@/server/security/csrf-origin-guard';
import { parseJsonBody } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const listQuerySchema = z.object({
  scope: z.enum(['mine', 'admin']).default('mine'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de data inválido.').optional(),
  status: z.enum(APPOINTMENT_STATUSES as unknown as [AppointmentStatus, ...AppointmentStatus[]]).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const createBodySchema = z.object({
  serviceId: z.string().uuid('Identificador de serviço inválido.'),
  startsAt: z.string().datetime({ offset: true, message: 'Data/hora de início inválida.' }),
});

export async function GET(request: Request) {
  try {
    const container = getContainer();
    const ctx = await resolveAuthorizationContext(request, {
      jwtProvider: container.jwtProvider,
      sessionRepo: container.sessionRepo,
      clock: container.clock,
    });

    await container.rateLimitService.consume(RATE_LIMIT_RULES.READ_POLLING, ctx.demoSessionId);

    const url = new URL(request.url);
    const parsed = listQuerySchema.safeParse({
      scope: url.searchParams.get('scope') ?? 'mine',
      date: url.searchParams.get('date') || undefined,
      status: url.searchParams.get('status') || undefined,
      limit: url.searchParams.get('limit') || undefined,
      offset: url.searchParams.get('offset') || undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? 'Filtros inválidos.');
    }

    const useCase = new ListAppointmentsUseCase(container.appointmentRepo);
    const result = await useCase.execute({
      ctx,
      scope: parsed.data.scope,
      date: parsed.data.date,
      status: parsed.data.status,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });

    return NextResponse.json(
      {
        items: result.items.map(toAppointmentDTO),
        total: result.total,
        limit: result.limit,
        offset: result.offset,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'GET /api/appointments');
  }
}

export async function POST(request: Request) {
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

    const body = await parseJsonBody(request, createBodySchema);

    const useCase = new CreateAppointmentUseCase(
      container.serviceRepo,
      container.appointmentRepo,
      container.tokenGenerator,
      container.clock
    );

    const created = await useCase.execute({
      ctx,
      serviceId: body.serviceId,
      startsAtIso: body.startsAt,
    });

    return NextResponse.json(
      { appointment: toAppointmentDTO(created) },
      { status: 201 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'POST /api/appointments');
  }
}
