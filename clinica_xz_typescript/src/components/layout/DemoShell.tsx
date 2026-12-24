'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CalendarPlus,
  CalendarDays,
  ClipboardList,
  Info,
  Menu,
  MessageSquare,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { useDemoSession } from '@/hooks/use-demo-session';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

const NAV_ITEMS = [
  { href: '/', label: 'Agendar', Icon: CalendarPlus },
  { href: '/minhas-consultas', label: 'Minhas consultas', Icon: CalendarDays },
  { href: '/admin', label: 'Admin', Icon: ClipboardList },
  { href: '/crm', label: 'CRM', Icon: Users },
  { href: '/whatsapp', label: 'WhatsApp simulado', Icon: MessageSquare },
] as const;

export const DEMO_NOTICE_TEXT =
  'Esta é uma demonstração. Seu perfil e suas consultas dependem dos dados deste navegador e expiram após 7 dias. Não informe dados reais.';

export function DemoShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const { session, loading, error, resetting, resetDemo } = useDemoSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const isRouteActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  async function handleConfirmReset() {
    const ok = await resetDemo();
    if (ok) {
      setConfirmOpen(false);
      setMenuOpen(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--ink)]">
      <a href="#main-content" className="skip-link">
        Pular para o conteúdo principal
      </a>

      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2 text-lg font-semibold text-[var(--ink)]"
          >
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
              <span className="font-serif text-base font-bold" aria-hidden="true">
                L
              </span>
            </span>
            <span className="font-serif tracking-tight">Clínica Lumière</span>
          </Link>

          <nav aria-label="Navegação principal" className="hidden items-center gap-1 lg:flex">
            {NAV_ITEMS.map(({ href, label, Icon }) => {
              const active = isRouteActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={
                    active
                      ? 'inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-sm font-semibold text-[var(--accent)]'
                      : 'inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--muted)] hover:text-[var(--ink)]'
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={resetting}
              className="hidden min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--muted)] disabled:opacity-50 sm:inline-flex"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Reiniciar demonstração</span>
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              aria-label={menuOpen ? 'Fechar menu de navegação' : 'Abrir menu de navegação'}
              className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-[var(--border)] text-[var(--ink)] hover:bg-[var(--muted)] lg:hidden"
            >
              {menuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {menuOpen ? (
          <nav
            id="mobile-nav"
            aria-label="Navegação móvel"
            className="border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 lg:hidden"
          >
            <ul className="flex flex-col gap-1">
              {NAV_ITEMS.map(({ href, label, Icon }) => {
                const active = isRouteActive(href);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setMenuOpen(false)}
                      className={
                        active
                          ? 'flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-sm font-semibold text-[var(--accent)]'
                          : 'flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--muted)] hover:text-[var(--ink)]'
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{label}</span>
                    </Link>
                  </li>
                );
              })}
              <li className="pt-2 sm:hidden">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmOpen(true);
                  }}
                  disabled={resetting}
                  className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--muted)] disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Reiniciar demonstração</span>
                </button>
              </li>
            </ul>
          </nav>
        ) : null}

        <div className="border-t border-[var(--border)] bg-[var(--muted)]">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-2 text-xs text-[var(--ink-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="flex items-start gap-2 sm:items-center">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)] sm:mt-0" aria-hidden="true" />
              <span>{DEMO_NOTICE_TEXT}</span>
            </p>
            <div className="shrink-0 font-medium text-[var(--ink)]" aria-live="polite">
              {loading ? (
                <span>Iniciando sessão demo...</span>
              ) : error ? (
                <span className="text-[#991B1B]">{error}</span>
              ) : session ? (
                <span>Visitante: {session.visitor.name}</span>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {children}
      </main>

      <ConfirmDialog
        open={confirmOpen}
        title="Reiniciar demonstração?"
        description="Ao reiniciar, sua sessão atual será revogada e você perderá o acesso aos agendamentos, clientes e mensagens simuladas criadas neste navegador. Uma nova demonstração com dados fictícios será iniciada."
        confirmLabel="Confirmar reinício"
        cancelLabel="Manter sessão"
        danger
        busy={resetting}
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
