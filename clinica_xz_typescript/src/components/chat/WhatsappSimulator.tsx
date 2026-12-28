'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCheck,
  FlaskConical,
  Loader2,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { useVisibilityPolling } from '@/hooks/use-visibility-polling';
import { formatDateTimeBr, formatTimeBr } from '@/lib/format';

interface ConversationSummary {
  id: string;
  serviceName: string;
  startsAt: string;
  status: UiAppointmentStatus;
  version: number;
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

function generateIdempotencyKey(appointmentId: string, version: number): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `chat-${appointmentId.slice(0, 8)}-v${version}-${random}`;
}

function getServiceInitials(serviceName: string): string {
  const words = serviceName.trim().split(/\s+/).filter(Boolean);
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

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm sm:p-8">
      <div className="border-b border-[var(--border)] pb-5">
        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
          <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Simulação local — nenhuma mensagem real é enviada</span>
        </div>
        <h1 className="mt-3 text-3xl font-semibold text-[var(--ink)]">WhatsApp simulado</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)] sm:text-base">
          Simulador visual das confirmações do cliente persistidas no PostgreSQL e processadas pelo worker via RabbitMQ.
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
        <div className="mt-6 h-80 animate-pulse rounded-2xl bg-[var(--muted)]" aria-busy="true" />
      ) : listError ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-6 text-sm">
          <p className="text-[var(--status-danger-fg)]">{listError}</p>
          <button
            type="button"
            onClick={() => void loadConversations(false)}
            className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : conversations.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--muted)] p-8 text-center">
          <p className="text-sm text-[var(--ink-muted)]">
            Nenhuma conversa simulada encontrada. Agende um horário para iniciar o ciclo.
          </p>
          <Link
            href="/agendar"
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            Agendar consulta
          </Link>
        </div>
      ) : (
        <div className="mt-6 overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--surface)] shadow-sm lg:grid lg:min-h-[540px] lg:grid-cols-[310px_1fr]">
          {/* Conversations list panel */}
          <aside
            aria-label="Conversas por agendamento"
            className={
              mobileShowThread
                ? 'hidden border-r border-[var(--wa-border)] bg-[var(--surface)] lg:flex lg:flex-col'
                : 'flex flex-col border-[var(--wa-border)] bg-[var(--surface)] lg:border-r'
            }
          >
            <div className="flex items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-panel-bg)] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--wa-header-bg)] text-xs font-bold text-[var(--wa-header-fg)]">
                  CL
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--wa-bubble-in-fg)]">Conversas</p>
                  <p className="text-[11px] text-[var(--wa-meta-fg)]">Ambiente simulado</p>
                </div>
              </div>
              <span className="rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--wa-meta-fg)]">
                {conversations.length}
              </span>
            </div>

            <div className="divide-y divide-[var(--wa-border)]/70 overflow-y-auto">
              {conversations.map((conv) => {
                const active = conv.id === selectedId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedId(conv.id);
                      setMobileShowThread(true);
                    }}
                    className={
                      active
                        ? 'flex w-full cursor-pointer items-start gap-3 border-l-4 border-l-[var(--wa-header-bg)] bg-[var(--wa-list-active)] px-3.5 py-3.5 text-left transition-colors'
                        : 'flex w-full cursor-pointer items-start gap-3 border-l-4 border-l-transparent bg-[var(--surface)] px-3.5 py-3.5 text-left transition-colors hover:bg-[var(--wa-panel-bg)]'
                    }
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--wa-header-bg)]/12 text-xs font-bold text-[var(--wa-header-bg)]"
                    >
                      {getServiceInitials(conv.serviceName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--wa-bubble-in-fg)]">
                          {conv.serviceName}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--wa-meta-fg)]">
                        {formatDateTimeBr(conv.startsAt)}
                      </p>
                      <div className="mt-2">
                        <StatusBadge status={conv.status} />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Active WhatsApp-styled thread */}
          <div
            className={
              mobileShowThread
                ? 'flex min-h-[480px] flex-col bg-[var(--wa-canvas-bg)]'
                : 'hidden min-h-[480px] flex-col bg-[var(--wa-canvas-bg)] lg:flex'
            }
          >
            {threadLoading && !thread ? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--wa-meta-fg)]">
                Carregando conversa simulada...
              </div>
            ) : thread ? (
              <>
                {/* Classic WhatsApp dark teal header */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--wa-header-bg)] px-3 py-3 text-[var(--wa-header-fg)] sm:px-4">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setMobileShowThread(false)}
                      aria-label="Voltar para lista de conversas"
                      className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-white/10 lg:hidden"
                    >
                      <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <span
                      aria-hidden="true"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 font-serif text-sm font-bold text-white"
                    >
                      L
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold leading-tight text-[var(--wa-header-fg)]">
                        Clínica Lumière (Simulação)
                      </p>
                      <p className="truncate text-xs text-[var(--wa-header-muted)]">
                        {selectedConversation
                          ? `${selectedConversation.serviceName} • v${thread.appointmentVersion}`
                          : `Conversa simulada (v${thread.appointmentVersion})`}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={thread.appointmentStatus} />
                  </div>
                </div>

                {/* Chat canvas with subtle dot texture */}
                <div
                  ref={scrollRef}
                  aria-live="polite"
                  className="flex-1 space-y-3 overflow-y-auto bg-[var(--wa-canvas-bg)] p-4 sm:p-5"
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
                              {isClient ? 'Cliente (simulação)' : 'Clínica Lumière (simulação)'}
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
          </div>
        </div>
      )}
    </section>
  );
}
