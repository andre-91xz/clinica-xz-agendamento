'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCheck,
  CalendarDays,
  FlaskConical,
  Info,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { useVisibilityPolling } from '@/hooks/use-visibility-polling';
import { formatCurrencyBrl, formatDateBr, formatDateTimeBr, formatTimeBr } from '@/lib/format';

interface ConversationSummary {
  id: string;
  serviceName: string;
  startsAt: string;
  status: UiAppointmentStatus;
  version: number;
  serviceDurationMinutes: number;
  servicePriceCents: number;
}

interface ChatMessageItem {
  id: string;
  appointmentId: string;
  appointmentVersion: number;
  direction: 'CLINIC' | 'CLIENT';
  kind: 'CONFIRMATION_REQUEST' | 'CLIENT_REPLY' | 'CONFIRMATION_RESULT';
  body: string;
  createdAt: string;
}

interface ChatThreadResponse {
  appointmentId: string;
  appointmentStatus: UiAppointmentStatus;
  appointmentVersion: number;
  pendingReply: boolean;
  processingError: { message: string; occurredAt: string } | null;
  messages: ChatMessageItem[];
}

const PENDING_TIMEOUT_MS = 30_000;

type Filter = 'todos' | 'pendentes' | 'confirmados' | 'encerrados';

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'pendentes', label: 'Pendentes' },
  { id: 'confirmados', label: 'Confirmados' },
  { id: 'encerrados', label: 'Encerrados' },
];

function matchesFilter(status: UiAppointmentStatus, filter: Filter): boolean {
  if (filter === 'todos') return true;
  if (filter === 'confirmados') return status === 'CONFIRMADO';
  if (filter === 'pendentes') {
    return status === 'AGENDADO' || status === 'AGUARDANDO_CONFIRMACAO';
  }
  return status === 'CONCLUIDO' || status === 'CANCELADO';
}

function generateIdempotencyKey(appointmentId: string, version: number): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `chat-${appointmentId.slice(0, 8)}-v${version}-${random}`;
}

