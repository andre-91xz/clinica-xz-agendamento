import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmSplitView } from '@/components/crm/CrmSplitView';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const client = (id: string, name: string, isVisitor: boolean) => ({
  id,
  name,
  phoneMasked: '(11) 9****-4102',
  isVisitor,
  createdAt: '2026-12-01T12:00:00.000Z',
});

const appointment = (id: string, clientId: string, serviceName: string, status: string) => ({
  id,
  clientId,
  serviceName,
  serviceDurationMinutes: 60,
  servicePriceCents: 18000,
  startsAt: '2027-01-05T13:00:00.000Z',
  status,
  version: 1,
  createdAt: '2026-12-01T12:00:00.000Z',
});

function stubApi() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/demo/session') {
      return json(
        {
          sessionId: 's1',
          visitor: { id: 'v1', name: 'Marina Costa', phoneMasked: '(11) 9****-4102' },
          expiresAt: '2027-01-31T00:00:00.000Z',
          csrfToken: 'csrf-1',
        },
        201
      );
    }
    if (url.startsWith('/api/clients?')) {
      return json({
        items: [
          client('v1', 'Marina Costa (Visitante Demo)', true),
          client('c1', 'Beatriz Almeida (Fictícia)', false),
        ],
      });
    }
    if (url.startsWith('/api/appointments?')) {
      return json({
        items: [
          appointment('appt-v1', 'v1', 'Limpeza de Pele Profunda', 'AGENDADO'),
          appointment('appt-c1', 'c1', 'Drenagem Linfática Facial', 'CONFIRMADO'),
        ],
      });
    }
    if (url.startsWith('/api/chat?')) {
      return json({
        messages: [
          {
            id: 'm1',
            appointmentId: 'appt-v1',
            direction: 'CLINIC',
            body: 'Confirma sua presença?',
            createdAt: '2026-12-02T12:00:00.000Z',
          },
        ],
      });
    }
    return json({ appointment: {} }, 202);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const renderCrm = (initialClientId?: string) =>
  render(
    <DemoSessionProvider>
      <CrmSplitView initialClientId={initialClientId} />
    </DemoSessionProvider>
  );

describe('CRM views', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });
  afterEach(cleanup);

  it('CRM-01 shows list, conversation and profile, filters clients and requests confirmation', async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderCrm();

    const thread = await screen.findByRole('region', { name: 'Conversa' });
    expect(await within(thread).findByText('Confirma sua presença?')).toBeInTheDocument();

    const profile = screen.getByRole('complementary', { name: 'Ficha do cliente' });
    expect(within(profile).getByText('Limpeza de Pele Profunda')).toBeInTheDocument();
    expect(within(profile).getByRole('link', { name: 'Gerenciar no Admin' })).toHaveAttribute(
      'href',
      '/admin'
    );

    await user.click(within(thread).getByRole('button', { name: 'Pedir confirmação' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/appointments/appt-v1/confirmation',
      expect.objectContaining({ method: 'POST' })
    );

    const list = screen.getByRole('complementary', { name: 'Clientes' });
    await user.click(within(list).getByRole('button', { name: /Confirmados/ }));
    expect(within(list).queryByRole('button', { name: /Marina Costa/ })).not.toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: /Beatriz Almeida/ }));
    expect(within(thread).getByText('Cliente fictício sem chat')).toBeInTheDocument();
    expect(
      within(thread).queryByRole('button', { name: 'Pedir confirmação' })
    ).not.toBeInTheDocument();

    await user.type(within(list).getByLabelText('Buscar cliente pelo nome'), 'inexistente');
    expect(within(list).getByText('Nenhum cliente neste filtro.')).toBeInTheDocument();
  });

  it('CRM-02 shows not-found for a client outside this session', async () => {
    stubApi();
    renderCrm('missing-id');

    expect(
      await screen.findByText('Cliente não encontrado nesta sessão de demonstração.')
    ).toBeInTheDocument();
  });
});
