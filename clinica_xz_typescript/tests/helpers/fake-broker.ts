import type { AmqpChannelLike } from '@/messaging/topology';

export interface PublishedCall {
  exchange: string;
  routingKey: string;
  content: Buffer;
  options?: {
    persistent?: boolean;
    contentType?: string;
    headers?: Record<string, unknown>;
  };
}

export interface SentToQueueCall {
  queue: string;
  content: Buffer;
  options?: {
    persistent?: boolean;
    contentType?: string;
    headers?: Record<string, unknown>;
  };
}

export class FakeAmqpChannel implements AmqpChannelLike {
  exchanges = new Map<string, { type: string; options?: { durable?: boolean } }>();
  queues = new Map<string, { durable?: boolean; arguments?: Record<string, unknown> }>();
  bindings: Array<{ queue: string; source: string; pattern: string }> = [];
  published: PublishedCall[] = [];
  sentToQueue: SentToQueueCall[] = [];
  acked: unknown[] = [];
  failNextConfirm = false;

  async assertExchange(
    exchange: string,
    type: string,
    options?: { durable?: boolean }
  ): Promise<void> {
    this.exchanges.set(exchange, { type, options });
  }

  async assertQueue(
    queue: string,
    options?: { durable?: boolean; arguments?: Record<string, unknown> }
  ): Promise<void> {
    this.queues.set(queue, options ?? {});
  }

  async bindQueue(queue: string, source: string, pattern: string): Promise<void> {
    this.bindings.push({ queue, source, pattern });
  }

  publish(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options?: {
      persistent?: boolean;
      contentType?: string;
      headers?: Record<string, unknown>;
    }
  ): boolean {
    this.published.push({ exchange, routingKey, content, options });
    return true;
  }

  sendToQueue(
    queue: string,
    content: Buffer,
    options?: {
      persistent?: boolean;
      contentType?: string;
      headers?: Record<string, unknown>;
    }
  ): boolean {
    this.sentToQueue.push({ queue, content, options });
    return true;
  }

  async waitForConfirms(): Promise<void> {
    if (this.failNextConfirm) {
      this.failNextConfirm = false;
      throw new Error('Simulated broker nack/disconnect');
    }
  }

  ack(message: unknown): void {
    this.acked.push(message);
  }
}