function getServiceInitials(serviceName: string): string {
  const words = serviceName
    .trim()
    .split(/\s+/)
    .filter((word) => word && !/^(de|da|do)$/i.test(word));
  if (words.length === 0) return 'CL';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function WhatsappSimulator({ initialAppointmentId }: { initialAppointmentId?: string }) {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    reloadSession,
    authorizedFetch,
  } = useDemoSession();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialAppointmentId ?? null);
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(initialAppointmentId));
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [thread, setThread] = useState<ChatThreadResponse | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingSinceMs, setPendingSinceMs] = useState<number | null>(null);
  const [timedOut, setTimedOut] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('todos');
  const [showDetails, setShowDetails] = useState(false);

  const loadConversations = useCallback(
    async (silent = false): Promise<number | void> => {
      if (!session) return;
      if (!silent) {
        setListLoading(true);
        setListError(null);
      }
      try {
        const res = await authorizedFetch('/api/appointments?scope=mine&limit=50');
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '10');
          return Number.isFinite(retryAfter) ? retryAfter * 1000 : 10_000;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Não foi possível carregar as conversas.');
        }
        const data = (await res.json()) as { items: ConversationSummary[] };
        setConversations(data.items);
        setSelectedId((prev) => {
          if (prev && data.items.some((item) => item.id === prev)) return prev;
          return data.items[0]?.id ?? null;
        });
      } catch (err) {
        if (!silent) {
          setListError(
            err instanceof Error ? err.message : 'Não foi possível carregar as conversas.'
          );
        }
      } finally {
        if (!silent) setListLoading(false);
      }
    },
    [authorizedFetch, session]
  );

  const loadThread = useCallback(
    async (appointmentId: string, silent = false): Promise<number | void> => {
      if (!session) return;
      if (!silent) {
        setThreadLoading(true);
      }
      try {
        const res = await authorizedFetch(
          `/api/chat?appointmentId=${encodeURIComponent(appointmentId)}`
        );
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '10');
          setActionError(
            `Muitas consultas em sequência. Aguardando ${retryAfter}s antes de atualizar.`
          );
          return Number.isFinite(retryAfter) ? retryAfter * 1000 : 10_000;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Não foi possível carregar a conversa simulada.');
        }
        const data = (await res.json()) as ChatThreadResponse;
        setThread(data);

        if (data.pendingReply) {
          setPendingSinceMs((prev) => prev ?? Date.now());
        } else {
          setPendingSinceMs(null);
          setTimedOut(false);
        }
      } catch (err) {
        if (!silent) {
          setActionError(
            err instanceof Error
              ? err.message
              : 'Não foi possível carregar a conversa simulada.'
          );
        }
      } finally {
        if (!silent) setThreadLoading(false);
      }
    },
    [authorizedFetch, session]
  );

  useEffect(() => {
    if (session) {
      void loadConversations(false);
    }
  }, [session, loadConversations]);

  useEffect(() => {
    if (session && selectedId) {
      setActionError(null);
      setTimedOut(false);
      setPendingSinceMs(null);
      void loadThread(selectedId, false);
    }
  }, [session, selectedId, loadThread]);

  useVisibilityPolling(
    async () => {
      await loadConversations(true);
      if (selectedId) {
        return loadThread(selectedId, true);
      }
    },
    { enabled: Boolean(session), intervalMs: 5000 }
  );

  useEffect(() => {
    if (!pendingSinceMs) return;
    const elapsed = Date.now() - pendingSinceMs;
    const remaining = Math.max(0, PENDING_TIMEOUT_MS - elapsed);
    const timer = setTimeout(() => {
      setTimedOut(true);
    }, remaining);
    return () => clearTimeout(timer);
  }, [pendingSinceMs]);

  // Scroll only on a new message or conversation, so polling keeps the reading position.
  const messageCount = thread?.messages.length ?? 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread?.appointmentId, messageCount]);

  async function handleReply(reply: 'CONFIRMAR' | 'CANCELAR') {
    if (!thread || submitting || thread.pendingReply) return;
    setSubmitting(true);
    setActionError(null);
    try {
      const idempotencyKey = generateIdempotencyKey(
        thread.appointmentId,
        thread.appointmentVersion
      );
      const res = await authorizedFetch('/api/chat/replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appointmentId: thread.appointmentId,
          expectedVersion: thread.appointmentVersion,
          reply,
          idempotencyKey,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after') ?? '10';
        setActionError(
          `Limite temporário atingido. Aguarde ${retryAfter} segundos antes de tentar novamente.`
        );
        return;
      }
      if (!res.ok) {
        setActionError(body?.error ?? 'Não foi possível enviar sua resposta.');
        await loadThread(thread.appointmentId, true);
        return;
      }

      // N5: enter Processando state and wait for worker + polling to update final status.
      setPendingSinceMs(Date.now());
      setTimedOut(false);
      await loadThread(thread.appointmentId, true);
    } catch {
      setActionError('Falha de conexão ao registrar resposta simulada.');
    } finally {
      setSubmitting(false);
    }
  }

  const selectedConversation = conversations.find((c) => c.id === selectedId) ?? null;

  const canReply =
    Boolean(thread) &&
    thread?.appointmentStatus === 'AGUARDANDO_CONFIRMACAO' &&
    !thread.pendingReply &&
    !submitting;

  const visibleConversations = conversations.filter(
    (conv) =>
      matchesFilter(conv.status, filter) &&
      conv.serviceName.toLowerCase().includes(query.trim().toLowerCase())
  );

  const stateBox = 'm-6 rounded-2xl p-6 text-sm';
  const retryButton =
    'mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white';

  if (!sessionLoading && !session) {
    return (
      <div role="alert" className={`${stateBox} bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]`}>
        <p className="font-semibold">
          {sessionError ?? 'Não foi possível iniciar a sessão de demonstração.'}
        </p>
        <button type="button" onClick={() => void reloadSession()} className={retryButton}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Tentar novamente
        </button>
      </div>
    );
  }

  if (listLoading) {
    return (
      <div aria-busy="true" className="h-[70dvh] animate-pulse bg-[var(--muted)] lg:h-dvh" />
    );
  }

  if (listError) {
    return (
      <div className={`${stateBox} bg-[var(--muted)]`}>
        <p className="text-[var(--status-danger-fg)]">{listError}</p>
        <button type="button" onClick={() => void loadConversations(false)} className={retryButton}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Tentar novamente
        </button>
      </div>
    );
  }

  if (conversations.length === 0) {
    return (
      <div className={`${stateBox} border border-dashed border-[var(--border)] bg-[var(--muted)] text-center`}>
        <p className="text-[var(--ink-muted)]">
          Nenhuma conversa simulada encontrada. Agende um horário para iniciar o ciclo.
        </p>
        <Link href="/agendar" className={retryButton}>
          Agendar consulta
        </Link>
      </div>
    );
  }

  return (
    <div className="h-[calc(100dvh-10rem)] min-h-[520px] bg-[var(--surface)] lg:grid lg:h-dvh lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[330px_minmax(0,1fr)_320px]">
      <h1 className="sr-only">WhatsApp simulado</h1>

      <aside
        aria-label="Conversas por agendamento"
        className={`${mobileShowThread ? 'hidden lg:flex' : 'flex'} h-full min-h-0 flex-col border-r border-[var(--border)]`}
      >
        <div className="space-y-3 border-b border-[var(--border)] p-3">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
            <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Simulação local — nenhuma mensagem real é enviada
          </p>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Buscar conversa pelo serviço"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar conversa"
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
                <span className="text-base tabular-nums">
                  {conversations.filter((c) => matchesFilter(c.status, id)).length}
                </span>
                {label}
              </button>
            ))}
          </div>
        </div>

        <ul className="min-h-0 flex-1 overflow-y-auto">
          {visibleConversations.length === 0 ? (
            <li className="p-6 text-center text-sm text-[var(--ink-muted)]">Nenhuma conversa neste filtro.</li>
          ) : null}
          {visibleConversations.map((conv) => {
            const active = conv.id === selectedId;
            return (
              <li key={conv.id} className="border-b border-[var(--border)]">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedId(conv.id);
                    setMobileShowThread(true);
                    setShowDetails(false);
                  }}
                  className={`flex w-full cursor-pointer gap-3 px-3 py-3 text-left transition-colors ${
                    active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-semibold text-white"
                  >
                    {getServiceInitials(conv.serviceName)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{conv.serviceName}</span>
                    <span className="mt-0.5 block truncate text-xs tabular-nums text-[var(--ink-muted)]">
                      {formatDateTimeBr(conv.startsAt)}
                    </span>
                    <span className="mt-1.5 block">
                      <StatusBadge status={conv.status} />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <section
        aria-label="Conversa"
        className={`${mobileShowThread ? 'flex' : 'hidden lg:flex'} ${showDetails ? '!hidden xl:!flex' : ''} h-full min-h-0 flex-col bg-[var(--wa-canvas-bg)]`}
      >
        {threadLoading && !thread ? (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--wa-meta-fg)]">
            Carregando conversa simulada...
          </div>
        ) : thread ? (
          <>
            <header className="flex items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
              <button
                type="button"
                onClick={() => setMobileShowThread(false)}
                aria-label="Voltar para lista de conversas"
                className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--muted)] lg:hidden"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <span
                aria-hidden="true"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-semibold text-white"
              >
                XZ
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-semibold">Clínica XZ</h2>
                <p className="truncate text-xs text-[var(--ink-muted)]">
                  {selectedConversation?.serviceName ?? 'Conversa simulada'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDetails(true)}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-sm font-semibold hover:bg-[var(--muted)] xl:hidden"
              >
                <Info className="h-4 w-4" aria-hidden="true" />
                Detalhes
              </button>
            </header>

                {/* Chat canvas with subtle dot texture */}
                <div
                  ref={scrollRef}
                  aria-live="polite"
                  className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[var(--wa-canvas-bg)] p-4 sm:px-6"
                  style={{
                    backgroundImage:
                      'radial-gradient(rgba(7, 94, 84, 0.08) 1px, transparent 1px)',
                    backgroundSize: '20px 20px',
                  }}
                >
                  <div className="flex justify-center">
                    <p className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface)]/95 px-3 py-1 text-[11px] font-medium text-[var(--wa-meta-fg)] shadow-xs">
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--wa-header-bg)]" aria-hidden="true" />
                      <span>Ambiente de demonstração — mensagens simuladas localmente</span>
                    </p>
                  </div>

                  {thread.messages.length === 0 ? (
                    <div className="mx-auto max-w-md rounded-xl bg-[var(--wa-bubble-in-bg)] px-4 py-3 text-center text-sm text-[var(--wa-meta-fg)] shadow-xs">
                      Aguardando o worker gerar a mensagem automática de confirmação para este agendamento.
                    </div>
                  ) : (
                    thread.messages.map((msg) => {
                      const isClient = msg.direction === 'CLIENT';
                      const timeLabel = formatTimeBr(msg.createdAt);
                      return (
                        <div
                          key={msg.id}
                          className={isClient ? 'flex justify-end' : 'flex justify-start'}
                        >
                          <div
                            className={
                              isClient
                                ? 'max-w-[85%] rounded-2xl rounded-tr-sm bg-[var(--wa-bubble-out-bg)] px-3.5 py-2 text-sm text-[var(--wa-bubble-out-fg)] shadow-xs sm:max-w-[75%]'
                                : 'max-w-[85%] rounded-2xl rounded-tl-sm bg-[var(--wa-bubble-in-bg)] px-3.5 py-2 text-sm text-[var(--wa-bubble-in-fg)] shadow-xs sm:max-w-[75%]'
                            }
                          >
                            <p className="text-[11px] font-semibold text-[var(--wa-header-bg)]">
                              {isClient ? 'Cliente (simulação)' : 'Clínica XZ (simulação)'}
                            </p>
                            <p className="mt-0.5 leading-relaxed">{msg.body}</p>
                            <div className="mt-1 flex items-center justify-end gap-1 text-[11px] tabular-nums text-[var(--wa-meta-fg)]">
                              <span>{timeLabel}</span>
                              {isClient ? (
                                <CheckCheck
                                  className="h-3.5 w-3.5 text-[var(--wa-check-fg)]"
                                  aria-label="Mensagem registrada"
                                />
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Action bar */}
                <div className="space-y-3 border-t border-[var(--wa-border)] bg-[var(--wa-panel-bg)] p-4">
                  {actionError ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-fg)]"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{actionError}</span>
                    </div>
                  ) : null}

                  {thread.processingError ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-fg)]"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <div>
                        <p>{thread.processingError.message}</p>
                        <Link href="/admin" className="mt-1 inline-block font-semibold underline">
                          Abrir painel Admin
                        </Link>
                      </div>
                    </div>
                  ) : null}

                  {thread.pendingReply ? (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl bg-[var(--status-warn-bg)] p-3 text-xs text-[var(--status-warn-fg)]"
                    >
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                      <div>
                        <p className="font-semibold">Processando...</p>
                        <p className="mt-0.5">
                          Sua resposta foi registrada na fila. O status mudará assim que o worker concluir a atualização no banco.
                        </p>
                        {timedOut ? (
                          <p className="mt-1 font-medium">
                            O processamento está demorando mais que o esperado. Atualize a página ou{' '}
                            <Link href="/admin" className="underline">
                              solicite nova confirmação no Admin
                            </Link>
                            .
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {thread.appointmentStatus === 'AGUARDANDO_CONFIRMACAO' ? (
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={!canReply}
                        onClick={() => void handleReply('CONFIRMAR')}
                        className="min-h-11 cursor-pointer rounded-xl bg-[#065F46] px-5 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {submitting || thread.pendingReply ? 'Processando...' : 'Confirmar'}
                      </button>
                      <button
                        type="button"
                        disabled={!canReply}
                        onClick={() => void handleReply('CANCELAR')}
                        className="min-h-11 cursor-pointer rounded-xl bg-[#991B1B] px-5 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {submitting || thread.pendingReply ? 'Processando...' : 'Cancelar'}
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--wa-meta-fg)]">
                      Nenhuma ação pendente para o status atual desta consulta.
                    </p>
                  )}
                </div>
          </>
        ) : null}
      </section>

      {selectedConversation ? (
        <aside
          aria-label="Detalhes da consulta"
          className={`${showDetails ? 'block' : 'hidden'} h-full min-h-0 overflow-y-auto border-l border-[var(--border)] xl:block`}
        >
          <button
            type="button"
            onClick={() => setShowDetails(false)}
            className="m-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-sm font-semibold xl:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            Fechar detalhes
          </button>

          <div className="flex flex-col items-center gap-2 border-b border-[var(--border)] p-5 text-center">
            <span
              aria-hidden="true"
              className="inline-flex h-20 w-20 items-center justify-center rounded-full bg-[var(--accent)] text-2xl font-semibold text-white"
            >
              {getServiceInitials(selectedConversation.serviceName)}
            </span>
            <h2 className="text-lg font-semibold">{selectedConversation.serviceName}</h2>
            <StatusBadge status={selectedConversation.status} />
          </div>

          <dl className="divide-y divide-[var(--border)] border-b border-[var(--border)] px-4 text-sm">
            {[
              ['Data', formatDateBr(selectedConversation.startsAt)],
              ['Horário', formatTimeBr(selectedConversation.startsAt)],
              ['Duração', `${selectedConversation.serviceDurationMinutes} min`],
              ['Valor ilustrativo', formatCurrencyBrl(selectedConversation.servicePriceCents)],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 py-3">
                <dt className="text-[var(--ink-muted)]">{label}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="p-3">
            <Link
              href="/minhas-consultas"
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--muted)]"
            >
              <CalendarDays className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              Minhas consultas
            </Link>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
