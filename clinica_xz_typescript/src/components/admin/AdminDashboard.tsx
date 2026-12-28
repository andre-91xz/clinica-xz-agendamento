'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import {
  canRequestAppointmentConfirmation,
  canRescheduleAppointment,
} from '@/domain/appointments/appointment-entity';
import { useDemoSession } from '@/hooks/use-demo-session';
import { useVisibilityPolling } from '@/hooks/use-visibility-polling';
import { formatDateTimeBr, todayInClinicIso } from '@/lib/format';

interface AdminAppointmentItem {
  id: string;
  clientId: string;
  clientName: string;
  clientPhoneMasked: string;
  clientIsVisitor: boolean;
  serviceId: string;
  serviceName: string;
  serviceDurationMinutes: number;
  startsAt: string;
  endsAt: string;
  status: UiAppointmentStatus;
  version: number;
}

interface SlotItem {
  startsAt: string;
  endsAt: string;
  label: string;
}

export function AdminDashboard() {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    reloadSession,
    authorizedFetch,
  } = useDemoSession();
  const [items, setItems] = useState<AdminAppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [cancelTarget, setCancelTarget] = useState<AdminAppointmentItem | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<AdminAppointmentItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>(() => todayInClinicIso());
  const [rescheduleSlots, setRescheduleSlots] = useState<SlotItem[]>([]);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);

  const loadAppointments = useCallback(
    async (silent = false): Promise<number | void> => {
      if (!session) return;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const params = new URLSearchParams({ scope: 'admin', limit: '50' });
        if (dateFilter) params.set('date', dateFilter);
        if (statusFilter) params.set('status', statusFilter);

        const res = await authorizedFetch(`/api/appointments?${params.toString()}`);
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '10');
          return Number.isFinite(retryAfter) ? retryAfter * 1000 : 10_000;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Não foi possível carregar a agenda.');
        }
        const data = (await res.json()) as { items: AdminAppointmentItem[] };
        setItems(data.items);
        setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Não foi possível carregar a agenda.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [authorizedFetch, dateFilter, session, statusFilter]
  );

  useEffect(() => {
    if (session) {
      void loadAppointments(false);
    }
  }, [session, loadAppointments]);

  useVisibilityPolling(() => loadAppointments(true), {
    enabled: Boolean(session),
    intervalMs: 5000,
  });

  const loadRescheduleSlots = useCallback(
    async (serviceId: string, date: string) => {
      setRescheduleLoading(true);
      try {
        const res = await authorizedFetch(
          `/api/availability?serviceId=${encodeURIComponent(serviceId)}&date=${encodeURIComponent(date)}`
        );
        if (!res.ok) {
          setRescheduleSlots([]);
          return;
        }
        const data = (await res.json()) as { slots: SlotItem[] };
        setRescheduleSlots(data.slots);
      } finally {
        setRescheduleLoading(false);
      }
    },
    [authorizedFetch]
  );

  useEffect(() => {
    if (rescheduleTarget && rescheduleDate) {
      void loadRescheduleSlots(rescheduleTarget.serviceId, rescheduleDate);
    }
  }, [rescheduleTarget, rescheduleDate, loadRescheduleSlots]);

  async function handleStatusAction(
    appt: AdminAppointmentItem,
    action: 'cancel' | 'complete'
  ) {
    setBusyId(appt.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await authorizedFetch(`/api/appointments/${appt.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, expectedVersion: appt.version }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setActionError(body?.error ?? 'Não foi possível atualizar o status.');
        await loadAppointments(true);
        return;
      }
      setActionNotice(
        action === 'cancel' ? 'Agendamento cancelado.' : 'Agendamento marcado como concluído.'
      );
      setCancelTarget(null);
      await loadAppointments(true);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRequestConfirmation(appt: AdminAppointmentItem) {
    setBusyId(appt.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await authorizedFetch(`/api/appointments/${appt.id}/confirmation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion: appt.version }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setActionError(body?.error ?? 'Não foi possível solicitar nova confirmação.');
        await loadAppointments(true);
        return;
      }
      setActionNotice(
        'Nova confirmação solicitada. O pedido aparecerá em breve no WhatsApp simulado.'
      );
      await loadAppointments(true);
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReschedule(startsAt: string) {
    if (!rescheduleTarget) return;
    setBusyId(rescheduleTarget.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await authorizedFetch(`/api/appointments/${rescheduleTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reschedule',
          expectedVersion: rescheduleTarget.version,
          startsAt,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setActionError(body?.error ?? 'Não foi possível remarcar o agendamento.');
        await loadRescheduleSlots(rescheduleTarget.serviceId, rescheduleDate);
        await loadAppointments(true);
        return;
      }
      setActionNotice('Agendamento remarcado.');
      setRescheduleTarget(null);
      await loadAppointments(true);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <div className="border-b border-[var(--border)] pb-5">
        <h1 className="text-3xl font-semibold text-[var(--ink)]">Painel administrativo (demo)</h1>
        <p className="mt-1 text-base text-[var(--ink-muted)]">
          Gerencie agendamentos apenas da sua sessão demonstrativa. Esta não é uma conta administrativa real.
        </p>
      </div>

      <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-4 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="admin-date-filter" className="block text-xs font-semibold text-[var(--ink)]">
            Filtrar por data
          </label>
          <input
            id="admin-date-filter"
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="admin-status-filter" className="block text-xs font-semibold text-[var(--ink)]">
            Filtrar por status
          </label>
          <select
            id="admin-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
          >
            <option value="">Todos os status</option>
            <option value="AGENDADO">Agendado</option>
            <option value="AGUARDANDO_CONFIRMACAO">Aguardando confirmação</option>
            <option value="CONFIRMADO">Confirmado</option>
            <option value="CONCLUIDO">Concluído</option>
            <option value="CANCELADO">Cancelado</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => {
            setDateFilter('');
            setStatusFilter('');
          }}
          className="min-h-11 cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--accent-soft)]"
        >
          Limpar filtros
        </button>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-2 rounded-xl border border-[#FCA5A5] bg-[var(--status-danger-bg)] p-4 text-sm text-[var(--status-danger-fg)]"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      ) : null}

      {actionNotice ? (
        <div
          role="status"
          className="mt-5 flex items-start gap-2 rounded-xl border border-[#6EE7B7] bg-[var(--status-ok-bg)] p-4 text-sm text-[var(--status-ok-fg)]"
        >
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{actionNotice}</span>
        </div>
      ) : null}

      {!sessionLoading && !session ? (
        <div
          role="alert"
          className="mt-6 rounded-2xl border border-[#FCA5A5] bg-[var(--status-danger-bg)] p-6 text-sm text-[var(--status-danger-fg)]"
        >
          <p className="font-semibold">
            {sessionError ?? 'Não foi possível iniciar a sessão de demonstração.'}
          </p>
          <button
            type="button"
            onClick={() => void reloadSession()}
            className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : loading ? (
        <div className="mt-6 space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-2xl bg-[var(--muted)]" />
          ))}
        </div>
      ) : error ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-6 text-sm">
          <p className="text-[var(--status-danger-fg)]">{error}</p>
          <button
            type="button"
            onClick={() => void loadAppointments(false)}
            className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--muted)] p-8 text-center text-sm text-[var(--ink-muted)]">
          Nenhum agendamento encontrado para os filtros atuais.
        </div>
      ) : (
        <ul className="mt-6 space-y-4">
          {items.map((appt) => {
            const canReschedule = canRescheduleAppointment(appt.status);
            const canCancel = canRescheduleAppointment(appt.status);
            const canComplete = appt.status === 'CONFIRMADO';
            const canConfirm = canRequestAppointmentConfirmation(
              appt.status,
              appt.clientIsVisitor
            );
            const isBusy = busyId === appt.id;

            return (
              <li
                key={appt.id}
                className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/crm/${encodeURIComponent(appt.clientId)}`}
                        className="text-lg font-semibold text-[var(--ink)] underline-offset-2 hover:underline"
                      >
                        {appt.clientName}
                      </Link>
                      {!appt.clientIsVisitor ? (
                        <span className="rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-muted)]">
                          Cliente fictício (sem chat simulado)
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-sm text-[var(--ink-muted)]">
                      {appt.serviceName} — {formatDateTimeBr(appt.startsAt)} (v{appt.version})
                    </p>
                  </div>
                  <StatusBadge status={appt.status} />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!canConfirm || isBusy}
                    onClick={() => void handleRequestConfirmation(appt)}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Solicitar confirmação
                  </button>
                  <button
                    type="button"
                    disabled={!canReschedule || isBusy}
                    onClick={() => {
                      setRescheduleTarget(appt);
                      setRescheduleDate(todayInClinicIso(new Date(appt.startsAt)));
                      setActionError(null);
                    }}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    Remarcar
                  </button>
                  <button
                    type="button"
                    disabled={!canComplete || isBusy}
                    onClick={() => void handleStatusAction(appt, 'complete')}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[#6EE7B7] bg-[var(--status-ok-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-ok-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Concluir
                  </button>
                  <button
                    type="button"
                    disabled={!canCancel || isBusy}
                    onClick={() => setCancelTarget(appt)}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[#FCA5A5] bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Cancelar
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancelar agendamento?"
        description={
          cancelTarget
            ? `Tem certeza de que deseja cancelar ${cancelTarget.serviceName} de ${cancelTarget.clientName}? O horário voltará a ficar livre na agenda.`
            : ''
        }
        confirmLabel="Confirmar cancelamento"
        danger
        busy={busyId === cancelTarget?.id}
        onConfirm={() => {
          if (cancelTarget) void handleStatusAction(cancelTarget, 'cancel');
        }}
        onCancel={() => setCancelTarget(null)}
      />

      {rescheduleTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="presentation"
          onClick={() => setRescheduleTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Remarcar agendamento"
            className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-semibold text-[var(--ink)]">Remarcar agendamento</h2>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              {rescheduleTarget.clientName} — {rescheduleTarget.serviceName}
            </p>
            <div className="mt-4">
              <label htmlFor="reschedule-date" className="block text-sm font-medium text-[var(--ink)]">
                Nova data
              </label>
              <input
                id="reschedule-date"
                type="date"
                value={rescheduleDate}
                onChange={(e) => setRescheduleDate(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </div>
            <div className="mt-4">
              <p className="text-sm font-medium text-[var(--ink)]">Horários disponíveis</p>
              {rescheduleLoading ? (
                <p className="mt-2 text-sm text-[var(--ink-muted)]">Consultando disponibilidade...</p>
              ) : rescheduleSlots.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--ink-muted)]">
                  Nenhum horário disponível nesta data.
                </p>
              ) : (
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {rescheduleSlots.map((slot) => (
                    <button
                      key={slot.startsAt}
                      type="button"
                      disabled={busyId === rescheduleTarget.id}
                      onClick={() => void handleConfirmReschedule(slot.startsAt)}
                      className="min-h-11 cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--ink)] tabular-nums hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="min-h-11 cursor-pointer rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--ink)]"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
