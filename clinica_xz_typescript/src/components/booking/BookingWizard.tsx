'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { addDays } from 'date-fns';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { StatusBadge, type UiAppointmentStatus } from '@/components/ui/StatusBadge';
import { useDemoSession } from '@/hooks/use-demo-session';
import {
  CLINIC_TIMEZONE,
  formatCurrencyBrl,
  formatDateBr,
  formatDateTimeBr,
} from '@/lib/format';

export interface ServiceItem {
  id: string;
  slug: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
}

export interface SlotItem {
  startsAt: string;
  endsAt: string;
  label: string;
}

interface CreatedAppointment {
  id: string;
  serviceName: string;
  serviceDurationMinutes: number;
  servicePriceCents: number;
  startsAt: string;
  status: UiAppointmentStatus;
}

type Step = 'service' | 'date' | 'slot' | 'review' | 'done';

function nextWeekdayDates(count: number): string[] {
  const now = new Date();
  const base = toZonedTime(now, CLINIC_TIMEZONE);
  const dates: string[] = [];
  for (let offset = 0; offset <= 30 && dates.length < count; offset += 1) {
    const candidate = addDays(base, offset);
    const day = candidate.getDay();
    if (day === 0 || day === 6) continue;
    dates.push(formatInTimeZone(candidate, CLINIC_TIMEZONE, 'yyyy-MM-dd'));
  }
  return dates;
}

