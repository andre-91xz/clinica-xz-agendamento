import type {
  ConfirmationRequestEvent,
  WhatsappReplyReceivedEvent,
} from '../../src/messaging/contracts';

export interface IncomingBrokerMessage {
  content: Buffer;
  properties?: {
    headers?: Record<string, unknown>;
  };
  raw: unknown;
}

export type ConsumerProcessOutcome =
  | 'processed'
  | 'duplicate'
  | 'discarded_missing_session'
  | 'discarded_stale_or_invalid_state';

export interface WorkerPersistence {
  processConfirmationRequest(
    consumer: string,
    event: ConfirmationRequestEvent,
    now: Date
  ): Promise<ConsumerProcessOutcome>;
  processConfirmationReply(
    consumer: string,
    event: WhatsappReplyReceivedEvent,
    now: Date
  ): Promise<ConsumerProcessOutcome>;
  recordAsyncError(input: {
    demoSessionId: string;
    appointmentId: string;
    appointmentVersion: number;
    now: Date;
  }): Promise<void>;
}
