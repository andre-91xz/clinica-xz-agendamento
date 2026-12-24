import { NextResponse } from 'next/server';
import { z } from 'zod';
import { GetChatMessagesUseCase } from '@/application/use-cases/chat/get-chat-messages.use-case';
import { ValidationError } from '@/domain/auth/errors';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toChatMessageDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const querySchema = z.object({
  appointmentId: z.string().uuid('Identificador de agendamento inválido.'),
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
      appointmentId: url.searchParams.get('appointmentId'),
    });
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? 'Parâmetros inválidos.');
    }

    const useCase = new GetChatMessagesUseCase(
      container.appointmentRepo,
      container.chatRepo
    );
    const result = await useCase.execute({
      ctx,
      appointmentId: parsed.data.appointmentId,
    });

    return NextResponse.json(
      {
        appointmentId: result.appointmentId,
        appointmentStatus: result.appointmentStatus,
        appointmentVersion: result.appointmentVersion,
        pendingReply: result.pendingReply,
        processingError: result.processingError,
        messages: result.messages.map(toChatMessageDTO),
      },
      { status: 200 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'GET /api/chat');
  }
}
