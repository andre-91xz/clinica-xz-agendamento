'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { formatInTimeZone } from 'date-fns-tz';
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCheck,
  ClipboardList,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  Send,
  UserRound,
  X,
} from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { useVisibilityPolling } from '@/hooks/use-visibility-polling';
import {
  CLINIC_TIMEZONE,
  formatCurrencyBrl,
  formatDateBr,
  formatDateTimeBr,
  formatTimeBr,
  todayInClinicIso,
} from '@/lib/format';

interface Client {
  id: string;
  name: string;
  phoneMasked: string;
  isVisitor: boolean;
  createdAt: string;
}

interface Appointment {
  id: string;
  clientId: string;
  serviceName: string;
  serviceDurationMinutes: number;
  servicePriceCents: number;
  startsAt: string;
  status: UiAppointmentStatus;
  version: number;
  createdAt: string;
}

interface ChatMessage {
  id: string;
  appointmentId: string;
  direction: 'CLINIC' | 'CLIENT';
  body: string;
  createdAt: string;
}

type Filter = 'todos' | 'pendentes' | 'confirmados' | 'encerrados';

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'pendentes', label: 'Pendentes' },
  { id: 'confirmados', label: 'Confirmados' },
  { id: 'encerrados', label: 'Encerrados' },
];

// Each conversation costs one request per poll; keep well below the read rate limit.
const MAX_THREADS = 6;
const POLL_INTERVAL_MS = 10_000;

function isActive(status: UiAppointmentStatus): boolean {
  return status === 'AGENDADO' || status === 'AGUARDANDO_CONFIRMACAO' || status === 'CONFIRMADO';
}

function displayName(name: string): string {
  return name.replace(/\s*\(.*?\)/g, '').trim();
}

