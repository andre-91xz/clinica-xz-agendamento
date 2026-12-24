export default function HomePage() {
  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <h1 className="text-3xl font-semibold text-[var(--ink)]">
        Agende seu atendimento
      </h1>
      <p className="mt-2 max-w-2xl text-base text-[var(--ink-muted)]">
        Escolha um serviço estético fictício, selecione data e horário disponíveis e acompanhe a confirmação pelo simulador.
      </p>
    </section>
  );
}