export function BookingWizard() {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    reloadSession,
    authorizedFetch,
  } = useDemoSession();
  const [step, setStep] = useState<Step>('service');
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [servicesError, setServicesError] = useState<string | null>(null);

  const [selectedService, setSelectedService] = useState<ServiceItem | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(() => nextWeekdayDates(1)[0] ?? '');
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<SlotItem | null>(null);
  const slotRequestSeqRef = useRef(0);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedAppointment | null>(null);

  const dateBounds = (() => {
    const now = new Date();
    const min = formatInTimeZone(now, CLINIC_TIMEZONE, 'yyyy-MM-dd');
    const max = formatInTimeZone(addDays(toZonedTime(now, CLINIC_TIMEZONE), 30), CLINIC_TIMEZONE, 'yyyy-MM-dd');
    return { min, max };
  })();

  const loadServices = useCallback(async () => {
    setServicesLoading(true);
    setServicesError(null);
    try {
      const res = await fetch('/api/services', { credentials: 'same-origin' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Não foi possível carregar os serviços.');
      }
      const data = (await res.json()) as { services: ServiceItem[] };
      setServices(data.services);
    } catch (err) {
      setServicesError(
        err instanceof Error ? err.message : 'Não foi possível carregar os serviços.'
      );
    } finally {
      setServicesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const loadSlots = useCallback(
    async (serviceId: string, date: string) => {
      if (!session) return;
      const requestSeq = slotRequestSeqRef.current + 1;
      slotRequestSeqRef.current = requestSeq;
      setSlotsLoading(true);
      setSlotsError(null);
      try {
        const res = await authorizedFetch(
          `/api/availability?serviceId=${encodeURIComponent(serviceId)}&date=${encodeURIComponent(date)}`
        );
        if (slotRequestSeqRef.current !== requestSeq) return;
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Não foi possível consultar os horários.');
        }
        const data = (await res.json()) as { slots: SlotItem[] };
        if (slotRequestSeqRef.current === requestSeq) {
          setSlots(data.slots);
        }
      } catch (err) {
        if (slotRequestSeqRef.current === requestSeq) {
          setSlotsError(
            err instanceof Error ? err.message : 'Não foi possível consultar os horários.'
          );
          setSlots([]);
        }
      } finally {
        if (slotRequestSeqRef.current === requestSeq) {
          setSlotsLoading(false);
        }
      }
    },
    [authorizedFetch, session]
  );

  useEffect(() => {
    if (selectedService && selectedDate && session && (step === 'slot' || step === 'date')) {
      void loadSlots(selectedService.id, selectedDate);
    }
  }, [selectedService, selectedDate, session, step, loadSlots]);

  async function handleConfirmBooking() {
    if (!selectedService || !selectedSlot || submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await authorizedFetch('/api/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: selectedService.id,
          startsAt: selectedSlot.startsAt,
        }),
      });

      const body = (await res.json().catch(() => null)) as
        | { appointment?: CreatedAppointment; error?: string }
        | null;

      if (res.status === 409) {
        setSubmitError(
          body?.error ??
            'Este horário acabou de ser ocupado. Atualizamos a disponibilidade para você escolher outro.'
        );
        setSelectedSlot(null);
        await loadSlots(selectedService.id, selectedDate);
        setStep('slot');
        return;
      }

      if (!res.ok || !body?.appointment) {
        setSubmitError(body?.error ?? 'Não foi possível concluir o agendamento.');
        return;
      }

      setCreated(body.appointment);
      setStep('done');
    } catch {
      setSubmitError('Falha de conexão ao salvar o agendamento. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleRestartWizard() {
    setCreated(null);
    setSelectedSlot(null);
    setSubmitError(null);
    setStep('service');
  }

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
      <div className="flex flex-col gap-2 border-b border-[var(--border)] pb-5">
        <h1 className="text-3xl font-semibold text-[var(--ink)]">Agende seu atendimento</h1>
        <p className="max-w-2xl text-base text-[var(--ink-muted)]">
          Escolha um procedimento fictício da Clínica Lumière Estética, selecione data e horário livres (segunda a sexta, 09h às 18h, fuso de Brasília).
        </p>
      </div>

      {step !== 'done' ? (
        <ol
          aria-label="Etapas do agendamento"
          className="mt-6 flex flex-wrap gap-2 text-xs font-semibold"
        >
          {(
            [
              ['service', '1. Serviço'],
              ['date', '2. Data'],
              ['slot', '3. Horário'],
              ['review', '4. Revisão'],
            ] as const
          ).map(([key, label]) => {
            const active = step === key;
            return (
              <li
                key={key}
                className={
                  active
                    ? 'rounded-full bg-[var(--accent)] px-3 py-1.5 text-white'
                    : 'rounded-full bg-[var(--muted)] px-3 py-1.5 text-[var(--ink-muted)]'
                }
              >
                {label}
              </li>
            );
          })}
        </ol>
      ) : null}

      {submitError ? (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2 rounded-xl border border-[#FCA5A5] bg-[var(--status-danger-bg)] p-4 text-sm text-[var(--status-danger-fg)]"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{submitError}</span>
        </div>
      ) : null}

      {step === 'service' ? (
        <div className="mt-6">
          <h2 className="text-xl font-semibold text-[var(--ink)]">Escolha o serviço</h2>
          {servicesLoading ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2" aria-busy="true">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-28 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--muted)]"
                />
              ))}
            </div>
          ) : servicesError ? (
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-5 text-sm">
              <p className="text-[var(--status-danger-fg)]">{servicesError}</p>
              <button
                type="button"
                onClick={() => void loadServices()}
                className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {services.map((svc) => {
                const selected = selectedService?.id === svc.id;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => {
                      setSelectedService(svc);
                      setSelectedSlot(null);
                      setSubmitError(null);
                      setStep('date');
                    }}
                    className={
                      selected
                        ? 'flex min-h-28 cursor-pointer flex-col justify-between rounded-2xl border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-5 text-left transition-colors'
                        : 'flex min-h-28 cursor-pointer flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--muted)]'
                    }
                  >
                    <div>
                      <span className="text-lg font-semibold text-[var(--ink)]">{svc.name}</span>
                      <p className="mt-1 flex items-center gap-1.5 text-sm text-[var(--ink-muted)]">
                        <Clock className="h-4 w-4" aria-hidden="true" />
                        <span>{svc.durationMinutes} min</span>
                      </p>
                    </div>
                    <span className="mt-3 text-base font-semibold text-[var(--accent)]">
                      {formatCurrencyBrl(svc.priceCents)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {step === 'date' && selectedService ? (
        <div className="mt-6">
          <h2 className="text-xl font-semibold text-[var(--ink)]">Escolha a data</h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Serviço selecionado: <strong>{selectedService.name}</strong> ({selectedService.durationMinutes} min — {formatCurrencyBrl(selectedService.priceCents)})
          </p>

          <div className="mt-5 max-w-xs">
            <label htmlFor="booking-date" className="block text-sm font-medium text-[var(--ink)]">
              Data desejada (próximos 30 dias)
            </label>
            <input
              id="booking-date"
              type="date"
              value={selectedDate}
              min={dateBounds.min}
              max={dateBounds.max}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setSelectedSlot(null);
              }}
              className="mt-2 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--ink)]"
            />
          </div>

          {!sessionLoading && !session ? (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-[#FCA5A5] bg-[var(--status-danger-bg)] p-4 text-sm text-[var(--status-danger-fg)]"
            >
              <p className="font-semibold">
                {sessionError ?? 'Sessão de demonstração indisponível.'}
              </p>
              <p className="mt-1">
                Verifique se a URL aberta no navegador corresponde exatamente ao{' '}
                <code>APP_URL</code> configurado (ex.: <code>http://localhost:3001</code>).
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
          ) : null}

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep('service')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--muted)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Voltar
            </button>
            <button
              type="button"
              disabled={!selectedDate || sessionLoading || !session}
              onClick={() => setStep('slot')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Ver horários
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {step === 'slot' && selectedService ? (
        <div className="mt-6">
          <h2 className="text-xl font-semibold text-[var(--ink)]">Escolha o horário</h2>
          <p className="mt-1 flex items-center gap-2 text-sm text-[var(--ink-muted)]">
            <Calendar className="h-4 w-4" aria-hidden="true" />
            <span>
              {selectedService.name} em <strong>{formatDateBr(selectedDate)}</strong>
            </span>
          </p>

          {slotsLoading || sessionLoading ? (
            <div className="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-6" aria-busy="true">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-11 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--muted)]"
                />
              ))}
            </div>
          ) : !session ? (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-[#FCA5A5] bg-[var(--status-danger-bg)] p-5 text-sm text-[var(--status-danger-fg)]"
            >
              <p className="font-semibold">
                {sessionError ?? 'Sessão de demonstração indisponível.'}
              </p>
              <p className="mt-1">
                Verifique se a URL aberta no navegador corresponde exatamente ao{' '}
                <code>APP_URL</code> configurado (ex.: <code>http://localhost:3001</code>).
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
          ) : slotsError ? (
            <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-5 text-sm">
              <p className="text-[var(--status-danger-fg)]">{slotsError}</p>
              <button
                type="button"
                onClick={() => void loadSlots(selectedService.id, selectedDate)}
                className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          ) : slots.length === 0 ? (
            <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-5 text-sm text-[var(--ink-muted)]">
              <p className="font-medium text-[var(--ink)]">Não há horários disponíveis para esta data.</p>
              <p className="mt-1">Escolha outro dia útil dentro dos próximos 30 dias.</p>
              <button
                type="button"
                onClick={() => setStep('date')}
                className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white"
              >
                Escolher outra data
              </button>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-5 md:grid-cols-6">
              {slots.map((slot) => {
                const selected = selectedSlot?.startsAt === slot.startsAt;
                return (
                  <button
                    key={slot.startsAt}
                    type="button"
                    onClick={() => {
                      setSelectedSlot(slot);
                      setSubmitError(null);
                      setStep('review');
                    }}
                    className={
                      selected
                        ? 'min-h-11 cursor-pointer rounded-xl border-2 border-[var(--accent)] bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-white tabular-nums'
                        : 'min-h-11 cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--ink)] tabular-nums hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]'
                    }
                  >
                    {slot.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep('date')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--muted)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Alterar data
            </button>
          </div>
        </div>
      ) : null}

      {step === 'review' && selectedService && selectedSlot ? (
        <div className="mt-6">
          <h2 className="text-xl font-semibold text-[var(--ink)]">Revise seu agendamento</h2>
          <dl className="mt-4 grid gap-3 rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[var(--ink-muted)]">Serviço</dt>
              <dd className="font-semibold text-[var(--ink)]">{selectedService.name}</dd>
            </div>
            <div>
              <dt className="text-[var(--ink-muted)]">Duração e valor ilustrativo</dt>
              <dd className="font-semibold text-[var(--ink)]">
                {selectedService.durationMinutes} min — {formatCurrencyBrl(selectedService.priceCents)}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--ink-muted)]">Data e horário (Brasília)</dt>
              <dd className="font-semibold text-[var(--ink)]">
                {formatDateTimeBr(selectedSlot.startsAt)}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--ink-muted)]">Visitante (demo)</dt>
              <dd className="font-semibold text-[var(--ink)]">
                {session?.visitor.name ?? 'Carregando...'}
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep('slot')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--muted)] disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Voltar
            </button>
            <button
              type="button"
              disabled={submitting || !session}
              onClick={() => void handleConfirmBooking()}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {submitting ? 'Processando agendamento...' : 'Confirmar agendamento'}
            </button>
          </div>
        </div>
      ) : null}

      {step === 'done' && created ? (
        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--status-ok-bg)] p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[var(--status-ok-fg)]" aria-hidden="true" />
            <div>
              <h2 className="text-xl font-semibold text-[var(--status-ok-fg)]">
                Agendamento registrado
              </h2>
              <p className="mt-1 text-sm text-[var(--ink)]">
                Seu horário foi salvo na demonstração. Em seguida, o pedido de confirmação aparecerá no simulador de WhatsApp.
              </p>
            </div>
          </div>

          <dl className="mt-5 grid gap-3 rounded-xl bg-[var(--surface)] p-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-[var(--ink-muted)]">Serviço</dt>
              <dd className="font-semibold text-[var(--ink)]">{created.serviceName}</dd>
            </div>
            <div>
              <dt className="text-[var(--ink-muted)]">Data e horário</dt>
              <dd className="font-semibold text-[var(--ink)]">{formatDateTimeBr(created.startsAt)}</dd>
            </div>
            <div>
              <dt className="text-[var(--ink-muted)]">Status atual</dt>
              <dd className="mt-1">
                <StatusBadge status={created.status} />
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/minhas-consultas"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              Ver minhas consultas
            </Link>
            <Link
              href={`/whatsapp?appointmentId=${encodeURIComponent(created.id)}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--muted)]"
            >
              Abrir WhatsApp simulado
            </Link>
            <button
              type="button"
              onClick={handleRestartWizard}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--surface)]"
            >
              Agendar outro horário
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
