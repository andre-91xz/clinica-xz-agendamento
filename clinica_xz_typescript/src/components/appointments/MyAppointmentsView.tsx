'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, MessageSquare, RefreshCw } from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { useVisibilityPolling } from '@/hooks/use-visibility-polling';
import { formatDateTimeBr } from '@/lib/format';

export interface AppointmentItem {
  id: string;
  clientId: string;
  clientName: string;
  clientIsVisitor: boolean;
  serviceId: string;
  serviceName: string;
  serviceDurationMinutes: number;
  servicePriceCents: number;
  startsAt: string;
  endsAt: string;
  status: UiAppointmentStatus;
  version: number;
}

export function MyAppointmentsView() {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    reloadSession,
    authorizedFetch,
  } = useDemoSession();
  const [items, setItems] = useState<AppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAppointments = useCallback(
    async (silent = false): Promise<number | void> => {
      if (!session) return;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await authorizedFetch('/api/appointments?scope=mine&limit=50');
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '10');
          return Number.isFinite(retryAfter) ? retryAfter * 1000 : 10_000;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Não foi possível carregar suas consultas.');
        }
        const data = (await res.json()) as { items: AppointmentItem[] };
        setItems(data.items);
        setError(null);
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Não foi possível carregar suas consultas.'
          );
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [authorizedFetch, session]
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

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-[var(--ink)]">Minhas consultas</h1>
          <p className="mt-1 text-base text-[var(--ink-muted)]">
            Apenas consultas do visitante nesta sessão. O status atualiza automaticamente a cada 5 segundos.
          </p>
        </div>
        <Link
          href="/agendar"
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          <CalendarPlus className="h-4 w-4" aria-hidden="true" />
          Novo agendamento
        </Link>
      </div>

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
            className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : loading ? (
        <div className="mt-6 space-y-3" aria-busy="true">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--muted)]"
            />
          ))}
        </div>
      ) : error ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-6 text-sm">
          <p className="font-medium text-[var(--status-danger-fg)]">{error}</p>
          <button
            type="button"
            onClick={() => void loadAppointments(false)}
            className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--muted)] p-8 text-center">
          <h2 className="text-lg font-semibold text-[var(--ink)]">Você ainda não possui consultas</h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Escolha um serviço fictício e reserve seu primeiro horário na demonstração.
          </p>
          <Link
            href="/agendar"
            className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            Agendar consulta
          </Link>
        </div>
      ) : (
        <ul className="mt-6 space-y-4" aria-live="polite">
          {items.map((appt) => (
            <li
              key={appt.id}
              className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <h2 className="text-lg font-semibold text-[var(--ink)]">{appt.serviceName}</h2>
                <p className="mt-1 text-sm text-[var(--ink-muted)]">
                  {formatDateTimeBr(appt.startsAt)} ({appt.serviceDurationMinutes} min)
                </p>
                <div className="mt-2">
                  <StatusBadge status={appt.status} />
                </div>
              </div>

              <Link
                href={`/whatsapp?appointmentId=${encodeURIComponent(appt.id)}`}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--muted)]"
              >
                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                Abrir conversa simulada
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
