import { randomUUID } from 'node:crypto';
import amqp, { type ChannelModel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLINIC_EXCHANGE,
  QUEUE_CONFIRMATION_REPLIES,
  QUEUE_CONFIRMATION_REQUESTS,
  RETRY_DELAYS_MS,
  dlqQueueName,
  retryQueueName,
} from '../../src/messaging/contracts';
import { setupTopology, type AmqpChannelLike } from '../../src/messaging/topology';
import { PrismaAppointmentRepository } from '@/server/repositories/prisma/prisma-appointment-repository';
import { PrismaChatRepository } from '@/server/repositories/prisma/prisma-chat-repository';
import { PrismaDemoSessionRepository } from '@/server/repositories/prisma/prisma-demo-session-repository';
import { PrismaServiceRepository } from '@/server/repositories/prisma/prisma-service-repository';
import {
  CONFIRMATION_REPLY_CONSUMER_NAME,
  ConfirmationReplyConsumer,
} from '../../worker/consumers/confirmation-reply.consumer';
import {
  CONFIRMATION_REQUEST_CONSUMER_NAME,
  ConfirmationRequestConsumer,
} from '../../worker/consumers/confirmation-request.consumer';
import { PrismaWorkerPersistence } from '../../worker/consumers/prisma-worker-persistence';
import type { WorkerPersistence } from '../../worker/consumers/types';
import { OutboxPublisher, PrismaOutboxStore } from '../../worker/publisher';

const LIVE_DB_URL = process.env.LIVE_DATABASE_URL;
const LIVE_RABBIT_URL = process.env.LIVE_RABBITMQ_URL;

const ALL_QUEUES = [
  QUEUE_CONFIRMATION_REQUESTS,
  QUEUE_CONFIRMATION_REPLIES,
  ...RETRY_DELAYS_MS.map((_, i) => retryQueueName(QUEUE_CONFIRMATION_REQUESTS, i + 1)),
  dlqQueueName(QUEUE_CONFIRMATION_REQUESTS),
  ...RETRY_DELAYS_MS.map((_, i) => retryQueueName(QUEUE_CONFIRMATION_REPLIES, i + 1)),
  dlqQueueName(QUEUE_CONFIRMATION_REPLIES),
];

function createChannelAdapter(confirmChannel: ConfirmChannel): AmqpChannelLike {
  return {
    assertExchange: (e, t, o) => confirmChannel.assertExchange(e, t, o),
    assertQueue: (q, o) => confirmChannel.assertQueue(q, o),
    bindQueue: (q, s, p) => confirmChannel.bindQueue(q, s, p),
    publish: (e, r, c, o) => confirmChannel.publish(e, r, c, o),
    sendToQueue: (q, c, o) => confirmChannel.sendToQueue(q, c, o),
    waitForConfirms: () => confirmChannel.waitForConfirms(),
    ack: (m) => confirmChannel.ack(m as ConsumeMessage),
  };
}

function futureHour(daysAhead: number, hourUtc: number): Date {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + daysAhead);
  base.setUTCHours(hourUtc, 0, 0, 0);
  return base;
}

