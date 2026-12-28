'use client';

import Link from 'next/link';
import {
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  ClipboardList,
  MessageSquare,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react';

export function DemoEntryScreen() {
  return (
    <section className="mx-auto max-w-4xl py-4 sm:py-10">
      <div className="text-center">
        <p className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-semibold text-[var(--accent)]">
          Demonstração interativa
        </p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-4xl">
          Escolha como explorar a Clínica Lumière
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-base text-[var(--ink-muted)]">
          Ambas as áreas compartilham a mesma sessão fictícia isolada neste navegador. Você pode alternar livremente entre Cliente e Admin a qualquer momento pela barra lateral.
        </p>
      </div>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <article className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm transition-colors hover:border-[var(--accent)] sm:p-8">
          <div>
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <UserRound className="h-6 w-6" aria-hidden="true" />
            </span>
            <h2 className="mt-5 text-2xl font-semibold text-[var(--ink)]">Área do Cliente</h2>
            <p className="mt-2 text-sm text-[var(--ink-muted)]">
              Vivencie a jornada completa do visitante: acompanhe seus horários, agende novos procedimentos e responda confirmações no WhatsApp simulado.
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-[var(--ink)]">
              <li className="flex items-center gap-2.5">
                <CalendarDays className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>Suas consultas e status em tempo real</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CalendarPlus className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>Agendar novo atendimento</span>
              </li>
              <li className="flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>WhatsApp cliente (simulado)</span>
              </li>
            </ul>
          </div>

          <Link
            href="/minhas-consultas"
            className="mt-8 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
          >
            <span>Entrar como Cliente</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm transition-colors hover:border-[var(--accent)] sm:p-8">
          <div>
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--muted)] text-[var(--ink)]">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </span>
            <h2 className="mt-5 text-2xl font-semibold text-[var(--ink)]">Área do Admin</h2>
            <p className="mt-2 text-sm text-[var(--ink-muted)]">
              Visualize a rotina demonstrativa da clínica: gerencie a agenda, dispare solicitações de confirmação e explore o CRM em duas colunas.
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-[var(--ink)]">
              <li className="flex items-center gap-2.5">
                <ClipboardList className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>Gestão de consultas (Admin)</span>
              </li>
              <li className="flex items-center gap-2.5">
                <Users className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>CRM em duas colunas (clientes e histórico)</span>
              </li>
            </ul>
          </div>

          <Link
            href="/admin"
            className="mt-8 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--ink)] bg-[var(--surface)] px-5 py-3 text-sm font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--muted)]"
          >
            <span>Entrar como Admin</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        </article>
      </div>

      <p className="mt-8 text-center text-xs text-[var(--ink-muted)]">
        Sem login ou senha: os dados são 100% fictícios, isolados nesta sessão de navegador e integrados ao PostgreSQL e RabbitMQ.
      </p>
    </section>
  );
}
