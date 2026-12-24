import amqp, { type ConsumeMessage } from 'amqplib';
import { PrismaClient } from '@prisma/client';
import {
  QUEUE_CONFIRMATION_REPLIES,
  QUEUE_CONFIRMATION_REQUESTS,
} from '../src/messaging/contracts';
import { setupTopology, type AmqpChannelLike } from '../src/messaging/topology';
import { logger } from '../src/shared/logger';
import { runCleanupBatch } from './cleanup';
import { ConfirmationReplyConsumer } from './consumers/confirmation-reply.consumer';
import { ConfirmationRequestConsumer } from './consumers/confirmation-request.consumer';
import { PrismaWorkerPersistence } from './consumers/prisma-worker-persistence';
import { OutboxPublisher, PrismaOutboxStore } from './publisher';

const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

export function nextReconnectDelayMs(attempt: number): number {
  const delay = MIN_BACKOFF_MS * 2 ** Math.max(0, attempt);
  return Math.min(delay, MAX_BACKOFF_MS);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function startWorker(): Promise<void> {
  const rabbitUrl = process.env.RABBITMQ_URL;
  if (!rabbitUrl) {
    throw new Error('RABBITMQ_URL environment variable is required.');
  }

  const prisma = new PrismaClient();
  const outboxStore = new PrismaOutboxStore(prisma);
  const persistence = new PrismaWorkerPersistence(prisma);

  let stopping = false;
  let attempt = 0;

  const cleanupInitialTimer = setTimeout(() => {
    void runCleanupBatch(prisma).catch((error) =>
      logger.error('cleanup_timer_failed', { error })
    );
  }, 30_000);
  cleanupInitialTimer.unref();

  const cleanupInterval = setInterval(() => {
    void runCleanupBatch(prisma).catch((error) =>
      logger.error('cleanup_timer_failed', { error })
    );
  }, 60 * 60 * 1000);
  cleanupInterval.unref();

  const telemetryInterval = setInterval(() => {
    void outboxStore
      .countPending()
      .then((pendingCount) => {
        logger.info('outbox_pending_telemetry', { pendingCount });
      })
      .catch((error) => logger.error('outbox_telemetry_failed', { error }));
  }, 60_000);
  telemetryInterval.unref();

  const requestShutdown = () => {
    stopping = true;
    clearTimeout(cleanupInitialTimer);
    clearInterval(cleanupInterval);
    clearInterval(telemetryInterval);
  };
  process.on('SIGINT', requestShutdown);
  process.on('SIGTERM', requestShutdown);

  while (!stopping) {
    let conn: Awaited<ReturnType<typeof amqp.connect>> | null = null;
    try {
      conn = await amqp.connect(rabbitUrl);
      const confirmChannel = await conn.createConfirmChannel();
      await confirmChannel.prefetch(10);

      const channelAdapter: AmqpChannelLike = {
        assertExchange: (e, t, o) => confirmChannel.assertExchange(e, t, o),
        assertQueue: (q, o) => confirmChannel.assertQueue(q, o),
        bindQueue: (q, s, p) => confirmChannel.bindQueue(q, s, p),
        publish: (e, r, c, o) => confirmChannel.publish(e, r, c, o),
        sendToQueue: (q, c, o) => confirmChannel.sendToQueue(q, c, o),
        waitForConfirms: () => confirmChannel.waitForConfirms(),
        ack: (m) => confirmChannel.ack(m as ConsumeMessage),
      };

      await setupTopology(channelAdapter);
      attempt = 0;
      logger.info('worker_connected', { queues: [QUEUE_CONFIRMATION_REQUESTS, QUEUE_CONFIRMATION_REPLIES] });

      const requestConsumer = new ConfirmationRequestConsumer(persistence, channelAdapter);
      const replyConsumer = new ConfirmationReplyConsumer(persistence, channelAdapter);
      const publisher = new OutboxPublisher(outboxStore, channelAdapter);

      await confirmChannel.consume(QUEUE_CONFIRMATION_REQUESTS, (msg) => {
        if (!msg) return;
        void requestConsumer.handle({
          content: msg.content,
          properties: { headers: msg.properties.headers as Record<string, unknown> },
          raw: msg,
        });
      });

      await confirmChannel.consume(QUEUE_CONFIRMATION_REPLIES, (msg) => {
        if (!msg) return;
        void replyConsumer.handle({
          content: msg.content,
          properties: { headers: msg.properties.headers as Record<string, unknown> },
          raw: msg,
        });
      });

      const closed = new Promise<void>((resolve) => {
        conn?.once('close', () => resolve());
        conn?.once('error', () => resolve());
      });

      while (!stopping) {
        await publisher.runBatch().catch((error) => {
          logger.error('outbox_publish_failed', { error });
        });
        const raced = await Promise.race([
          closed.then(() => 'closed' as const),
          sleep(1_000).then(() => 'tick' as const),
        ]);
        if (raced === 'closed') break;
      }
    } catch (error) {
      const waitMs = nextReconnectDelayMs(attempt);
      attempt += 1;
      logger.warn('worker_reconnecting', { waitMs, attempt, error });
      await sleep(waitMs);
    } finally {
      await conn?.close().catch(() => undefined);
    }
  }

  await prisma.$disconnect();
}

if (require.main === module) {
  void startWorker();
}