async function waitFor<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 15_000,
  intervalMs = 50
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe.skipIf(!LIVE_DB_URL || !LIVE_RABBIT_URL)(
  'RabbitMQ + PostgreSQL live integration',
  () => {
    let prisma: PrismaClient;
    let conn: ChannelModel;
    let confirmChannel: ConfirmChannel;
    let channelAdapter: AmqpChannelLike;

    let sessionRepo: PrismaDemoSessionRepository;
    let serviceRepo: PrismaServiceRepository;
    let appointmentRepo: PrismaAppointmentRepository;
    let chatRepo: PrismaChatRepository;
    let outboxStore: PrismaOutboxStore;
    let persistence: PrismaWorkerPersistence;

    const createdSessionIds: string[] = [];
    const activeConsumerTags: string[] = [];

    async function trackSession() {
      const id = randomUUID();
      createdSessionIds.push(id);
      const now = new Date();
      return sessionRepo.createAndSeedSession({
        id,
        refreshTokenHash: `rmq-hash-${randomUUID()}`,
        expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        now,
      });
    }

    async function cancelTrackedConsumers() {
      while (activeConsumerTags.length > 0) {
        const tag = activeConsumerTags.pop();
        if (tag) {
          await confirmChannel.cancel(tag).catch(() => undefined);
        }
      }
    }

    async function purgeAllQueues() {
      for (const queue of ALL_QUEUES) {
        await confirmChannel.purgeQueue(queue).catch(() => undefined);
      }
    }

    beforeAll(async () => {
      prisma = new PrismaClient({
        datasources: { db: { url: LIVE_DB_URL } },
      });
      conn = await amqp.connect(LIVE_RABBIT_URL!);
      confirmChannel = await conn.createConfirmChannel();
      await confirmChannel.prefetch(10);
      channelAdapter = createChannelAdapter(confirmChannel);

      sessionRepo = new PrismaDemoSessionRepository(prisma);
      serviceRepo = new PrismaServiceRepository(prisma);
      appointmentRepo = new PrismaAppointmentRepository(prisma);
      chatRepo = new PrismaChatRepository(prisma);
      outboxStore = new PrismaOutboxStore(prisma);
      persistence = new PrismaWorkerPersistence(prisma);

      await setupTopology(channelAdapter);
      await purgeAllQueues();
    });

    afterAll(async () => {
      if (confirmChannel) {
        await cancelTrackedConsumers();
        await purgeAllQueues();
        await confirmChannel.close().catch(() => undefined);
      }
      if (conn) {
        await conn.close().catch(() => undefined);
      }
      if (prisma) {
        if (createdSessionIds.length > 0) {
          await prisma.demoSession.deleteMany({
            where: { id: { in: createdSessionIds } },
          });
        }
        await prisma.$disconnect();
      }
    });

    it('declares exchange and all 10 durable queues on RabbitMQ', async () => {
      await expect(confirmChannel.checkExchange(CLINIC_EXCHANGE)).resolves.toBeDefined();
      expect(ALL_QUEUES).toHaveLength(10);
      for (const queue of ALL_QUEUES) {
        await expect(confirmChannel.checkQueue(queue)).resolves.toMatchObject({
          queue,
        });
      }
    });

    it(
      'runs full outbox -> RabbitMQ -> confirmation request -> duplicate -> reply -> CONFIRMADO E2E',
      async () => {
        const session = await trackSession();
        const services = await serviceRepo.listActive();
        const service = services[0];

        const apptId = randomUUID();
        const createEventId = randomUUID();
        const outboxCreateId = randomUUID();
        const createEventPayload = {
          eventId: createEventId,
          eventType: 'appointment.created',
          occurredAt: new Date().toISOString(),
          demoSessionId: session.session.id,
          appointmentId: apptId,
          appointmentVersion: 1,
        };

        await appointmentRepo.createWithOutbox({
          id: apptId,
          demoSessionId: session.session.id,
          clientId: session.visitor.id,
          serviceId: service.id,
          startsAt: futureHour(60, 14),
          endsAt: futureHour(60, 15),
          outboxEvent: {
            id: outboxCreateId,
            type: 'appointment.created',
            payload: createEventPayload,
          },
          now: new Date(),
        });

        const publisher = new OutboxPublisher(outboxStore, channelAdapter);
        const requestConsumer = new ConfirmationRequestConsumer(persistence, channelAdapter);
        const replyConsumer = new ConfirmationReplyConsumer(persistence, channelAdapter);

        const reqSub = await confirmChannel.consume(QUEUE_CONFIRMATION_REQUESTS, (msg) => {
          if (!msg) return;
          void requestConsumer.handle({
            content: msg.content,
            properties: { headers: msg.properties.headers as Record<string, unknown> },
            raw: msg,
          });
        });
        activeConsumerTags.push(reqSub.consumerTag);

        const repSub = await confirmChannel.consume(QUEUE_CONFIRMATION_REPLIES, (msg) => {
          if (!msg) return;
          void replyConsumer.handle({
            content: msg.content,
            properties: { headers: msg.properties.headers as Record<string, unknown> },
            raw: msg,
          });
        });
        activeConsumerTags.push(repSub.consumerTag);

        const publishedCreate = await publisher.runBatch();
        expect(publishedCreate).toBeGreaterThanOrEqual(1);

        const outboxAfterCreate = await prisma.outboxEvent.findUnique({
          where: { id: outboxCreateId },
        });
        expect(outboxAfterCreate?.publishedAt).not.toBeNull();
        expect(outboxAfterCreate?.lockedUntil).toBeNull();

        const awaitingAppt = await waitFor(async () => {
          const row = await appointmentRepo.findById(session.session.id, apptId);
          return row && row.status === 'AGUARDANDO_CONFIRMACAO' ? row : null;
        });
        expect(awaitingAppt.status).toBe('AGUARDANDO_CONFIRMACAO');

        const processedRow = await prisma.processedEvent.findUnique({
          where: {
            consumer_eventId: {
              consumer: CONFIRMATION_REQUEST_CONSUMER_NAME,
              eventId: createEventId,
            },
          },
        });
        expect(processedRow?.demoSessionId).toBe(session.session.id);

        const msgsAfterReq = await chatRepo.listByAppointment(session.session.id, apptId);
        expect(msgsAfterReq).toHaveLength(1);
        expect(msgsAfterReq[0].kind).toBe('CONFIRMATION_REQUEST');

        // Re-publish exact same appointment.created payload -> must be discarded as duplicate
        confirmChannel.publish(
          CLINIC_EXCHANGE,
          'appointment.created',
          Buffer.from(JSON.stringify(createEventPayload), 'utf8'),
          { persistent: true, contentType: 'application/json' }
        );
        await confirmChannel.waitForConfirms();
        await waitFor(async () => {
          const info = await confirmChannel.checkQueue(QUEUE_CONFIRMATION_REQUESTS);
          return info.messageCount === 0;
        });
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(await chatRepo.listByAppointment(session.session.id, apptId)).toHaveLength(1);

        // Visitor replies CONFIRMAR -> status MUST stay AGUARDANDO_CONFIRMACAO until worker consumes
        const replyEventId = randomUUID();
        const replyOutboxId = randomUUID();
        await chatRepo.createClientReplyWithOutbox({
          id: randomUUID(),
          demoSessionId: session.session.id,
          appointmentId: apptId,
          appointmentVersion: awaitingAppt.version,
          body: 'Sim, confirmo!',
          idempotencyKey: `idem-${randomUUID()}`,
          outboxEvent: {
            id: replyOutboxId,
            type: 'whatsapp.reply.received',
            payload: {
              eventId: replyEventId,
              eventType: 'whatsapp.reply.received',
              occurredAt: new Date().toISOString(),
              demoSessionId: session.session.id,
              appointmentId: apptId,
              appointmentVersion: awaitingAppt.version,
              reply: 'CONFIRMAR',
            },
          },
          now: new Date(),
        });

        const beforeWorkerReply = await appointmentRepo.findById(session.session.id, apptId);
        expect(beforeWorkerReply?.status).toBe('AGUARDANDO_CONFIRMACAO');

        const publishedReply = await publisher.runBatch();
        expect(publishedReply).toBeGreaterThanOrEqual(1);

        const confirmedAppt = await waitFor(async () => {
          const row = await appointmentRepo.findById(session.session.id, apptId);
          return row && row.status === 'CONFIRMADO' ? row : null;
        });
        expect(confirmedAppt.status).toBe('CONFIRMADO');

        const replyProcessed = await prisma.processedEvent.findUnique({
          where: {
            consumer_eventId: {
              consumer: CONFIRMATION_REPLY_CONSUMER_NAME,
              eventId: replyEventId,
            },
          },
        });
        expect(replyProcessed?.demoSessionId).toBe(session.session.id);

        const finalMsgs = await chatRepo.listByAppointment(session.session.id, apptId);
        expect(finalMsgs.map((m) => m.kind)).toEqual([
          'CONFIRMATION_REQUEST',
          'CLIENT_REPLY',
          'CONFIRMATION_RESULT',
        ]);
        expect(finalMsgs[2].body).toBe('Agendamento confirmado. Até breve!');

        await cancelTrackedConsumers();
      },
      20_000
    );

    it(
      'routes malformed JSON poison messages to confirmation.requests.dlq with reason header',
      async () => {
        const requestConsumer = new ConfirmationRequestConsumer(persistence, channelAdapter);
        const sub = await confirmChannel.consume(QUEUE_CONFIRMATION_REQUESTS, (msg) => {
          if (!msg) return;
          void requestConsumer.handle({
            content: msg.content,
            properties: { headers: msg.properties.headers as Record<string, unknown> },
            raw: msg,
          });
        });
        activeConsumerTags.push(sub.consumerTag);

        const poisonPayload = '{not-valid-json';
        confirmChannel.sendToQueue(
          QUEUE_CONFIRMATION_REQUESTS,
          Buffer.from(poisonPayload, 'utf8'),
          { persistent: true, contentType: 'application/json' }
        );
        await confirmChannel.waitForConfirms();

        const dlqMsg = await waitFor(async () => {
          const msg = await confirmChannel.get(dlqQueueName(QUEUE_CONFIRMATION_REQUESTS), {
            noAck: false,
          });
          return msg || null;
        });

        expect(dlqMsg.content.toString('utf8')).toBe(poisonPayload);
        expect(dlqMsg.properties.headers?.['x-dlq-reason']).toBe('invalid_json');
        confirmChannel.ack(dlqMsg);

        await cancelTrackedConsumers();
      },
      15_000
    );

    it(
      'retries transient consumer errors via real RabbitMQ TTL + DLX (retry.1 -> exchange -> main queue)',
      async () => {
        const session = await trackSession();
        const services = await serviceRepo.listActive();
        const apptId = randomUUID();

        await appointmentRepo.createWithOutbox({
          id: apptId,
          demoSessionId: session.session.id,
          clientId: session.visitor.id,
          serviceId: services[0].id,
          startsAt: futureHour(65, 14),
          endsAt: futureHour(65, 15),
          outboxEvent: {
            id: randomUUID(),
            type: 'appointment.confirmation.requested',
            payload: { note: 'retry-test' },
          },
          now: new Date(),
        });

        let attempts = 0;
        const flakyPersistence: WorkerPersistence = {
          async processConfirmationRequest(consumer, event, now) {
            attempts += 1;
            if (attempts === 1) {
              throw new Error('Simulated transient DB error');
            }
            return persistence.processConfirmationRequest(consumer, event, now);
          },
          processConfirmationReply: (c, e, n) => persistence.processConfirmationReply(c, e, n),
          recordAsyncError: (input) => persistence.recordAsyncError(input),
        };

        const consumer = new ConfirmationRequestConsumer(flakyPersistence, channelAdapter);
        const sub = await confirmChannel.consume(QUEUE_CONFIRMATION_REQUESTS, (msg) => {
          if (!msg) return;
          void consumer.handle({
            content: msg.content,
            properties: { headers: msg.properties.headers as Record<string, unknown> },
            raw: msg,
          });
        });
        activeConsumerTags.push(sub.consumerTag);

        const event = {
          eventId: randomUUID(),
          eventType: 'appointment.confirmation.requested',
          occurredAt: new Date().toISOString(),
          demoSessionId: session.session.id,
          appointmentId: apptId,
          appointmentVersion: 1,
        };
        confirmChannel.publish(
          CLINIC_EXCHANGE,
          'appointment.confirmation.requested',
          Buffer.from(JSON.stringify(event), 'utf8'),
          { persistent: true, contentType: 'application/json' }
        );
        await confirmChannel.waitForConfirms();

        // Confirm first attempt hit retry queue (5s TTL)
        const queuedForRetry = await waitFor(async () => {
          if (attempts < 1) return null;
          const info = await confirmChannel.checkQueue(
            retryQueueName(QUEUE_CONFIRMATION_REQUESTS, 1)
          );
          return info.messageCount >= 1 ? true : null;
        }, 5_000);
        expect(queuedForRetry).toBe(true);

        // Wait for RabbitMQ TTL dead-letter back into confirmation.requests and second delivery
        const processedAfterRetry = await waitFor(async () => {
          const row = await appointmentRepo.findById(session.session.id, apptId);
          return row && row.status === 'AGUARDANDO_CONFIRMACAO' ? row : null;
        }, 15_000);

        expect(attempts).toBe(2);
        expect(processedAfterRetry.status).toBe('AGUARDANDO_CONFIRMACAO');

        await cancelTrackedConsumers();
      },
      25_000
    );
  }
);
