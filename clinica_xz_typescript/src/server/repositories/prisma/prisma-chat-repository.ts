import { Prisma, type PrismaClient } from '@prisma/client';
import type { ChatMessageRecord, ChatRepository } from '@/application/ports/repositories';
import { ConflictError } from '@/domain/auth/errors';

function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return true;
    const meta = error.meta as { code?: string } | undefined;
    if (meta?.code === '23505') return true;
  }
  return false;
}

export class PrismaChatRepository implements ChatRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listByAppointment(
    demoSessionId: string,
    appointmentId: string
  ): Promise<ChatMessageRecord[]> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { demoSessionId, appointmentId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      demoSessionId: row.demoSessionId,
      appointmentId: row.appointmentId,
      appointmentVersion: row.appointmentVersion,
      direction: row.direction,
      kind: row.kind,
      body: row.body,
      idempotencyKey: row.idempotencyKey,
      createdAt: row.createdAt,
    }));
  }

  async createClientReplyWithOutbox(input: {
    id: string;
    demoSessionId: string;
    appointmentId: string;
    appointmentVersion: number;
    body: string;
    idempotencyKey: string;
    outboxEvent: {
      id: string;
      type: string;
      payload: Record<string, unknown>;
    };
    now: Date;
  }): Promise<ChatMessageRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Lock and verify appointment version & status atomically inside the write transaction (CHAT-02)
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "appointments"
          WHERE "id" = ${input.appointmentId}::uuid
            AND "demo_session_id" = ${input.demoSessionId}::uuid
            AND "version" = ${input.appointmentVersion}
            AND "status" = 'AGUARDANDO_CONFIRMACAO'::"AppointmentStatus"
          FOR UPDATE
        `;
        if (locked.length !== 1) {
          throw new ConflictError(
            'Esta solicitação de confirmação foi alterada ou já foi encerrada. Atualize a conversa.'
          );
        }

        const message = await tx.chatMessage.create({
          data: {
            id: input.id,
            demoSessionId: input.demoSessionId,
            appointmentId: input.appointmentId,
            appointmentVersion: input.appointmentVersion,
            direction: 'CLIENT',
            kind: 'CLIENT_REPLY',
            body: input.body,
            idempotencyKey: input.idempotencyKey,
            createdAt: input.now,
          },
        });

        await tx.outboxEvent.create({
          data: {
            id: input.outboxEvent.id,
            demoSessionId: input.demoSessionId,
            type: input.outboxEvent.type,
            payload: input.outboxEvent.payload as Prisma.InputJsonValue,
          },
        });

        return {
          id: message.id,
          demoSessionId: message.demoSessionId,
          appointmentId: message.appointmentId,
          appointmentVersion: message.appointmentVersion,
          direction: message.direction,
          kind: message.kind,
          body: message.body,
          idempotencyKey: message.idempotencyKey,
          createdAt: message.createdAt,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(
          'Já existe uma resposta registrada para esta confirmação. Aguarde o processamento.'
        );
      }
      throw error;
    }
  }
}
