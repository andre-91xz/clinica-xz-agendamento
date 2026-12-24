import { NextResponse } from 'next/server';
import { z } from 'zod';
import { GetClientDetailUseCase } from '@/application/use-cases/clients/get-client-detail.use-case';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toAppointmentDTO, toClientDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const uuidSchema = z.string().uuid('Identificador de cliente inválido.');

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const container = getContainer();
    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Identificador de cliente inválido.');
    }

    const ctx = await resolveAuthorizationContext(request, {
      jwtProvider: container.jwtProvider,
      sessionRepo: container.sessionRepo,
      clock: container.clock,
    });

    await container.rateLimitService.consume(RATE_LIMIT_RULES.READ_POLLING, ctx.demoSessionId);

    const useCase = new GetClientDetailUseCase(
      container.clientRepo,
      container.appointmentRepo
    );
    const result = await useCase.execute({
      ctx,
      clientId: parsedId.data,
    });

    return NextResponse.json(
      {
        client: toClientDTO(result.client),
        appointments: result.appointments.map(toAppointmentDTO),
      },
      { status: 200 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'GET /api/clients/:id');
  }
}
