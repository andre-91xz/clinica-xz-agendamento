import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsappSimulator } from '@/components/chat/WhatsappSimulator';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

describe('WhatsappSimulator UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('CHAT-03, CHAT-04 and CHAT-05 clearly marks simulation, shows Processando without fake confirmation and surfaces processingError', async () => {
    let pendingReply = false;
    let processingError: { message: string; occurredAt: string } | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'appt-1',
                  serviceName: 'Limpeza de Pele Profunda',
                  startsAt: '2026-12-28T13:00:00.000Z',
                  status: 'AGUARDANDO_CONFIRMACAO',
                  version: 1,
                },
              ],
              total: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.startsWith('/api/chat?appointmentId=appt-1')) {
          return new Response(
            JSON.stringify({
              appointmentId: 'appt-1',
              appointmentStatus: 'AGUARDANDO_CONFIRMACAO',
              appointmentVersion: 1,
              pendingReply,
              processingError,
              messages: [
                {
                  id: 'm1',
                  appointmentId: 'appt-1',
                  appointmentVersion: 1,
                  direction: 'CLINIC',
                  kind: 'CONFIRMATION_REQUEST',
                  body: 'Olá! Confirma sua Limpeza de Pele?',
                  createdAt: '2026-12-24T13:00:00.000Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === '/api/chat/replies' && init?.method === 'POST') {
          pendingReply = true;
          processingError = {
            message: 'Falha assíncrona registrada. Solicite nova confirmação no painel Admin.',
            occurredAt: '2026-12-24T13:02:00.000Z',
          };
          return new Response(
            JSON.stringify({
              accepted: true,
              message: {
                id: 'm2',
                appointmentId: 'appt-1',
                appointmentVersion: 1,
                direction: 'CLIENT',
                kind: 'CLIENT_REPLY',
                body: 'Confirmar',
                createdAt: '2026-12-24T13:01:00.000Z',
              },
            }),
            { status: 202, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );

    const user = userEvent.setup();
    render(
      <DemoSessionProvider>
        <WhatsappSimulator initialAppointmentId="appt-1" />
      </DemoSessionProvider>
    );

    expect(await screen.findByText(/Simulação local/)).toBeInTheDocument();
    const confirmBtn = await screen.findByRole('button', { name: 'Confirmar' });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Processando...');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Solicite nova confirmação no painel Admin');
    expect(screen.queryByText('Confirmado')).not.toBeInTheDocument();
  });
});
