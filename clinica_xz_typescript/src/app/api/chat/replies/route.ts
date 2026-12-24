import { NextResponse } from 'next/server';
import { z } from 'zod';
import { SubmitChatReplyUseCase } from '@/application/use-cases/chat/submit-chat-reply.use-case';
import { resolveAuthorizationContext } from '@/server/auth/session-resolver';
import { getContainer } from '@/server/container';
import { toChatMessageDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { assertCsrfAndOrigin } from '@/server/security/csrf-origin-guard';
import { parseJsonBody } from '@/server/security/json-body-guard';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';

const replyBodySchema = z.object({
  appointmentId: z.string().uuid('Identificador de agendamento inválido.'),
  expectedVersion: z.number().int().min(1, 'Versão inválida.'),
  reply: z.enum(['CONFIRMAR', 'CANCELAR']),
  idempotencyKey: z
    .string()
    .min(8, 'Chave de idempotência muito curta.')
    .max(100, 'Chave de idempotência muito longa.'),
});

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
      RATE_LIMIT_RULES.CHAT_OR_CONFIRM,
      ctx.demoSessionId
    );

    const body = await parseJsonBody(request, replyBodySchema);

    const useCase = new SubmitChatReplyUseCase(
      container.appointmentRepo,
      container.chatRepo,
      container.tokenGenerator,
      container.clock
    );
    const message = await useCase.execute({
      ctx,
      appointmentId: body.appointmentId,
      expectedVersion: body.expectedVersion,
      reply: body.reply,
      idempotencyKey: body.idempotencyKey,
    });

    return NextResponse.json(
      { accepted: true, message: toChatMessageDTO(message) },
      { status: 202 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'POST /api/chat/replies');
  }
}
