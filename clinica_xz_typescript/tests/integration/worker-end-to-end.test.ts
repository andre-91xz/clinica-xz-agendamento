import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { formatInTimeZone } from 'date-fns-tz';
import type {
  ConfirmationRequestEvent,
  WhatsappReplyReceivedEvent,
} from '@/messaging/contracts';
import { ConfirmationReplyConsumer } from '../../worker/consumers/confirmation-reply.consumer';
import { ConfirmationRequestConsumer } from '../../worker/consumers/confirmation-request.consumer';
import type { ConsumerProcessOutcome, WorkerPersistence } from '../../worker/consumers/types';
import { FakeAmqpChannel } from '../helpers/fake-broker';

interface SimAppointment {
  id: string;
  demoSessionId: string;
  status: 'AGENDADO' | 'AGUARDANDO_CONFIRMACAO' | 'CONFIRMADO' | 'CONCLUIDO' | 'CANCELADO';
  version: number;
  startsAt: Date;
  clientName: string;
  serviceName: string;
}

class InMemoryWorkerPersistence implements WorkerPersistence {
  appointments = new Map<string, SimAppointment>();
  processed = new Set<string>();
  messages: Array<{ appointmentId: string; version: number; kind: string; body: string }> = [];
  asyncErrors: Array<{ appointmentId: string; version: number }> = [];

  async processConfirmationRequest(
    consumer: string,
    event: ConfirmationRequestEvent
  ): Promise<ConsumerProcessOutcome> {
    const appt = this.appointments.get(event.appointmentId);
    if (!appt || appt.demoSessionId !== event.demoSessionId) {
      return 'discarded_missing_session';
    }
    const key = `${consumer}:${event.eventId}`;
    if (this.processed.has(key)) return 'duplicate';
    this.processed.add(key);

    if (appt.version !== event.appointmentVersion || appt.status !== 'AGENDADO') {
      return 'discarded_stale_or_invalid_state';
    }
    appt.status = 'AGUARDANDO_CONFIRMACAO';
    const dateLabel = formatInTimeZone(appt.startsAt, 'America/Sao_Paulo', 'dd/MM');
    const timeLabel = formatInTimeZone(appt.startsAt, 'America/Sao_Paulo', "HH'h'mm");
    this.messages.push({
      appointmentId: appt.id,
      version: appt.version,
      kind: 'CONFIRMATION_REQUEST',
      body: `Olá, ${appt.clientName.split(' ')[0]}! Seu horário de ${appt.serviceName} está marcado para ${dateLabel} às ${timeLabel}. Confirma sua presença?`,
    });
    return 'processed';
  }

  async processConfirmationReply(
    consumer: string,
    event: WhatsappReplyReceivedEvent
  ): Promise<ConsumerProcessOutcome> {
    const appt = this.appointments.get(event.appointmentId);
    if (!appt || appt.demoSessionId !== event.demoSessionId) {
      return 'discarded_missing_session';
    }
    const key = `${consumer}:${event.eventId}`;
    if (this.processed.has(key)) return 'duplicate';
    this.processed.add(key);

    if (appt.version !== event.appointmentVersion || appt.status !== 'AGUARDANDO_CONFIRMACAO') {
      return 'discarded_stale_or_invalid_state';
    }
    appt.status = event.reply === 'CONFIRMAR' ? 'CONFIRMADO' : 'CANCELADO';
    this.messages.push({
      appointmentId: appt.id,
      version: appt.version,
      kind: 'CONFIRMATION_RESULT',
      body:
        event.reply === 'CONFIRMAR'
          ? 'Agendamento confirmado. Até breve!'
          : 'Agendamento cancelado.',
    });
    return 'processed';
  }

  async recordAsyncError(input: {
    demoSessionId: string;
    appointmentId: string;
    appointmentVersion: number;
  }): Promise<void> {
    this.asyncErrors.push({
      appointmentId: input.appointmentId,
      version: input.appointmentVersion,
    });
  }
}

