import { z } from 'zod';

export const CLINIC_EXCHANGE = 'clinic.events';
export const QUEUE_CONFIRMATION_REQUESTS = 'confirmation.requests';
export const QUEUE_CONFIRMATION_REPLIES = 'confirmation.replies';

export const RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;
export const MAX_RETRY_ATTEMPTS = 3;

export const RETRY_ROUTING_KEYS: Record<
  typeof QUEUE_CONFIRMATION_REQUESTS | typeof QUEUE_CONFIRMATION_REPLIES,
  string
> = {
  [QUEUE_CONFIRMATION_REQUESTS]: 'confirmation.requests.retry',
  [QUEUE_CONFIRMATION_REPLIES]: 'confirmation.replies.retry',
};

export function retryQueueName(baseQueue: string, attempt: number): string {
  return `${baseQueue}.retry.${attempt}`;
}

export function dlqQueueName(baseQueue: string): string {
  return `${baseQueue}.dlq`;
}

export const AppointmentCreatedEventSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.literal('appointment.created'),
  occurredAt: z.string().datetime({ offset: true }),
  demoSessionId: z.string().uuid(),
  appointmentId: z.string().uuid(),
  appointmentVersion: z.number().int().min(1),
});

export const AppointmentConfirmationRequestedEventSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.literal('appointment.confirmation.requested'),
  occurredAt: z.string().datetime({ offset: true }),
  demoSessionId: z.string().uuid(),
  appointmentId: z.string().uuid(),
  appointmentVersion: z.number().int().min(1),
});

export const WhatsappReplyReceivedEventSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.literal('whatsapp.reply.received'),
  occurredAt: z.string().datetime({ offset: true }),
  demoSessionId: z.string().uuid(),
  appointmentId: z.string().uuid(),
  appointmentVersion: z.number().int().min(1),
  reply: z.enum(['CONFIRMAR', 'CANCELAR']),
});

export const ClinicEventEnvelopeSchema = z.discriminatedUnion('eventType', [
  AppointmentCreatedEventSchema,
  AppointmentConfirmationRequestedEventSchema,
  WhatsappReplyReceivedEventSchema,
]);

export type AppointmentCreatedEvent = z.infer<typeof AppointmentCreatedEventSchema>;
export type AppointmentConfirmationRequestedEvent = z.infer<
  typeof AppointmentConfirmationRequestedEventSchema
>;
export type WhatsappReplyReceivedEvent = z.infer<typeof WhatsappReplyReceivedEventSchema>;
export type ClinicEventEnvelope = z.infer<typeof ClinicEventEnvelopeSchema>;
export type ConfirmationRequestEvent =
  | AppointmentCreatedEvent
  | AppointmentConfirmationRequestedEvent;