function initials(name: string): string {
  const parts = displayName(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'C';
  return `${parts[0][0]}${parts.length > 1 ? parts[parts.length - 1][0] : ''}`.toUpperCase();
}

/** The appointment that needs attention: next active one, otherwise the latest. */
function focusAppointment(list: Appointment[]): Appointment | null {
  const byStart = [...list].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return byStart.find((a) => isActive(a.status)) ?? byStart[byStart.length - 1] ?? null;
}

function filterOf(appointment: Appointment | null): Filter {
  if (!appointment) return 'todos';
  if (appointment.status === 'CONFIRMADO') return 'confirmados';
  return isActive(appointment.status) ? 'pendentes' : 'encerrados';
}

function dayLabel(iso: string): string {
  const day = formatInTimeZone(new Date(iso), CLINIC_TIMEZONE, 'yyyy-MM-dd');
  const diff = Math.round((Date.parse(day) - Date.parse(todayInClinicIso())) / 86_400_000);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Amanhã';
  if (diff === -1) return 'Ontem';
  return formatDateBr(iso);
}

function Avatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--accent)] font-semibold text-white ${
        size === 'lg' ? 'h-20 w-20 text-2xl' : 'h-11 w-11 text-sm'
      }`}
    >
      {initials(name)}
    </span>
  );
}

export function CrmSplitView({ initialClientId }: { initialClientId?: string }) {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    reloadSession,
    authorizedFetch,
  } = useDemoSession();

  const [clients, setClients] = useState<Client[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(initialClientId ?? null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('todos');
  // Below lg only one pane is visible; below xl the profile replaces the conversation.
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(initialClientId));
  const [showProfile, setShowProfile] = useState(false);

  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(
    async (silent = false): Promise<number | void> => {
      if (!session) return;
      if (!silent) setLoading(true);
      try {
        const [clientsRes, apptRes] = await Promise.all([
          authorizedFetch('/api/clients?limit=50'),
          authorizedFetch('/api/appointments?scope=admin&limit=50'),
        ]);
        const limited = [clientsRes, apptRes].find((res) => res.status === 429);
        if (limited) {
          return Number(limited.headers.get('retry-after') ?? '10') * 1000;
        }
        if (!clientsRes.ok || !apptRes.ok) {
          throw new Error('Não foi possível carregar o CRM.');
        }
        const clientData = (await clientsRes.json()) as { items: Client[] };
        const apptData = (await apptRes.json()) as { items: Appointment[] };
        setClients(clientData.items);
        setAppointments(apptData.items);
        setSelectedId((prev) => prev ?? clientData.items[0]?.id ?? null);
        setLoadError(null);
      } catch (err) {
        if (!silent) {
          setLoadError(err instanceof Error ? err.message : 'Não foi possível carregar o CRM.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [authorizedFetch, session]
  );

  useEffect(() => {
    if (session) void load();
  }, [session, load]);

  const byClient = useMemo(() => {
    const map = new Map<string, Appointment[]>();
    for (const appt of appointments) {
      map.set(appt.clientId, [...(map.get(appt.clientId) ?? []), appt]);
    }
    return map;
  }, [appointments]);

  const selected = clients.find((c) => c.id === selectedId) ?? null;
  const history = useMemo(
    () =>
      [...(selectedId ? (byClient.get(selectedId) ?? []) : [])].sort((a, b) =>
        b.startsAt.localeCompare(a.startsAt)
      ),
    [byClient, selectedId]
  );
  const focus = focusAppointment(history);

  // Only the visitor has a simulated chat.
  const threadIds = selected?.isVisitor
    ? history
        .slice(0, MAX_THREADS)
        .map((a) => a.id)
        .join(',')
    : '';

  const loadMessages = useCallback(async (): Promise<void> => {
    if (!session || !threadIds) {
      setMessages([]);
      return;
    }
    const threads = await Promise.all(
      threadIds.split(',').map(async (id) => {
        const res = await authorizedFetch(`/api/chat?appointmentId=${encodeURIComponent(id)}`);
        if (!res.ok) return null;
        return ((await res.json()) as { messages: ChatMessage[] }).messages;
      })
    );
    // Keep what is on screen if any request failed.
    if (threads.every((t) => t !== null)) setMessages(threads.flatMap((t) => t ?? []));
  }, [authorizedFetch, session, threadIds]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useVisibilityPolling(
    async () => {
      const retry = await load(true);
      if (retry) return retry;
      await loadMessages();
    },
    { enabled: Boolean(session), intervalMs: POLL_INTERVAL_MS }
  );

  const timeline = useMemo(() => {
    if (!selected) return [];
    const events = history.map((appt) => ({
      key: `appt-${appt.id}`,
      at: appt.createdAt,
      appointment: appt as Appointment | null,
      message: null as ChatMessage | null,
    }));
    const chat = messages
      .filter((m) => history.some((a) => a.id === m.appointmentId))
      .map((m) => ({ key: m.id, at: m.createdAt, appointment: null, message: m }));
    return [...events, ...chat].sort((a, b) => a.at.localeCompare(b.at));
  }, [history, messages, selected]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [selectedId, timeline.length]);

  const visibleClients = clients.filter((client) => {
    if (!client.name.toLowerCase().includes(query.trim().toLowerCase())) return false;
    return filter === 'todos' || filterOf(focusAppointment(byClient.get(client.id) ?? [])) === filter;
  });

  function countFor(id: Filter): number {
    if (id === 'todos') return clients.length;
    return clients.filter((c) => filterOf(focusAppointment(byClient.get(c.id) ?? [])) === id).length;
  }

  function selectClient(id: string) {
    setSelectedId(id);
    setMobileShowThread(true);
    setShowProfile(false);
    setNotice(null);
  }

  async function requestConfirmation(appt: Appointment) {
    setSending(true);
    setNotice(null);
    try {
      const res = await authorizedFetch(`/api/appointments/${appt.id}/confirmation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion: appt.version }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setNotice({ error: true, text: body?.error ?? 'Não foi possível pedir a confirmação.' });
      } else {
        setNotice({
          error: false,
          text: 'Pedido registrado. A mensagem aparece aqui quando o worker processar.',
        });
      }
      await load(true);
    } catch {
      setNotice({ error: true, text: 'Falha de conexão ao pedir confirmação.' });
    } finally {
      setSending(false);
    }
  }

  const blocked = !sessionLoading && !session;

  if (blocked || loadError) {
    return (
      <div role="alert" className="m-6 rounded-2xl bg-[var(--status-danger-bg)] p-6 text-sm text-[var(--status-danger-fg)]">
        <p className="font-semibold">
          {loadError ?? sessionError ?? 'Não foi possível iniciar a sessão de demonstração.'}
        </p>
        <button
          type="button"
          onClick={() => void (blocked ? reloadSession() : load())}
          className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Tentar novamente
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div aria-busy="true" className="grid h-[70dvh] gap-px lg:h-dvh lg:grid-cols-[320px_1fr]">
        <div className="animate-pulse bg-[var(--muted)]" />
        <div className="hidden animate-pulse bg-[var(--muted)] lg:block" />
      </div>
    );
  }

  const canRequest = Boolean(selected?.isVisitor && focus && isActive(focus.status));
  const activeCount = history.filter((a) => isActive(a.status)).length;
  const totalValue = history
    .filter((a) => a.status !== 'CANCELADO')
    .reduce((sum, a) => sum + a.servicePriceCents, 0);

  return (
    <div className="h-[calc(100dvh-10rem)] min-h-[520px] bg-[var(--surface)] lg:grid lg:h-dvh lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[330px_minmax(0,1fr)_320px]">
      <h1 className="sr-only">CRM — central de relacionamento (demonstração)</h1>

      {/* Client list */}
      <aside
        aria-label="Clientes"
        className={`${mobileShowThread ? 'hidden lg:flex' : 'flex'} h-full min-h-0 flex-col border-r border-[var(--border)]`}
      >
        <div className="space-y-3 border-b border-[var(--border)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Buscar cliente pelo nome"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar cliente"
              className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--bg)] pl-10 pr-4 text-base"
            />
          </div>
          <div role="group" aria-label="Filtrar por situação" className="grid grid-cols-4 gap-1">
            {FILTERS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={`flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-xl text-[11px] font-semibold transition-colors ${
                  filter === id
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--ink-muted)] hover:bg-[var(--muted)]'
                }`}
              >
                <span className="text-base tabular-nums">{countFor(id)}</span>
                {label}
              </button>
            ))}
          </div>
        </div>

        <ul className="min-h-0 flex-1 overflow-y-auto">
          {visibleClients.length === 0 ? (
            <li className="p-6 text-center text-sm text-[var(--ink-muted)]">Nenhum cliente neste filtro.</li>
          ) : null}
          {visibleClients.map((client) => {
            const appt = focusAppointment(byClient.get(client.id) ?? []);
            const active = client.id === selectedId;
            return (
              <li key={client.id} className="border-b border-[var(--border)]">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectClient(client.id)}
                  className={`flex w-full cursor-pointer gap-3 px-3 py-3 text-left transition-colors ${
                    active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg)]'
                  }`}
                >
                  <Avatar name={client.name} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{displayName(client.name)}</span>
                      {appt ? (
                        <span className="shrink-0 text-xs tabular-nums text-[var(--ink-muted)]">
                          {dayLabel(appt.startsAt)}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--ink-muted)]">
                      {appt ? `${appt.serviceName} · ${formatTimeBr(appt.startsAt)}` : 'Sem consultas'}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {appt ? <StatusBadge status={appt.status} /> : null}
                      {client.isVisitor ? (
                        <span className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                          Visitante
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Conversation */}
      <section
        aria-label="Conversa"
        className={`${mobileShowThread ? 'flex' : 'hidden lg:flex'} ${showProfile ? '!hidden xl:!flex' : ''} h-full min-h-0 flex-col`}
      >
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-[var(--ink-muted)]">
            <UserRound className="h-8 w-8 opacity-50" aria-hidden="true" />
            <p>
              {selectedId
                ? 'Cliente não encontrado nesta sessão de demonstração.'
                : 'Selecione um cliente.'}
            </p>
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3 border-b border-[var(--border)] px-3 py-2.5">
              <button
                type="button"
                aria-label="Voltar para clientes"
                onClick={() => setMobileShowThread(false)}
                className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--muted)] lg:hidden"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <Avatar name={selected.name} />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-semibold">{displayName(selected.name)}</h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  {selected.isVisitor ? 'WhatsApp simulado' : 'Cliente fictício sem chat'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowProfile(true)}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-sm font-semibold hover:bg-[var(--muted)] xl:hidden"
              >
                <UserRound className="h-4 w-4" aria-hidden="true" />
                Ficha
              </button>
            </header>

            <div
              ref={scrollRef}
              aria-live="polite"
              className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[var(--wa-canvas-bg)] p-4 sm:px-6"
              style={{
                backgroundImage: 'radial-gradient(rgba(7, 94, 84, 0.08) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }}
            >
              {timeline.length === 0 ? (
                <p className="mx-auto w-fit rounded-lg bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--wa-meta-fg)]">
                  Nenhum registro para este cliente.
                </p>
              ) : null}
              {timeline.map(({ key, at, appointment, message }) =>
                appointment ? (
                  <p key={key} className="mx-auto w-fit max-w-full rounded-lg bg-[var(--surface)]/95 px-3 py-1.5 text-center text-xs text-[var(--wa-meta-fg)] shadow-sm">
                    <CalendarDays className="mr-1.5 inline h-3.5 w-3.5" aria-hidden="true" />
                    {dayLabel(at)} {formatTimeBr(at)} · Agendamento criado: {appointment.serviceName} para{' '}
                    {formatDateTimeBr(appointment.startsAt)}
                  </p>
                ) : message ? (
                  <div key={key} className={`flex ${message.direction === 'CLINIC' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm sm:max-w-[70%] ${
                        message.direction === 'CLINIC'
                          ? 'rounded-tr-sm bg-[var(--wa-bubble-out-bg)] text-[var(--wa-bubble-out-fg)]'
                          : 'rounded-tl-sm bg-[var(--wa-bubble-in-bg)] text-[var(--wa-bubble-in-fg)]'
                      }`}
                    >
                      <p className="text-[11px] font-semibold text-[var(--wa-header-bg)]">
                        {message.direction === 'CLINIC' ? 'Clínica XZ' : displayName(selected.name)}
                      </p>
                      <p className="leading-relaxed">{message.body}</p>
                      <p className="mt-1 flex items-center justify-end gap-1 text-[11px] tabular-nums text-[var(--wa-meta-fg)]">
                        {dayLabel(message.createdAt)} {formatTimeBr(message.createdAt)}
                        {message.direction === 'CLINIC' ? (
                          <CheckCheck className="h-3.5 w-3.5 text-[var(--wa-check-fg)]" aria-hidden="true" />
                        ) : null}
                      </p>
                    </div>
                  </div>
                ) : null
              )}
            </div>

            <footer className="space-y-2 border-t border-[var(--border)] bg-[var(--wa-panel-bg)] p-3">
              {notice ? (
                <p
                  role={notice.error ? 'alert' : 'status'}
                  className={`flex items-start gap-2 rounded-xl p-2.5 text-xs ${
                    notice.error
                      ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                      : 'bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)]'
                  }`}
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {notice.text}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--wa-meta-fg)]">
                  Simulação — nenhuma mensagem real é enviada.
                </p>
                <div className="flex flex-wrap gap-2">
                  {selected.isVisitor ? (
                    <Link
                      href={focus ? `/whatsapp?appointmentId=${focus.id}` : '/whatsapp'}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold"
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      Responder como cliente
                    </Link>
                  ) : null}
                  {canRequest && focus ? (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void requestConfirmation(focus)}
                      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      {sending ? 'Enviando...' : 'Pedir confirmação'}
                    </button>
                  ) : null}
                </div>
              </div>
            </footer>
          </>
        )}
      </section>

      {/* Contact profile */}
      {selected ? (
        <aside
          aria-label="Ficha do cliente"
          className={`${showProfile ? 'block' : 'hidden'} h-full min-h-0 overflow-y-auto border-l border-[var(--border)] xl:block`}
        >
          <button
            type="button"
            onClick={() => setShowProfile(false)}
            className="m-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-sm font-semibold xl:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            Fechar ficha
          </button>

          <div className="flex flex-col items-center gap-2 border-b border-[var(--border)] p-5 text-center">
            <Avatar name={selected.name} size="lg" />
            <h2 className="text-lg font-semibold">{displayName(selected.name)}</h2>
            <p className="flex items-center gap-1.5 text-sm text-[var(--ink-muted)]">
              <Phone className="h-4 w-4" aria-hidden="true" />
              {selected.phoneMasked}
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              Cliente desde {formatDateBr(selected.createdAt)} · contato fictício
            </p>
          </div>

          <dl className="grid grid-cols-3 divide-x divide-[var(--border)] border-b border-[var(--border)] text-center">
            {[
              ['Consultas', String(history.length)],
              ['Ativas', String(activeCount)],
              ['Valor ilustr.', formatCurrencyBrl(totalValue)],
            ].map(([label, value]) => (
              <div key={label} className="px-1 py-3">
                <dt className="text-[11px] text-[var(--ink-muted)]">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Atendimentos</h3>
              <Link
                href="/admin"
                className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[var(--accent)]"
              >
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
                Gerenciar no Admin
              </Link>
            </div>
            <ul className="space-y-2">
              {history.map((appt) => (
                <li key={appt.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold">{appt.serviceName}</p>
                    <p className="shrink-0 text-right text-xs tabular-nums text-[var(--ink-muted)]">
                      <span className="block font-semibold text-[var(--ink)]">{dayLabel(appt.startsAt)}</span>
                      {formatTimeBr(appt.startsAt)}
                    </p>
                  </div>
                  <p className="mt-1 text-xs tabular-nums text-[var(--ink-muted)]">
                    {appt.serviceDurationMinutes} min · {formatCurrencyBrl(appt.servicePriceCents)}
                  </p>
                  <div className="mt-2">
                    <StatusBadge status={appt.status} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
