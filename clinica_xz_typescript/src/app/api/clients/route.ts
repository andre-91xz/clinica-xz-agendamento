import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ListClientsUseCase } from '@/application/use-cases/clients/list-clients.use-case';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toClientDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  offset: z.coerce.number().int().min(0).optional(),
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
      limit: url.searchParams.get('limit') || undefined,
      offset: url.searchParams.get('offset') || undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? 'Parâmetros inválidos.');
    }

    const useCase = new ListClientsUseCase(container.clientRepo);
    const result = await useCase.execute({
      ctx,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });

    return NextResponse.json(
      { items: result.items.map(toClientDTO), total: result.total },
      { status: 200 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'GET /api/clients');
  }
}
