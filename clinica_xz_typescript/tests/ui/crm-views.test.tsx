import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmClientDetail } from '@/components/crm/CrmClientDetail';
import { CrmSplitView } from '@/components/crm/CrmSplitView';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

describe('CRM views', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('CRM-01 renders 2-column master-detail list with counts, search filter, detail history and shortcuts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/demo/session') {
          return new Response(
            JSON.stringify({
              sessionId: 's1',
              visitor: { id: 'v1', name: 'Marina Costa (Visitante Demo)', phoneMasked: '(11) 9****-4102' },
              expiresAt: '2026-12-31T00:00:00.000Z',
              csrfToken: 'csrf-1',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.startsWith('/api/clients?')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'v1',
                  name: 'Marina Costa (Visitante Demo)',
                  phoneMasked: '(11) 9****-4102',
                  isVisitor: true,
                  appointmentCount: 1,
                },
                {
                  id: 'c1',
                  name: 'Beatriz Almeida (Fictícia)',
                  phoneMasked: '(11) 9****-2841',
                  isVisitor: false,
                  appointmentCount: 2,
                },
              ],
              total: 2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === '/api/clients/v1') {
          return new Response(
            JSON.stringify({
              client: {
                id: 'v1',
                name: 'Marina Costa (Visitante Demo)',
                phoneMasked: '(11) 9****-4102',
                isVisitor: true,
                appointmentCount: 1,
              },
              appointments: [
                {
                  id: 'appt-v1',
                  serviceName: 'Limpeza de Pele Profunda',
                  startsAt: '2026-12-28T13:00:00.000Z',
                  status: 'AGENDADO',
                  version: 1,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === '/api/clients/c1') {
          return new Response(
            JSON.stringify({
              client: {
                id: 'c1',
                name: 'Beatriz Almeida (Fictícia)',
                phoneMasked: '(11) 9****-2841',
                isVisitor: false,
                appointmentCount: 2,
              },
              appointments: [
                {
                  id: 'appt-c1',
                  serviceName: 'Drenagem Linfática Facial',
                  startsAt: '2026-12-29T17:00:00.000Z',
                  status: 'CONFIRMADO',
                  version: 2,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );

    const user = userEvent.setup();
    render(
      <DemoSessionProvider>
        <CrmSplitView />
      </DemoSessionProvider>
    );

    expect(await screen.findByText('1 consulta')).toBeInTheDocument();
    expect(screen.getByText('2 consultas')).toBeInTheDocument();
    expect(await screen.findByText('Limpeza de Pele Profunda')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gerenciar no Admin' })).toHaveAttribute(
      'href',
      '/admin'
    );
    expect(screen.getByRole('link', { name: 'Abrir WhatsApp simulado' })).toHaveAttribute(
      'href',
      '/whatsapp'
    );

    const beatrizBtn = screen.getByRole('button', { name: /Beatriz Almeida/ });
    await user.click(beatrizBtn);

    await waitFor(() => {
      expect(screen.getByText('Drenagem Linfática Facial')).toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: 'Abrir WhatsApp simulado' })).not.toBeInTheDocument();

    const searchInput = screen.getByLabelText('Buscar cliente');
    await user.type(searchInput, 'inexistente');
    expect(screen.getByText(/Nenhum cliente encontrado/)).toBeInTheDocument();
  });

  it('CRM-02 renders not-found UI cleanly on 404 client detail response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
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
        return new Response(JSON.stringify({ error: 'Cliente não encontrado.' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    render(
      <DemoSessionProvider>
        <CrmClientDetail clientId="missing-id" />
      </DemoSessionProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Cliente não encontrado')).toBeInTheDocument();
    });
  });
});
