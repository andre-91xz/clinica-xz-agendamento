import type {
  AppointmentRepository,
  ChatMessageRecord,
  ChatRepository,
  Clock,
  TokenGenerator,
} from '@/application/ports/repositories';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ConflictError, ResourceNotFoundError } from '@/domain/auth/errors';
import { ChatPolicy } from '@/domain/policies/chat-policy';

export class SubmitChatReplyUseCase {
  constructor(
    private readonly appointmentRepo: AppointmentRepository,
    private readonly chatRepo: ChatRepository,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    appointmentId: string;
    expectedVersion: number;
    reply: 'CONFIRMAR' | 'CANCELAR';
    idempotencyKey: string;
  }): Promise<ChatMessageRecord> {
    const appt = await this.appointmentRepo.findById(
      input.ctx.demoSessionId,
      input.appointmentId
    );
    if (!appt || !ChatPolicy.canAccess(input.ctx, appt)) {
      throw new ResourceNotFoundError('Conversa não encontrada.');
    }

    if (appt.version !== input.expectedVersion) {
      throw new ConflictError(
        'Esta solicitação de confirmação foi substituída por uma versão mais recente. Atualize a conversa.'
      );
    }

    if (appt.status !== 'AGUARDANDO_CONFIRMACAO') {
      throw new ConflictError(
        'Este agendamento não está aguardando confirmação no momento.'
      );
    }

    const now = this.clock.now();
    const messageId = this.tokenGenerator.generateUuid();
    const eventId = this.tokenGenerator.generateUuid();

    // Does NOT update appointments.status (N5: only worker updates status after consuming RabbitMQ event).
    return this.chatRepo.createClientReplyWithOutbox({
      id: messageId,
      demoSessionId: input.ctx.demoSessionId,
      appointmentId: appt.id,
      appointmentVersion: appt.version,
      body: input.reply === 'CONFIRMAR' ? 'Confirmar' : 'Cancelar',
      idempotencyKey: input.idempotencyKey,
      outboxEvent: {
        id: eventId,
        type: 'whatsapp.reply.received',
        payload: {
          eventId,
          eventType: 'whatsapp.reply.received',
          occurredAt: now.toISOString(),
          demoSessionId: input.ctx.demoSessionId,
          appointmentId: appt.id,
          appointmentVersion: appt.version,
          reply: input.reply,
        },
      },
      now,
    });
  }
}
