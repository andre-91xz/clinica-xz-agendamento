export type AppointmentStatus =
  | 'AGENDADO'
  | 'AGUARDANDO_CONFIRMACAO'
  | 'CONFIRMADO'
  | 'CONCLUIDO'
  | 'CANCELADO';

export const APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  'AGENDADO',
  'AGUARDANDO_CONFIRMACAO',
  'CONFIRMADO',
  'CONCLUIDO',
  'CANCELADO',
] as const;

export const ACTIVE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  'AGENDADO',
  'AGUARDANDO_CONFIRMACAO',
  'CONFIRMADO',
] as const;

export function isAppointmentActive(status: AppointmentStatus): boolean {
  return ACTIVE_APPOINTMENT_STATUSES.includes(status);
}

export function canTransitionAppointmentStatus(
  from: AppointmentStatus,
  to: AppointmentStatus
): boolean {
  if (from === 'CONCLUIDO' || from === 'CANCELADO') {
    return false;
  }

  if (to === 'CANCELADO') {
    return true;
  }

  if (to === 'AGENDADO') {
    // Reschedule / reconfirmation resets any active appointment back to AGENDADO
    return isAppointmentActive(from);
  }

  if (from === 'AGENDADO' && to === 'AGUARDANDO_CONFIRMACAO') {
    return true;
  }

  if (from === 'AGUARDANDO_CONFIRMACAO' && to === 'CONFIRMADO') {
    return true;
  }

  if (from === 'CONFIRMADO' && to === 'CONCLUIDO') {
    return true;
  }

  return false;
}

export function canRescheduleAppointment(status: AppointmentStatus): boolean {
  return isAppointmentActive(status);
}

export function canRequestAppointmentConfirmation(
  status: AppointmentStatus,
  isVisitor: boolean
): boolean {
  return isVisitor && isAppointmentActive(status);
}
