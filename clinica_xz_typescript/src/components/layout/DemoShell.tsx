'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeftRight,
  CalendarDays,
  CalendarPlus,
  ClipboardList,
  Home,
  Info,
  Menu,
  MessageSquare,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useDemoSession } from '@/hooks/use-demo-session';

const CLIENT_NAV_ITEMS = [
  { href: '/whatsapp', label: 'WhatsApp cliente', Icon: MessageSquare },
  { href: '/agendar', label: 'Agendar', Icon: CalendarPlus },
  { href: '/minhas-consultas', label: 'Minhas consultas', Icon: CalendarDays },
] as const;

const ADMIN_NAV_ITEMS = [
  { href: '/crm', label: 'CRM', Icon: Users },
  { href: '/admin', label: 'Consultas (Admin)', Icon: ClipboardList },
] as const;

export const DEMO_NOTICE_TEXT =
  'Esta é uma demonstração. Seu perfil e suas consultas dependem dos dados deste navegador e expiram após 7 dias. Não informe dados reais.';

export function DemoShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const { session, loading, error, resetting, resetDemo } = useDemoSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const isHome = pathname === '/';
  const isAdminMode = pathname === '/admin' || pathname.startsWith('/admin/') || pathname === '/crm' || pathname.startsWith('/crm/');
  const modeLabel = isAdminMode ? 'Modo Admin' : 'Modo Cliente';
  const navItems = isAdminMode ? ADMIN_NAV_ITEMS : CLIENT_NAV_ITEMS;
  const switchHref = isAdminMode ? '/whatsapp' : '/crm';
  const switchLabel = isAdminMode ? 'Trocar para Cliente' : 'Trocar para Admin';

  const isRouteActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  async function handleConfirmReset() {
    const ok = await resetDemo();
    if (ok) {
      setConfirmOpen(false);
      setMenuOpen(false);
    }
  }

  const brandMark = (
    <Link
      href="/"
      onClick={() => setMenuOpen(false)}
      className="flex shrink-0 items-center gap-2.5 text-lg font-semibold text-[var(--ink)]"
    >
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
        <span className="font-serif text-base font-bold" aria-hidden="true">
          XZ
        </span>
      </span>
      <span className="font-serif tracking-tight">Clínica XZ</span>
    </Link>
  );

  const visitorStatus = (
    <div className="text-xs font-medium text-[var(--ink)]" aria-live="polite">
      {loading ? (
        <span className="text-[var(--ink-muted)]">Iniciando sessão demo...</span>
      ) : error ? (
        <span className="text-[var(--status-danger-fg)]">{error}</span>
      ) : session ? (
        <span>Visitante: {session.visitor.name}</span>
      ) : null}
    </div>
  );

  const confirmDialog = (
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
  );

  if (isHome) {
    return (
      <div className="min-h-dvh bg-[var(--bg)] text-[var(--ink)]">
        <a href="#main-content" className="skip-link">
          Pular para o conteúdo principal
        </a>

        <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
            {brandMark}
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={resetting}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--muted)] disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Reiniciar demonstração</span>
              <span className="sm:hidden">Reiniciar</span>
            </button>
          </div>

          <div className="border-t border-[var(--border)] bg-[var(--muted)]">
            <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-2 text-xs text-[var(--ink-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <p className="flex items-start gap-2 sm:items-center">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)] sm:mt-0" aria-hidden="true" />
                <span>{DEMO_NOTICE_TEXT}</span>
              </p>
              <div className="shrink-0">{visitorStatus}</div>
            </div>
          </div>
        </header>

        <main id="main-content" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          {children}
        </main>

        {confirmDialog}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--ink)] lg:flex">
      <a href="#main-content" className="skip-link">
        Pular para o conteúdo principal
      </a>

      {/* Desktop contextual sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-72 lg:shrink-0 lg:flex-col lg:border-r lg:border-[var(--border)] lg:bg-[var(--surface)]">
        <div className="border-b border-[var(--border)] px-5 py-5">
          {brandMark}
          <div className="mt-3">
            <span
              className={
                isAdminMode
                  ? 'inline-flex items-center rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]'
                  : 'inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]'
              }
            >
              {modeLabel}
            </span>
          </div>
        </div>

        <nav aria-label="Navegação principal" className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="space-y-1.5">
            {navItems.map(({ href, label, Icon }) => {
              const active = isRouteActive(href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={
                      active
                        ? 'relative flex min-h-11 items-center gap-3 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-sm font-semibold text-[var(--accent)] transition-colors'
                        : 'flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--ink-muted)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--ink)]'
                    }
                  >
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-2 left-0 top-2 w-1 rounded-r-full bg-[var(--accent)]"
                      />
                    ) : null}
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="space-y-3 border-t border-[var(--border)] p-4">
          <div className="space-y-1.5">
            <Link
              href={switchHref}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--muted)]"
            >
              <ArrowLeftRight className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{switchLabel}</span>
            </Link>
            <Link
              href="/"
              className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--ink-muted)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--ink)]"
            >
              <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Tela inicial</span>
            </Link>
          </div>

          <div className="rounded-xl bg-[var(--muted)] p-3 text-xs text-[var(--ink-muted)]">
            <div className="mb-1.5">{visitorStatus}</div>
            <p className="flex items-start gap-1.5 leading-relaxed">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{DEMO_NOTICE_TEXT}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={resetting}
            className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--status-danger-fg)] transition-colors hover:bg-[var(--status-danger-bg)] disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Reiniciar demonstração</span>
          </button>
        </div>
      </aside>

      {/* Mobile header & drawer */}
      <div className="min-w-0 flex-1 flex flex-col">
        <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-controls="mobile-nav"
                aria-label={menuOpen ? 'Fechar menu de navegação' : 'Abrir menu de navegação'}
                className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--border)] text-[var(--ink)] hover:bg-[var(--muted)]"
              >
                {menuOpen ? (
                  <X className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Menu className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
              <Link
                href="/"
                onClick={() => setMenuOpen(false)}
                className="truncate font-serif text-base font-semibold tracking-tight text-[var(--ink)]"
              >
                Clínica XZ
              </Link>
            </div>
            <span
              className={
                isAdminMode
                  ? 'shrink-0 rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]'
                  : 'shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]'
              }
            >
              {modeLabel}
            </span>
          </div>

          <div className="border-t border-[var(--border)] bg-[var(--muted)] px-4 py-2 text-xs text-[var(--ink-muted)]">
            <div className="flex flex-col gap-1">
              <p className="flex items-start gap-1.5">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>{DEMO_NOTICE_TEXT}</span>
              </p>
              {visitorStatus}
            </div>
          </div>
        </header>

        {menuOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/45"
              aria-hidden="true"
              onClick={() => setMenuOpen(false)}
            />
            <nav
              id="mobile-nav"
              aria-label="Navegação móvel"
              className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-[var(--surface)] shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-4">
                {brandMark}
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Fechar menu de navegação"
                  className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-[var(--border)] text-[var(--ink)] hover:bg-[var(--muted)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-4">
                <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  {modeLabel}
                </p>
                <ul className="space-y-1">
                  {navItems.map(({ href, label, Icon }) => {
                    const active = isRouteActive(href);
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setMenuOpen(false)}
                          className={
                            active
                              ? 'flex min-h-11 items-center gap-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--accent)]'
                              : 'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--muted)] hover:text-[var(--ink)]'
                          }
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="space-y-2 border-t border-[var(--border)] p-4">
                <Link
                  href={switchHref}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--muted)]"
                >
                  <ArrowLeftRight className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span>{switchLabel}</span>
                </Link>
                <Link
                  href="/"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--muted)] hover:text-[var(--ink)]"
                >
                  <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Tela inicial</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmOpen(true);
                  }}
                  disabled={resetting}
                  className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Reiniciar demonstração</span>
                </button>
              </div>
            </nav>
          </div>
        ) : null}

        <main
          id="main-content"
          className={
            pathname === '/whatsapp' || pathname === '/crm' || pathname.startsWith('/crm/')
              ? 'w-full min-w-0 flex-1'
              : 'mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8'
          }
        >
          {children}
        </main>
      </div>

      {confirmDialog}
    </div>
  );
}
