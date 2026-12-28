import type {
  AppointmentRecord,
  ChatMessageRecord,
  ClientRecord,
  ServiceRecord,
} from '@/application/ports/repositories';

export function toChatMessageDTO(message: ChatMessageRecord) {
  return {
    id: message.id,
    appointmentId: message.appointmentId,
    appointmentVersion: message.appointmentVersion,
    direction: message.direction,
    kind: message.kind,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
  };
}

export function toClientDTO(client: ClientRecord) {
  return {
    id: client.id,
    name: client.name,
    phoneMasked: client.phoneMasked,
    isVisitor: client.isVisitor,
    createdAt: client.createdAt.toISOString(),
    appointmentCount: client.appointmentCount ?? 0,
  };
}

export function toServiceDTO(service: ServiceRecord) {
  return {
    id: service.id,
    slug: service.slug,
    name: service.name,
    durationMinutes: service.durationMinutes,
    priceCents: service.priceCents,
  };
}

export function toAppointmentDTO(appt: AppointmentRecord) {
  return {
    id: appt.id,
    clientId: appt.clientId,
    clientName: appt.clientName,
    clientPhoneMasked: appt.clientPhoneMasked,
    clientIsVisitor: appt.clientIsVisitor,
    serviceId: appt.serviceId,
    serviceName: appt.serviceName,
    serviceDurationMinutes: appt.serviceDurationMinutes,
    servicePriceCents: appt.servicePriceCents,
    startsAt: appt.startsAt.toISOString(),
    endsAt: appt.endsAt.toISOString(),
    status: appt.status,
    version: appt.version,
    createdAt: appt.createdAt.toISOString(),
    updatedAt: appt.updatedAt.toISOString(),
  };
}
