import { z } from 'zod';
import {
  AppointmentConfirmationRequestedEventSchema,
  AppointmentCreatedEventSchema,
  MAX_RETRY_ATTEMPTS,
  QUEUE_CONFIRMATION_REQUESTS,
  dlqQueueName,
  retryQueueName,
} from '../../src/messaging/contracts';
import type { AmqpChannelLike } from '../../src/messaging/topology';
import { logger } from '../../src/shared/logger';
import type { IncomingBrokerMessage, WorkerPersistence } from './types';

const RequestEventSchema = z.discriminatedUnion('eventType', [
  AppointmentCreatedEventSchema,
  AppointmentConfirmationRequestedEventSchema,
]);

export const CONFIRMATION_REQUEST_CONSUMER_NAME = 'confirmation.requests.consumer';

export class ConfirmationRequestConsumer {
  constructor(
    private readonly persistence: WorkerPersistence,
    private readonly channel: AmqpChannelLike,
    private readonly now: () => Date = () => new Date()
  ) {}

  async handle(msg: IncomingBrokerMessage): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(msg.content.toString('utf8'));
    } catch {
      await this.sendToDlq(msg, 'invalid_json');
      return;
    }

    const parsed = RequestEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      await this.sendToDlq(msg, 'invalid_schema');
      return;
    }

    const event = parsed.data;
    try {
      const outcome = await this.persistence.processConfirmationRequest(
        CONFIRMATION_REQUEST_CONSUMER_NAME,
        event,
        this.now()
      );
      logger.info('confirmation_request_handled', {
        eventId: event.eventId,
        eventType: event.eventType,
        outcome,
      });
      this.channel.ack(msg.raw);
    } catch (error) {
      await this.handleTransientFailure(msg, event.demoSessionId, event.appointmentId, event.appointmentVersion, event.eventId, event.eventType, error);
    }
  }

  private async handleTransientFailure(
    msg: IncomingBrokerMessage,
    demoSessionId: string,
    appointmentId: string,
    appointmentVersion: number,
    eventId: string,
    eventType: string,
    error: unknown
  ): Promise<void> {
    const rawRetry = msg.properties?.headers?.['x-retry-count'];
    const currentRetry = typeof rawRetry === 'number' && Number.isFinite(rawRetry) ? rawRetry : 0;

    if (currentRetry < MAX_RETRY_ATTEMPTS) {
      const nextRetry = currentRetry + 1;
      this.channel.sendToQueue(retryQueueName(QUEUE_CONFIRMATION_REQUESTS, nextRetry), msg.content, {
        persistent: true,
        contentType: 'application/json',
        headers: {
          ...(msg.properties?.headers ?? {}),
          'x-retry-count': nextRetry,
        },
      });
      await this.channel.waitForConfirms();
      this.channel.ack(msg.raw);
      logger.warn('confirmation_request_retried', {
        eventId,
        eventType,
        queue: QUEUE_CONFIRMATION_REQUESTS,
        retryAttempt: nextRetry,
        error,
      });
      return;
    }

    await this.sendToDlq(msg, 'max_retries_exceeded', { eventId, eventType });
    await this.persistence.recordAsyncError({
      demoSessionId,
      appointmentId,
      appointmentVersion,
      now: this.now(),
    });
  }

  private async sendToDlq(
    msg: IncomingBrokerMessage,
    reasonCode: string,
    meta?: { eventId?: string; eventType?: string }
  ): Promise<void> {
    const dlq = dlqQueueName(QUEUE_CONFIRMATION_REQUESTS);
    this.channel.sendToQueue(dlq, msg.content, {
      persistent: true,
      contentType: 'application/json',
      headers: {
        ...(msg.properties?.headers ?? {}),
        'x-dlq-reason': reasonCode,
      },
    });
    await this.channel.waitForConfirms();
    this.channel.ack(msg.raw);
    logger.error('message_routed_to_dlq', {
      queue: dlq,
      reasonCode,
      eventId: meta?.eventId,
      eventType: meta?.eventType,
    });
  }
}
