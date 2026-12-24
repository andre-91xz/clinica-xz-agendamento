import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Sparkles,
  XCircle,
} from 'lucide-react';

export type UiAppointmentStatus =
  | 'AGENDADO'
  | 'AGUARDANDO_CONFIRMACAO'
  | 'CONFIRMADO'
  | 'CONCLUIDO'
  | 'CANCELADO';

const STATUS_META: Record<
  UiAppointmentStatus,
  {
    label: string;
    bg: string;
    fg: string;
    Icon: typeof CalendarClock;
  }
> = {
  AGENDADO: {
    label: 'Agendado',
    bg: 'var(--status-info-bg)',
    fg: 'var(--status-info-fg)',
    Icon: CalendarClock,
  },
  AGUARDANDO_CONFIRMACAO: {
    label: 'Aguardando confirmação',
    bg: 'var(--status-warn-bg)',
    fg: 'var(--status-warn-fg)',
    Icon: Clock,
  },
  CONFIRMADO: {
    label: 'Confirmado',
    bg: 'var(--status-ok-bg)',
    fg: 'var(--status-ok-fg)',
    Icon: CheckCircle2,
  },
  CONCLUIDO: {
    label: 'Concluído',
    bg: 'var(--status-neutral-bg)',
    fg: 'var(--status-neutral-fg)',
    Icon: Sparkles,
  },
  CANCELADO: {
    label: 'Cancelado',
    bg: 'var(--status-danger-bg)',
    fg: 'var(--status-danger-fg)',
    Icon: XCircle,
  },
};

export function StatusBadge({ status }: { status: UiAppointmentStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.Icon;

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      style={{ backgroundColor: meta.bg, color: meta.fg }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
