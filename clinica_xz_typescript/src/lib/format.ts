import { formatInTimeZone } from 'date-fns-tz';

export const CLINIC_TIMEZONE = 'America/Sao_Paulo';

export function formatCurrencyBrl(priceCents: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(priceCents / 100);
}

export function formatDateTimeBr(isoUtc: string): string {
  return formatInTimeZone(new Date(isoUtc), CLINIC_TIMEZONE, "dd/MM/yyyy 'às' HH:mm");
}

export function formatTimeBr(isoUtc: string): string {
  return formatInTimeZone(new Date(isoUtc), CLINIC_TIMEZONE, 'HH:mm');
}

export function formatDateBr(isoOrDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) {
    const [year, month, day] = isoOrDate.split('-');
    return `${day}/${month}/${year}`;
  }
  return formatInTimeZone(new Date(isoOrDate), CLINIC_TIMEZONE, 'dd/MM/yyyy');
}

export function todayInClinicIso(now: Date = new Date()): string {
  return formatInTimeZone(now, CLINIC_TIMEZONE, 'yyyy-MM-dd');
}
