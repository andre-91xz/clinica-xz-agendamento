'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CalendarDays,
  ClipboardList,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  User,
  X,
} from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { formatDateTimeBr } from '@/lib/format';

interface ClientListItem {
  id: string;
  name: string;
  phoneMasked: string;
  isVisitor: boolean;
  appointmentCount?: number;
}

interface ClientDetailData {
  client: {
    id: string;
    name: string;
    phoneMasked: string;
    isVisitor: boolean;
    appointmentCount?: number;
  };
  appointments: Array<{
    id: string;
    serviceName: string;
    startsAt: string;
    status: UiAppointmentStatus;
    version: number;
  }>;
}

function getInitials(name: string): string {
  const parts = name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'C';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function CrmSplitView({ initialClientId }: { initialClientId?: string }) {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    reloadSession,
    authorizedFetch,
  } = useDemoSession();
  const [items, setItems] = useState<ClientListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(initialClientId ?? null);
  const [mobileShowDetail, setMobileShowDetail] = useState(Boolean(initialClientId));

  const [detail, setDetail] = useState<ClientDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailNotFound, setDetailNotFound] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadClients = useCallback(async () => {
    if (!session) return;
    setListLoading(true);
    setListError(null);
    try {
      const res = await authorizedFetch('/api/clients?limit=50');
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Não foi possível carregar os clientes.');
      }
      const data = (await res.json()) as { items: ClientListItem[] };
      setItems(data.items);
      setSelectedId((prev) => {
        if (prev && data.items.some((item) => item.id === prev)) return prev;
        if (initialClientId && data.items.some((item) => item.id === initialClientId)) {
          return initialClientId;
        }
        return data.items[0]?.id ?? null;
      });
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Não foi possível carregar os clientes.');
    } finally {
      setListLoading(false);
    }
  }, [authorizedFetch, initialClientId, session]);

  useEffect(() => {
    if (session) {
      void loadClients();
    }
  }, [session, loadClients]);

  const fetchDetail = useCallback(
    async (clientId: string, signal: { cancelled: boolean }) => {
      if (!session) return;
      setDetailLoading(true);
      setDetailNotFound(false);
      setDetailError(null);
      try {
        const res = await authorizedFetch(`/api/clients/${encodeURIComponent(clientId)}`);
        if (signal.cancelled) return;
        if (res.status === 404) {
          setDetail(null);
          setDetailNotFound(true);
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Não foi possível carregar a ficha do cliente.');
        }
        const data = (await res.json()) as ClientDetailData;
        if (!signal.cancelled) {
          setDetail(data);
        }
      } catch (err) {
        if (!signal.cancelled) {
          setDetail(null);
          setDetailError(
            err instanceof Error ? err.message : 'Não foi possível carregar a ficha do cliente.'
          );
        }
      } finally {
        if (!signal.cancelled) {
          setDetailLoading(false);
        }
      }
    },
    [authorizedFetch, session]
  );

  useEffect(() => {
    if (!session || !selectedId) return;
    const signal = { cancelled: false };
    void fetchDetail(selectedId, signal);
    return () => {
      signal.cancelled = true;
    };
  }, [session, selectedId, fetchDetail]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return items;
    return items.filter((client) => client.name.toLowerCase().includes(query));
  }, [items, searchQuery]);

  const stats = useMemo(() => {
    if (!detail) return { total: 0, confirmedOrDone: 0, pending: 0 };
    const total = detail.appointments.length;
    const confirmedOrDone = detail.appointments.filter(
      (a) => a.status === 'CONFIRMADO' || a.status === 'CONCLUIDO'
    ).length;
    const pending = detail.appointments.filter(
      (a) => a.status === 'AGENDADO' || a.status === 'AGUARDANDO_CONFIRMACAO'
    ).length;
    return { total, confirmedOrDone, pending };
  }, [detail]);

  function handleSelectClient(clientId: string) {
    setSelectedId(clientId);
    setMobileShowDetail(true);
  }

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm sm:p-8">
      <div className="border-b border-[var(--border)] pb-5">
        <h1 className="text-3xl font-semibold text-[var(--ink)]">CRM (demo)</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)] sm:text-base">
          Clientes fictícios em duas colunas. O histórico reflete exatamente o status real da agenda (fonte única de verdade).
        </p>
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
            className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : listLoading ? (
        <div className="mt-6 grid gap-6 lg:grid-cols-[320px_1fr]" aria-busy="true">
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-20 animate-pulse rounded-2xl bg-[var(--muted)]" />
            ))}
          </div>
          <div className="hidden h-72 animate-pulse rounded-2xl bg-[var(--muted)] lg:block" />
        </div>
      ) : listError ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-6 text-sm">
          <p className="text-[var(--status-danger-fg)]">{listError}</p>
          <button
            type="button"
            onClick={() => void loadClients()}
            className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--muted)] p-8 text-center text-sm text-[var(--ink-muted)]">
          Nenhum cliente fictício encontrado nesta sessão.
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[320px_1fr]">
          {/* Master column: search + clients list */}
          <div
            className={
              mobileShowDetail
                ? 'hidden flex-col gap-4 lg:flex'
                : 'flex flex-col gap-4'
            }
          >
            <div>
              <label
                htmlFor="crm-client-search"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]"
              >
                Buscar cliente
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <input
                  id="crm-client-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Digite o nome..."
                  className="min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-10 text-base text-[var(--ink)] placeholder:text-[var(--ink-muted)]/70"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Limpar busca"
                    className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--muted)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--muted)] p-5 text-center text-sm text-[var(--ink-muted)]">
                Nenhum cliente encontrado para &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <ul className="space-y-2.5" aria-label="Lista de clientes">
                {filteredItems.map((client) => {
                  const selected = client.id === selectedId;
                  const count = client.appointmentCount ?? 0;
                  const countLabel = count === 1 ? '1 consulta' : `${count} consultas`;
                  return (
                    <li key={client.id}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => handleSelectClient(client.id)}
                        className={
                          selected
                            ? 'flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-2xl border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-3.5 text-left transition-colors'
                            : 'flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--muted)]'
                        }
                      >
                        <span
                          className={
                            selected
                              ? 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-semibold text-white'
                              : 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]'
                          }
                          aria-hidden="true"
                        >
                          {getInitials(client.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-[var(--ink)]">
                              {client.name}
                            </span>
                            {client.isVisitor ? (
                              <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] border border-[var(--border)]">
                                Visitante
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                            <span className="truncate">{client.phoneMasked}</span>
                            <span className="shrink-0 font-medium tabular-nums">
                              {countLabel}
                            </span>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Detail column: profile + shortcuts + read-only history */}
          <div
            className={
              mobileShowDetail
                ? 'rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-5 sm:p-6'
                : 'hidden rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-5 sm:p-6 lg:block'
            }
          >
            <button
              type="button"
              onClick={() => setMobileShowDetail(false)}
              className="mb-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--muted)] lg:hidden"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Voltar para clientes</span>
            </button>

            {!selectedId ? (
              <div className="flex min-h-64 flex-col items-center justify-center text-center text-sm text-[var(--ink-muted)]">
                <User className="mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
                <p>Selecione um cliente na lista ao lado para ver a ficha e o histórico.</p>
              </div>
            ) : detailLoading ? (
              <div className="space-y-4" aria-busy="true">
                <div className="h-20 animate-pulse rounded-2xl bg-[var(--surface)]" />
                <div className="grid grid-cols-3 gap-3">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-16 animate-pulse rounded-xl bg-[var(--surface)]" />
                  ))}
                </div>
                <div className="h-40 animate-pulse rounded-2xl bg-[var(--surface)]" />
              </div>
            ) : detailNotFound ? (
              <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
                <h2 className="text-xl font-semibold text-[var(--ink)]">Cliente não encontrado</h2>
                <p className="mt-2 text-sm text-[var(--ink-muted)]">
                  Este registro não existe ou pertence a outra sessão de demonstração.
                </p>
              </div>
            ) : detailError ? (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm">
                <p className="text-[var(--status-danger-fg)]">{detailError}</p>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedId) {
                      void fetchDetail(selectedId, { cancelled: false });
                    }
                  }}
                  className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Tentar novamente
                </button>
              </div>
            ) : detail ? (
              <div className="space-y-6">
                <div className="flex flex-col gap-4 border-b border-[var(--border)] pb-5 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-2xl font-semibold text-[var(--ink)]">
                        {detail.client.name}
                      </h2>
                      {detail.client.isVisitor ? (
                        <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
                          Visitante desta sessão
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 flex items-center gap-2 text-sm text-[var(--ink-muted)]">
                      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Contato fictício: {detail.client.phoneMasked}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Link
                      href="/admin"
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--muted)]"
                    >
                      <ClipboardList className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                      <span>Gerenciar no Admin</span>
                    </Link>
                    {detail.client.isVisitor ? (
                      <Link
                        href="/whatsapp"
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                      >
                        <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Abrir WhatsApp simulado</span>
                      </Link>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                    <p className="text-xs text-[var(--ink-muted)]">Total</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--ink)]">
                      {stats.total}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                    <p className="text-xs text-[var(--ink-muted)]">Confirmadas</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--status-ok-fg)]">
                      {stats.confirmedOrDone}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                    <p className="text-xs text-[var(--ink-muted)]">Pendentes</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--status-warn-fg)]">
                      {stats.pending}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-semibold text-[var(--ink)]">
                    Histórico de atendimentos
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                    Somente leitura — o status é atualizado automaticamente a partir da agenda principal.
                  </p>

                  {detail.appointments.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--ink-muted)]">
                      <CalendarDays className="mx-auto mb-2 h-6 w-6 opacity-50" aria-hidden="true" />
                      <p>Este cliente ainda não possui agendamentos registrados.</p>
                    </div>
                  ) : (
                    <ul className="mt-4 space-y-3">
                      {detail.appointments.map((appt) => (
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
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={appt.status} />
                            {detail.client.isVisitor ? (
                              <Link
                                href={`/whatsapp?appointmentId=${encodeURIComponent(appt.id)}`}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                              >
                                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                                Conversa
                              </Link>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
