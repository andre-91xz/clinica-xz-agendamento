import { NextResponse } from 'next/server';
import { z } from 'zod';
import { GetAvailabilityUseCase } from '@/application/use-cases/appointments/get-availability.use-case';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const querySchema = z.object({
  serviceId: z.string().uuid('Identificador de serviço inválido.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de data inválido. Use AAAA-MM-DD.'),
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
    const parsed = querySchema.safeParse({
      serviceId: url.searchParams.get('serviceId'),
      date: url.searchParams.get('date'),
    });
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? 'Parâmetros inválidos.');
    }

    const useCase = new GetAvailabilityUseCase(
      container.serviceRepo,
      container.appointmentRepo,
      container.clock
    );

    const result = await useCase.execute({
      ctx,
      serviceId: parsed.data.serviceId,
      date: parsed.data.date,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapErrorToResponse(error, 'GET /api/availability');
  }
}
