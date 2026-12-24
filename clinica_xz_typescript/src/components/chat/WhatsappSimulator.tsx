'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  FlaskConical,
  Loader2,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import { useVisibilityPolling } from '@/hooks/use-visibility-polling';
import { formatDateTimeBr } from '@/lib/format';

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

export function WhatsappSimulator({ initialAppointmentId }: { initialAppointmentId?: string }) {
  const { session, authorizedFetch } = useDemoSession();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialAppointmentId ?? null);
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

  const canReply =
    Boolean(thread) &&
    thread?.appointmentStatus === 'AGUARDANDO_CONFIRMACAO' &&
    !thread.pendingReply &&
    !submitting;

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <div className="border-b border-[var(--border)] pb-5">
        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Simulação local — nenhuma mensagem real é enviada</span>
        </div>
        <h1 className="mt-3 text-3xl font-semibold text-[var(--ink)]">WhatsApp simulado</h1>
        <p className="mt-1 text-base text-[var(--ink-muted)]">
          Simulador interativo das confirmações persistidas no PostgreSQL e processadas pelo worker via RabbitMQ.
        </p>
      </div>

      {listLoading ? (
        <div className="mt-6 h-48 animate-pulse rounded-2xl bg-[var(--muted)]" aria-busy="true" />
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
            href="/"
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white"
          >
            Agendar consulta
          </Link>
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[280px_1fr]">
          <aside aria-label="Conversas por agendamento" className="space-y-2">
            {conversations.map((conv) => {
              const active = conv.id === selectedId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedId(conv.id)}
                  className={
                    active
                      ? 'flex w-full cursor-pointer flex-col gap-1.5 rounded-2xl border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-3.5 text-left'
                      : 'flex w-full cursor-pointer flex-col gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-left hover:bg-[var(--muted)]'
                  }
                >
                  <span className="text-sm font-semibold text-[var(--ink)]">{conv.serviceName}</span>
                  <span className="text-xs text-[var(--ink-muted)]">{formatDateTimeBr(conv.startsAt)}</span>
                  <div>
                    <StatusBadge status={conv.status} />
                  </div>
                </button>
              );
            })}
          </aside>

          <div className="flex min-h-[380px] flex-col rounded-2xl border border-[var(--border)] bg-[var(--bg)]">
            {threadLoading && !thread ? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--ink-muted)]">
                Carregando conversa simulada...
              </div>
            ) : thread ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 rounded-t-2xl">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                    <span className="text-sm font-semibold text-[var(--ink)]">
                      Conversa simulada (v{thread.appointmentVersion})
                    </span>
                  </div>
                  <StatusBadge status={thread.appointmentStatus} />
                </div>

                <div
                  ref={scrollRef}
                  aria-live="polite"
                  className="flex-1 space-y-3 overflow-y-auto p-4"
                >
                  {thread.messages.length === 0 ? (
                    <p className="rounded-xl bg-[var(--surface)] p-4 text-sm text-[var(--ink-muted)]">
                      Aguardando o worker gerar a mensagem automática de confirmação para este agendamento.
                    </p>
                  ) : (
                    thread.messages.map((msg) => {
                      const isClient = msg.direction === 'CLIENT';
                      return (
                        <div
                          key={msg.id}
                          className={isClient ? 'flex justify-end' : 'flex justify-start'}
                        >
                          <div
                            className={
                              isClient
                                ? 'max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--accent)] px-4 py-2.5 text-sm text-white'
                                : 'max-w-[85%] rounded-2xl rounded-bl-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)]'
                            }
                          >
                            <p className="text-[11px] font-semibold opacity-80">
                              {isClient ? 'Cliente (simulação)' : 'Clínica Lumière (simulação)'}
                            </p>
                            <p className="mt-0.5">{msg.body}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="border-t border-[var(--border)] bg-[var(--surface)] p-4 rounded-b-2xl space-y-3">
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
                        className="min-h-11 cursor-pointer rounded-xl bg-[#065F46] px-5 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {submitting || thread.pendingReply ? 'Processando...' : 'Confirmar'}
                      </button>
                      <button
                        type="button"
                        disabled={!canReply}
                        onClick={() => void handleReply('CANCELAR')}
                        className="min-h-11 cursor-pointer rounded-xl bg-[#991B1B] px-5 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {submitting || thread.pendingReply ? 'Processando...' : 'Cancelar'}
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--ink-muted)]">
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
