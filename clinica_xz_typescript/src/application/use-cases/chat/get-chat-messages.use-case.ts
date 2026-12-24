import type {
  AppointmentRepository,
  ChatMessageRecord,
  ChatRepository,
} from '@/application/ports/repositories';
import type { AppointmentStatus } from '@/domain/appointments/appointment-entity';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ResourceNotFoundError } from '@/domain/auth/errors';
import { ChatPolicy } from '@/domain/policies/chat-policy';

export interface ChatThreadResult {
  appointmentId: string;
  appointmentStatus: AppointmentStatus;
  appointmentVersion: number;
  pendingReply: boolean;
  processingError: { message: string; occurredAt: string } | null;
  messages: ChatMessageRecord[];
}

export class GetChatMessagesUseCase {
  constructor(
    private readonly appointmentRepo: AppointmentRepository,
    private readonly chatRepo: ChatRepository
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    appointmentId: string;
  }): Promise<ChatThreadResult> {
    const appt = await this.appointmentRepo.findById(
      input.ctx.demoSessionId,
      input.appointmentId
    );
    if (!appt || !ChatPolicy.canAccess(input.ctx, appt)) {
      throw new ResourceNotFoundError('Conversa não encontrada.');
    }

    const messages = await this.chatRepo.listByAppointment(
      input.ctx.demoSessionId,
      appt.id
    );

    const hasClientReplyForCurrentVersion = messages.some(
      (msg) => msg.direction === 'CLIENT' && msg.appointmentVersion === appt.version
    );
    const pendingReply =
      appt.status === 'AGUARDANDO_CONFIRMACAO' && hasClientReplyForCurrentVersion;

    const processingError =
      appt.asyncErrorVersion === appt.version && appt.asyncErrorAt
        ? {
            message:
              'O processamento assíncrono desta versão falhou após novas tentativas. Solicite nova confirmação no painel Admin para gerar uma nova interação.',
            occurredAt: appt.asyncErrorAt.toISOString(),
          }
        : null;

    return {
      appointmentId: appt.id,
      appointmentStatus: appt.status,
      appointmentVersion: appt.version,
      pendingReply,
      processingError,
      messages,
    };
  }
}