describe('Worker consumers idempotency and state protection', () => {
  it('MSG-03 creates simulated confirmation prompt and transitions AGENDADO -> AGUARDANDO_CONFIRMACAO', async () => {
    const persistence = new InMemoryWorkerPersistence();
    const channel = new FakeAmqpChannel();
    const sessionId = randomUUID();
    const apptId = randomUUID();
    persistence.appointments.set(apptId, {
      id: apptId,
      demoSessionId: sessionId,
      status: 'AGENDADO',
      version: 1,
      startsAt: new Date('2026-12-28T13:00:00.000Z'),
      clientName: 'Marina Costa',
      serviceName: 'Limpeza de Pele Profunda',
    });

    const consumer = new ConfirmationRequestConsumer(persistence, channel);
    const evtId = randomUUID();
    await consumer.handle({
      content: Buffer.from(
        JSON.stringify({
          eventId: evtId,
          eventType: 'appointment.created',
          occurredAt: '2026-12-24T13:00:00.000Z',
          demoSessionId: sessionId,
          appointmentId: apptId,
          appointmentVersion: 1,
        })
      ),
      raw: 'r1',
    });

    expect(persistence.appointments.get(apptId)?.status).toBe('AGUARDANDO_CONFIRMACAO');
    expect(persistence.messages).toHaveLength(1);
    expect(persistence.messages[0]?.body).toContain('Limpeza de Pele Profunda');
    expect(persistence.messages[0]?.body).toContain('28/12');
    expect(channel.acked).toContain('r1');
  });

  it('MSG-04 discards duplicate events, stale versions, missing cleaned sessions and refuses reopening terminal appointments', async () => {
    const persistence = new InMemoryWorkerPersistence();
    const channel = new FakeAmqpChannel();
    const sessionId = randomUUID();
    const apptId = randomUUID();
    persistence.appointments.set(apptId, {
      id: apptId,
      demoSessionId: sessionId,
      status: 'CANCELADO',
      version: 2,
      startsAt: new Date('2026-12-28T13:00:00.000Z'),
      clientName: 'Marina Costa',
      serviceName: 'Peeling Químico Suave',
    });

    const reqConsumer = new ConfirmationRequestConsumer(persistence, channel);
    const replyConsumer = new ConfirmationReplyConsumer(persistence, channel);

    // Stale version on CANCELADO appointment must NOT reopen or write messages
    await replyConsumer.handle({
      content: Buffer.from(
        JSON.stringify({
          eventId: randomUUID(),
          eventType: 'whatsapp.reply.received',
          occurredAt: '2026-12-24T13:05:00.000Z',
          demoSessionId: sessionId,
          appointmentId: apptId,
          appointmentVersion: 1,
          reply: 'CONFIRMAR',
        })
      ),
      raw: 'stale',
    });
    expect(persistence.appointments.get(apptId)?.status).toBe('CANCELADO');
    expect(persistence.messages).toHaveLength(0);

    // Missing/cleaned session discarded cleanly with ack (NOT routed to DLQ)
    await reqConsumer.handle({
      content: Buffer.from(
        JSON.stringify({
          eventId: randomUUID(),
          eventType: 'appointment.created',
          occurredAt: '2026-12-24T13:00:00.000Z',
          demoSessionId: randomUUID(),
          appointmentId: randomUUID(),
          appointmentVersion: 1,
        })
      ),
      raw: 'cleaned',
    });
    expect(channel.sentToQueue).toHaveLength(0);
    expect(channel.acked).toContain('cleaned');

    // Duplicate eventId produces no duplicate message
    const dupEventId = randomUUID();
    const activeId = randomUUID();
    persistence.appointments.set(activeId, {
      id: activeId,
      demoSessionId: sessionId,
      status: 'AGENDADO',
      version: 1,
      startsAt: new Date('2026-12-28T15:00:00.000Z'),
      clientName: 'Marina Costa',
      serviceName: 'Toxina Botulínica',
    });
    const payload = Buffer.from(
      JSON.stringify({
        eventId: dupEventId,
        eventType: 'appointment.created',
        occurredAt: '2026-12-24T13:00:00.000Z',
        demoSessionId: sessionId,
        appointmentId: activeId,
        appointmentVersion: 1,
      })
    );
    await reqConsumer.handle({ content: payload, raw: 'd1' });
    await reqConsumer.handle({ content: payload, raw: 'd2' });
    expect(persistence.messages).toHaveLength(1);
  });

  it('MSG-05 processes CONFIRMAR and CANCELAR replies into final status and expected clinic message', async () => {
    const persistence = new InMemoryWorkerPersistence();
    const channel = new FakeAmqpChannel();
    const sessionId = randomUUID();
    const confirmId = randomUUID();
    const cancelId = randomUUID();

    persistence.appointments.set(confirmId, {
      id: confirmId,
      demoSessionId: sessionId,
      status: 'AGUARDANDO_CONFIRMACAO',
      version: 1,
      startsAt: new Date('2026-12-28T13:00:00.000Z'),
      clientName: 'Marina Costa',
      serviceName: 'Limpeza de Pele Profunda',
    });
    persistence.appointments.set(cancelId, {
      id: cancelId,
      demoSessionId: sessionId,
      status: 'AGUARDANDO_CONFIRMACAO',
      version: 1,
      startsAt: new Date('2026-12-29T13:00:00.000Z'),
      clientName: 'Marina Costa',
      serviceName: 'Peeling Químico Suave',
    });

    const consumer = new ConfirmationReplyConsumer(persistence, channel);
    await consumer.handle({
      content: Buffer.from(
        JSON.stringify({
          eventId: randomUUID(),
          eventType: 'whatsapp.reply.received',
          occurredAt: '2026-12-24T14:00:00.000Z',
          demoSessionId: sessionId,
          appointmentId: confirmId,
          appointmentVersion: 1,
          reply: 'CONFIRMAR',
        })
      ),
      raw: 'c1',
    });
    await consumer.handle({
      content: Buffer.from(
        JSON.stringify({
          eventId: randomUUID(),
          eventType: 'whatsapp.reply.received',
          occurredAt: '2026-12-24T14:00:00.000Z',
          demoSessionId: sessionId,
          appointmentId: cancelId,
          appointmentVersion: 1,
          reply: 'CANCELAR',
        })
      ),
      raw: 'c2',
    });

    expect(persistence.appointments.get(confirmId)?.status).toBe('CONFIRMADO');
    expect(persistence.messages[0]?.body).toBe('Agendamento confirmado. Até breve!');
    expect(persistence.appointments.get(cancelId)?.status).toBe('CANCELADO');
    expect(persistence.messages[1]?.body).toBe('Agendamento cancelado.');
  });
});
