import {
  CLINIC_EXCHANGE,
  QUEUE_CONFIRMATION_REPLIES,
  QUEUE_CONFIRMATION_REQUESTS,
  RETRY_DELAYS_MS,
  RETRY_ROUTING_KEYS,
  dlqQueueName,
  retryQueueName,
} from './contracts';

export interface AmqpChannelLike {
  assertExchange(
    exchange: string,
    type: string,
    options?: { durable?: boolean }
  ): Promise<unknown>;
  assertQueue(
    queue: string,
    options?: {
      durable?: boolean;
      arguments?: Record<string, unknown>;
    }
  ): Promise<unknown>;
  bindQueue(queue: string, source: string, pattern: string): Promise<unknown>;
  publish(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options?: {
      persistent?: boolean;
      contentType?: string;
      headers?: Record<string, unknown>;
    }
  ): boolean;
  sendToQueue(
    queue: string,
    content: Buffer,
    options?: {
      persistent?: boolean;
      contentType?: string;
      headers?: Record<string, unknown>;
    }
  ): boolean;
  waitForConfirms(): Promise<void>;
  ack(message: unknown): void;
}

export async function setupTopology(channel: AmqpChannelLike): Promise<void> {
  await channel.assertExchange(CLINIC_EXCHANGE, 'topic', { durable: true });

  await channel.assertQueue(QUEUE_CONFIRMATION_REQUESTS, { durable: true });
  await channel.bindQueue(QUEUE_CONFIRMATION_REQUESTS, CLINIC_EXCHANGE, 'appointment.created');
  await channel.bindQueue(
    QUEUE_CONFIRMATION_REQUESTS,
    CLINIC_EXCHANGE,
    'appointment.confirmation.requested'
  );
  await channel.bindQueue(
    QUEUE_CONFIRMATION_REQUESTS,
    CLINIC_EXCHANGE,
    RETRY_ROUTING_KEYS[QUEUE_CONFIRMATION_REQUESTS]
  );

  await channel.assertQueue(QUEUE_CONFIRMATION_REPLIES, { durable: true });
  await channel.bindQueue(QUEUE_CONFIRMATION_REPLIES, CLINIC_EXCHANGE, 'whatsapp.reply.received');
  await channel.bindQueue(
    QUEUE_CONFIRMATION_REPLIES,
    CLINIC_EXCHANGE,
    RETRY_ROUTING_KEYS[QUEUE_CONFIRMATION_REPLIES]
  );

  for (const baseQueue of [QUEUE_CONFIRMATION_REQUESTS, QUEUE_CONFIRMATION_REPLIES] as const) {
    for (let i = 0; i < RETRY_DELAYS_MS.length; i += 1) {
      const attempt = i + 1;
      await channel.assertQueue(retryQueueName(baseQueue, attempt), {
        durable: true,
        arguments: {
          'x-message-ttl': RETRY_DELAYS_MS[i],
          'x-dead-letter-exchange': CLINIC_EXCHANGE,
          'x-dead-letter-routing-key': RETRY_ROUTING_KEYS[baseQueue],
        },
      });
    }
    await channel.assertQueue(dlqQueueName(baseQueue), { durable: true });
  }
}
