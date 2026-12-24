'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Phone, RefreshCw, User } from 'lucide-react';
import { useDemoSession } from '@/hooks/use-demo-session';

interface ClientListItem {
  id: string;
  name: string;
  phoneMasked: string;
  isVisitor: boolean;
}

export function CrmClientList() {
  const { session, authorizedFetch } = useDemoSession();
  const [items, setItems] = useState<ClientListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadClients = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authorizedFetch('/api/clients?limit=50');
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Não foi possível carregar os clientes.');
      }
      const data = (await res.json()) as { items: ClientListItem[] };
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar os clientes.');
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, session]);

  useEffect(() => {
    if (session) {
      void loadClients();
    }
  }, [session, loadClients]);

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <div className="border-b border-[var(--border)] pb-5">
        <h1 className="text-3xl font-semibold text-[var(--ink)]">CRM (demo)</h1>
        <p className="mt-1 text-base text-[var(--ink-muted)]">
          Clientes fictícios isolados nesta sessão. O histórico reflete exatamente o status real da agenda.
        </p>
      </div>

      {loading ? (
        <div className="mt-6 space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 animate-pulse rounded-2xl bg-[var(--muted)]" />
          ))}
        </div>
      ) : error ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-6 text-sm">
          <p className="text-[var(--status-danger-fg)]">{error}</p>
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
        <ul className="mt-6 space-y-3">
          {items.map((client) => (
            <li key={client.id}>
              <Link
                href={`/crm/${encodeURIComponent(client.id)}`}
                className="flex min-h-20 items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--accent)] hover:bg-[var(--muted)]"
              >
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    <User className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-[var(--ink)]">{client.name}</span>
                      {client.isVisitor ? (
                        <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
                          Visitante desta sessão
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 text-sm text-[var(--ink-muted)]">
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{client.phoneMasked}</span>
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
