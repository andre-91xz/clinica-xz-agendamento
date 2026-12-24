'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Phone, RefreshCw } from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { formatDateTimeBr } from '@/lib/format';

interface ClientDetailData {
  client: {
    id: string;
    name: string;
    phoneMasked: string;
    isVisitor: boolean;
  };
  appointments: Array<{
    id: string;
    serviceName: string;
    startsAt: string;
    status: UiAppointmentStatus;
    version: number;
  }>;
}

export function CrmClientDetail({ clientId }: { clientId: string }) {
  const { session, authorizedFetch } = useDemoSession();
  const [data, setData] = useState<ClientDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setNotFound(false);
    setError(null);
    try {
      const res = await authorizedFetch(`/api/clients/${encodeURIComponent(clientId)}`);
      if (res.status === 404) {
        setNotFound(true);
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Não foi possível carregar a ficha do cliente.');
      }
      setData((await res.json()) as ClientDetailData);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível carregar a ficha do cliente.'
      );
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, clientId, session]);

  useEffect(() => {
    if (session) {
      void loadDetail();
    }
  }, [session, loadDetail]);

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <Link
        href="/crm"
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--accent)] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Voltar para o CRM
      </Link>

      {loading ? (
        <div className="mt-6 h-40 animate-pulse rounded-2xl bg-[var(--muted)]" aria-busy="true" />
      ) : notFound ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--muted)] p-8 text-center">
          <h1 className="text-2xl font-semibold text-[var(--ink)]">Cliente não encontrado</h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            Este registro não existe ou pertence a outra sessão de demonstração.
          </p>
        </div>
      ) : error ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-6 text-sm">
          <p className="text-[var(--status-danger-fg)]">{error}</p>
          <button
            type="button"
            onClick={() => void loadDetail()}
            className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : data ? (
        <>
          <div className="mt-4 border-b border-[var(--border)] pb-5">
            <h1 className="text-3xl font-semibold text-[var(--ink)]">{data.client.name}</h1>
            <p className="mt-2 flex items-center gap-2 text-sm text-[var(--ink-muted)]">
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span>Contato fictício: {data.client.phoneMasked}</span>
            </p>
          </div>

          <div className="mt-6">
            <h2 className="text-xl font-semibold text-[var(--ink)]">Histórico de atendimentos</h2>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              O pipeline exibe diretamente o status de cada agendamento (fonte única de verdade).
            </p>

            {data.appointments.length === 0 ? (
              <p className="mt-4 rounded-xl bg-[var(--muted)] p-5 text-sm text-[var(--ink-muted)]">
                Este cliente ainda não possui agendamentos registrados.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.appointments.map((appt) => (
                  <li
                    key={appt.id}
                    className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-semibold text-[var(--ink)]">{appt.serviceName}</p>
                      <p className="text-sm text-[var(--ink-muted)]">
                        {formatDateTimeBr(appt.startsAt)} (v{appt.version})
                      </p>
                    </div>
                    <StatusBadge status={appt.status} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
