import { addDays, isWeekend } from 'date-fns';
import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';
import { ValidationError } from '../auth/errors';

export const CLINIC_TIMEZONE = 'America/Sao_Paulo';
export const CLINIC_OPEN_HOUR = 9;
export const CLINIC_CLOSE_HOUR = 18;
export const SLOT_STEP_MINUTES = 30;
export const AVAILABILITY_WINDOW_DAYS = 30;

export interface TimeInterval {
  startsAt: Date;
  endsAt: Date;
}

export interface AvailableSlot {
  startsAt: string;
  endsAt: string;
  label: string;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseLocalDate(dateStr: string): Date {
  if (!DATE_REGEX.test(dateStr)) {
    throw new ValidationError('Formato de data inválido. Use AAAA-MM-DD.');
  }
  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const candidate = fromZonedTime(`${dateStr}T12:00:00`, CLINIC_TIMEZONE);
  const formattedBack = formatInTimeZone(candidate, CLINIC_TIMEZONE, 'yyyy-MM-dd');
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    formattedBack !== dateStr
  ) {
    throw new ValidationError('Data inválida.');
  }
  return candidate;
}

export function assertDateWithinWindow(dateStr: string, now: Date): void {
  parseLocalDate(dateStr);
  const todayLocalStr = formatInTimeZone(now, CLINIC_TIMEZONE, 'yyyy-MM-dd');
  const maxDate = addDays(toZonedTime(now, CLINIC_TIMEZONE), AVAILABILITY_WINDOW_DAYS);
  const maxLocalStr = formatInTimeZone(fromZonedTime(maxDate, CLINIC_TIMEZONE), CLINIC_TIMEZONE, 'yyyy-MM-dd');

  if (dateStr < todayLocalStr || dateStr > maxLocalStr) {
    throw new ValidationError(
      `Escolha uma data entre hoje e os próximos ${AVAILABILITY_WINDOW_DAYS} dias.`
    );
  }
}

export function isSlotWithinBusinessHours(
  startsAt: Date,
  durationMinutes: number,
  now: Date
): boolean {
  if (startsAt.getTime() <= now.getTime()) {
    return false;
  }

  const dateStr = formatInTimeZone(startsAt, CLINIC_TIMEZONE, 'yyyy-MM-dd');
  try {
    assertDateWithinWindow(dateStr, now);
  } catch {
    return false;
  }

  const zonedStart = toZonedTime(startsAt, CLINIC_TIMEZONE);
  if (isWeekend(zonedStart)) {
    return false;
  }

  const hour = Number(formatInTimeZone(startsAt, CLINIC_TIMEZONE, 'H'));
  const minute = Number(formatInTimeZone(startsAt, CLINIC_TIMEZONE, 'm'));
  const seconds = Number(formatInTimeZone(startsAt, CLINIC_TIMEZONE, 's'));
  if (seconds !== 0 || minute % SLOT_STEP_MINUTES !== 0) {
    return false;
  }

  const startMinutes = hour * 60 + minute;
  const endMinutes = startMinutes + durationMinutes;
  return (
    startMinutes >= CLINIC_OPEN_HOUR * 60 &&
    endMinutes <= CLINIC_CLOSE_HOUR * 60
  );
}

export function computeAvailableSlots(input: {
  date: string;
  durationMinutes: number;
  existingIntervals: TimeInterval[];
  now: Date;
}): AvailableSlot[] {
  assertDateWithinWindow(input.date, input.now);

  const sampleUtc = fromZonedTime(`${input.date}T12:00:00`, CLINIC_TIMEZONE);
  const sampleLocal = toZonedTime(sampleUtc, CLINIC_TIMEZONE);
  if (isWeekend(sampleLocal)) {
    return [];
  }

  const slots: AvailableSlot[] = [];
  const openMinutes = CLINIC_OPEN_HOUR * 60;
  const closeMinutes = CLINIC_CLOSE_HOUR * 60;

  for (
    let totalMinutes = openMinutes;
    totalMinutes + input.durationMinutes <= closeMinutes;
    totalMinutes += SLOT_STEP_MINUTES
  ) {
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
    const mm = String(totalMinutes % 60).padStart(2, '0');
    const startsAt = fromZonedTime(`${input.date}T${hh}:${mm}:00`, CLINIC_TIMEZONE);
    const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);

    if (startsAt.getTime() <= input.now.getTime()) {
      continue;
    }

    const overlaps = input.existingIntervals.some(
      (interval) =>
        startsAt.getTime() < interval.endsAt.getTime() &&
        endsAt.getTime() > interval.startsAt.getTime()
    );
    if (overlaps) {
      continue;
    }

    slots.push({
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      label: `${hh}:${mm}`,
    });
  }

  return slots;
}
