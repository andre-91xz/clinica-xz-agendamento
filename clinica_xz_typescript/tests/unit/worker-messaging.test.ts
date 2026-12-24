import { describe, expect, it } from 'vitest';
import {
  CLINIC_EXCHANGE,
  QUEUE_CONFIRMATION_REPLIES,
  QUEUE_CONFIRMATION_REQUESTS,
  RETRY_ROUTING_KEYS,
  dlqQueueName,
  retryQueueName,
} from '@/messaging/contracts';
import { setupTopology } from '@/messaging/topology';
import { ConfirmationReplyConsumer } from '../../worker/consumers/confirmation-reply.consumer';
import { ConfirmationRequestConsumer } from '../../worker/consumers/confirmation-request.consumer';
import type { ConsumerProcessOutcome, WorkerPersistence } from '../../worker/consumers/types';
import { nextReconnectDelayMs } from '../../worker/index';
import { OutboxPublisher, type ClaimedOutboxRow, type OutboxStore } from '../../worker/publisher';
import { FakeAmqpChannel } from '../helpers/fake-broker';

describe('Worker messaging topology, publisher and retry/DLQ', () => {
  it('MSG-01 marks outbox rows published only after RabbitMQ publisher confirm succeeds', async () => {
    const channel = new FakeAmqpChannel();
    const row: ClaimedOutboxRow = {
      id: '11111111-1111-4111-8111-111111111111',
      demoSessionId: '22222222-2222-4222-8222-222222222222',
      type: 'appointment.created',
      payload: {
        eventId: '11111111-1111-4111-8111-111111111111',
        eventType: 'appointment.created',
      },
    };
    const publishedIds: string[] = [];
    const store: OutboxStore = {
      claimPending: async () => [row],
      markPublished: async (ids) => {
        publishedIds.push(...ids);
      },
      countPending: async () => 1,
    };

    const publisher = new OutboxPublisher(store, channel);

    channel.failNextConfirm = true;
    await expect(publisher.runBatch()).rejects.toThrow('Simulated broker nack/disconnect');
    expect(publishedIds).toEqual([]);

    const count = await publisher.runBatch();
    expect(count).toBe(1);
    expect(publishedIds).toEqual([row.id]);
    expect(channel.published[0]?.exchange).toBe(CLINIC_EXCHANGE);
    expect(channel.published[0]?.options?.persistent).toBe(true);
  });

  it('MSG-02 declares durable exchange, main queues, dedicated retry routing keys and DLQs', async () => {
    const channel = new FakeAmqpChannel();
    await setupTopology(channel);

    expect(channel.exchanges.get(CLINIC_EXCHANGE)).toEqual({
      type: 'topic',
      options: { durable: true },
    });

    expect(channel.bindings).toContainEqual({
      queue: QUEUE_CONFIRMATION_REQUESTS,
      source: CLINIC_EXCHANGE,
      pattern: 'appointment.created',
    });
    expect(channel.bindings).toContainEqual({
      queue: QUEUE_CONFIRMATION_REQUESTS,
      source: CLINIC_EXCHANGE,
      pattern: 'appointment.confirmation.requested',
    });
    expect(channel.bindings).toContainEqual({
      queue: QUEUE_CONFIRMATION_REQUESTS,
      source: CLINIC_EXCHANGE,
      pattern: RETRY_ROUTING_KEYS[QUEUE_CONFIRMATION_REQUESTS],
    });
    expect(channel.bindings).toContainEqual({
      queue: QUEUE_CONFIRMATION_REPLIES,
      source: CLINIC_EXCHANGE,
      pattern: RETRY_ROUTING_KEYS[QUEUE_CONFIRMATION_REPLIES],
    });

    const reqRetry1 = channel.queues.get(retryQueueName(QUEUE_CONFIRMATION_REQUESTS, 1));
    const reqRetry2 = channel.queues.get(retryQueueName(QUEUE_CONFIRMATION_REQUESTS, 2));
    const reqRetry3 = channel.queues.get(retryQueueName(QUEUE_CONFIRMATION_REQUESTS, 3));
    expect(reqRetry1?.arguments?.['x-message-ttl']).toBe(5_000);
    expect(reqRetry2?.arguments?.['x-message-ttl']).toBe(30_000);
    expect(reqRetry3?.arguments?.['x-message-ttl']).toBe(120_000);
    expect(reqRetry1?.arguments?.['x-dead-letter-routing-key']).toBe(
      RETRY_ROUTING_KEYS[QUEUE_CONFIRMATION_REQUESTS]
    );
    expect(channel.queues.has(dlqQueueName(QUEUE_CONFIRMATION_REQUESTS))).toBe(true);
    expect(channel.queues.has(dlqQueueName(QUEUE_CONFIRMATION_REPLIES))).toBe(true);
  });

  it('MSG-02 sends invalid payloads directly to DLQ without retrying', async () => {
    const channel = new FakeAmqpChannel();
    const persistence: WorkerPersistence = {
      processConfirmationRequest: async () => 'processed',
      processConfirmationReply: async () => 'processed',
      recordAsyncError: async () => undefined,
    };
    const consumer = new ConfirmationRequestConsumer(persistence, channel);

    const raw = { id: 'bad-json' };
    await consumer.handle({ content: Buffer.from('{bad', 'utf8'), raw });

    expect(channel.sentToQueue).toHaveLength(1);
    expect(channel.sentToQueue[0]?.queue).toBe(dlqQueueName(QUEUE_CONFIRMATION_REQUESTS));
    expect(channel.acked).toContain(raw);
  });

  it('MSG-06 retries transient failures up to 3 times, records async error on DLQ and grows reconnect backoff', async () => {
    const channel = new FakeAmqpChannel();
    const recordedErrors: Array<{ appointmentId: string; appointmentVersion: number }> = [];
    const persistence: WorkerPersistence = {
      processConfirmationRequest: async () => 'processed' as ConsumerProcessOutcome,
      processConfirmationReply: async () => {
        throw new Error('DB temporarily down');
      },
      recordAsyncError: async (input) => {
        recordedErrors.push({
          appointmentId: input.appointmentId,
          appointmentVersion: input.appointmentVersion,
        });
      },
    };
    const consumer = new ConfirmationReplyConsumer(persistence, channel);
    const validEvent = JSON.stringify({
      eventId: '11111111-1111-4111-8111-111111111111',
      eventType: 'whatsapp.reply.received',
      occurredAt: '2026-12-24T13:00:00.000Z',
      demoSessionId: '22222222-2222-4222-8222-222222222222',
      appointmentId: '33333333-3333-4333-8333-333333333333',
      appointmentVersion: 1,
      reply: 'CONFIRMAR',
    });

    await consumer.handle({ content: Buffer.from(validEvent, 'utf8'), properties: { headers: {} }, raw: 'm1' });
    expect(channel.sentToQueue[0]?.queue).toBe(retryQueueName(QUEUE_CONFIRMATION_REPLIES, 1));
    expect(channel.sentToQueue[0]?.options?.headers?.['x-retry-count']).toBe(1);

    await consumer.handle({
      content: Buffer.from(validEvent, 'utf8'),
      properties: { headers: { 'x-retry-count': 3 } },
      raw: 'm4',
    });
    expect(channel.sentToQueue[1]?.queue).toBe(dlqQueueName(QUEUE_CONFIRMATION_REPLIES));
    expect(recordedErrors).toEqual([
      { appointmentId: '33333333-3333-4333-8333-333333333333', appointmentVersion: 1 },
    ]);

    expect(nextReconnectDelayMs(0)).toBe(1_000);
    expect(nextReconnectDelayMs(1)).toBe(2_000);
    expect(nextReconnectDelayMs(10)).toBe(30_000);
  });
});
