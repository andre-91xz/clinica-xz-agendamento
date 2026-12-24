export default function CrmPage() {
  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <h1 className="text-3xl font-semibold text-[var(--ink)]">CRM (demo)</h1>
      <p className="mt-2 max-w-2xl text-base text-[var(--ink-muted)]">
        Lista de clientes fictícios e histórico sincronizado com a agenda desta sessão.
      </p>
    </section>
  );
}
