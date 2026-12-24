import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminDashboard } from '@/components/admin/AdminDashboard';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

describe('AdminDashboard UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('ADM-05 shows fictional client note, disables confirmation resend for non-visitor and confirms cancellation', async () => {
    const items = [
      {
        id: 'appt-nv',
        clientId: 'cli-nv',
        clientName: 'Beatriz Almeida (Fictícia)',
        clientPhoneMasked: '(11) 9****-2841',
        clientIsVisitor: false,
        serviceId: 'svc-1',
        serviceName: 'Drenagem Linfática Facial',
        serviceDurationMinutes: 60,
        startsAt: '2026-12-29T14:00:00.000Z',
        endsAt: '2026-12-29T15:00:00.000Z',
        status: 'CONFIRMADO',
        version: 1,
      },
    ];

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
      if (url.startsWith('/api/appointments?scope=admin')) {
        return new Response(JSON.stringify({ items, total: 1, limit: 50, offset: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/appointments/appt-nv' && init?.method === 'PATCH') {
        items[0] = { ...items[0], status: 'CANCELADO', version: 2 };
        return new Response(JSON.stringify({ appointment: items[0] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <DemoSessionProvider>
        <AdminDashboard />
      </DemoSessionProvider>
    );

    expect(await screen.findByText('Cliente fictício (sem chat simulado)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solicitar confirmação' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Cancelar agendamento?');
    await user.click(screen.getByRole('button', { name: 'Confirmar cancelamento' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Agendamento cancelado.');
    });
  });
});
