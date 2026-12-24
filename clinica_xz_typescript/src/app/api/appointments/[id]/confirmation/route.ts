import { NextResponse } from 'next/server';
import { z } from 'zod';
import { RequestConfirmationUseCase } from '@/application/use-cases/appointments/request-confirmation.use-case';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toAppointmentDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { assertCsrfAndOrigin } from '@/server/security/csrf-origin-guard';
import { parseJsonBody } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const uuidSchema = z.string().uuid('Identificador de agendamento inválido.');
const bodySchema = z.object({
  expectedVersion: z.number().int().min(1, 'Versão esperada inválida.'),
});

export async function POST(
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
      RATE_LIMIT_RULES.CHAT_OR_CONFIRM,
      ctx.demoSessionId
    );

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Identificador de agendamento inválido.');
    }

    const body = await parseJsonBody(request, bodySchema);

    const useCase = new RequestConfirmationUseCase(
      container.appointmentRepo,
      container.tokenGenerator,
      container.clock
    );
    const updated = await useCase.execute({
      ctx,
      appointmentId: parsedId.data,
      expectedVersion: body.expectedVersion,
    });

    return NextResponse.json({ appointment: toAppointmentDTO(updated) }, { status: 202 });
  } catch (error) {
    return mapErrorToResponse(error, 'POST /api/appointments/:id/confirmation');
  }
}
