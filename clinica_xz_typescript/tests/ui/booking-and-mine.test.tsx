import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyAppointmentsView } from '@/components/appointments/MyAppointmentsView';
import { BookingWizard } from '@/components/booking/BookingWizard';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

const SERVICE = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'limpeza-de-pele-profunda',
  name: 'Limpeza de Pele Profunda',
  durationMinutes: 60,
  priceCents: 18000,
};

const SLOT = {
  startsAt: '2026-12-28T13:00:00.000Z',
  endsAt: '2026-12-28T14:00:00.000Z',
  label: '10:00',
};

describe('BookingWizard and MyAppointmentsView', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('BOOK-05 walks service -> date -> slot -> review, handles 409 refresh and confirms only on 201', async () => {
    let postAttempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/demo/session') {
        return new Response(
          JSON.stringify({
            sessionId: 's1',
            visitor: { id: 'v1', name: 'Marina Costa', phoneMasked: '(11) 9****-4102' },
            expiresAt: '2026-12-31T00:00:00.000Z',
            csrfToken: 'csrf-1',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/services') {
        return new Response(JSON.stringify({ services: [SERVICE] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/availability')) {
        return new Response(
          JSON.stringify({
            date: '2026-12-28',
            timezone: 'America/Sao_Paulo',
            slots: [SLOT],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/appointments' && init?.method === 'POST') {
        postAttempt += 1;
        if (postAttempt === 1) {
          return new Response(
            JSON.stringify({ error: 'Horário ocupado. Escolha outro horário.' }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            appointment: {
              id: 'appt-1',
              serviceName: SERVICE.name,
              serviceDurationMinutes: SERVICE.durationMinutes,
              servicePriceCents: SERVICE.priceCents,
              startsAt: SLOT.startsAt,
              status: 'AGENDADO',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <DemoSessionProvider>
        <BookingWizard />
      </DemoSessionProvider>
    );

    const serviceBtn = await screen.findByRole('button', { name: /Limpeza de Pele Profunda/ });
    await user.click(serviceBtn);

    const verHorarios = await screen.findByRole('button', { name: 'Ver horários' });
    await user.click(verHorarios);

    const slotBtn = await screen.findByRole('button', { name: '10:00' });
    await user.click(slotBtn);

    const confirmBtn = await screen.findByRole('button', { name: 'Confirmar agendamento' });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Horário ocupado');
    });

    // Returns to slot selection preserving service and reloads slots
    const slotRetry = await screen.findByRole('button', { name: '10:00' });
    await user.click(slotRetry);
    await user.click(await screen.findByRole('button', { name: 'Confirmar agendamento' }));

    await waitFor(() => {
      expect(screen.getByText('Agendamento registrado')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Ver minhas consultas' })).toHaveAttribute(
      'href',
      '/minhas-consultas'
    );
    expect(screen.getByRole('link', { name: 'Abrir WhatsApp simulado' })).toHaveAttribute(
      'href',
      '/whatsapp?appointmentId=appt-1'
    );
  });

  it('MINE-01 displays empty state with link to booking page when visitor has no appointments', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/demo/session') {
        return new Response(
          JSON.stringify({
            sessionId: 's1',
            visitor: { id: 'v1', name: 'Marina Costa', phoneMasked: '(11) 9****-4102' },
            expiresAt: '2026-12-31T00:00:00.000Z',
            csrfToken: 'csrf-1',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/appointments?scope=mine')) {
        return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <DemoSessionProvider>
        <MyAppointmentsView />
      </DemoSessionProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Você ainda não possui consultas')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Agendar consulta' })).toHaveAttribute('href', '/agendar');
  });

  it('surfaces demo session error instead of showing empty availability when session fails to bootstrap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/demo/session') {
          return new Response(
            JSON.stringify({ error: 'Origem da requisição não permitida.' }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === '/api/services') {
          return new Response(JSON.stringify({ services: [SERVICE] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      })
    );

    const user = userEvent.setup();
    render(
      <DemoSessionProvider>
        <BookingWizard />
      </DemoSessionProvider>
    );

    const serviceBtn = await screen.findByRole('button', { name: /Limpeza de Pele Profunda/ });
    await user.click(serviceBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Origem da requisição não permitida.');
    });
    expect(screen.getByRole('button', { name: 'Ver horários' })).toBeDisabled();
    expect(screen.queryByText('Não há horários disponíveis para esta data.')).not.toBeInTheDocument();
  });
});
