import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmClientDetail } from '@/components/crm/CrmClientDetail';
import { CrmClientList } from '@/components/crm/CrmClientList';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

describe('CRM views', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('CRM-01 renders session clients with links to individual profiles', async () => {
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
        return new Response(
          JSON.stringify({
            items: [
              { id: 'c1', name: 'Beatriz Almeida (Fictícia)', phoneMasked: '(11) 9****-2841', isVisitor: false },
            ],
            total: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    render(
      <DemoSessionProvider>
        <CrmClientList />
      </DemoSessionProvider>
    );

    const link = await screen.findByRole('link', { name: /Beatriz Almeida/ });
    expect(link).toHaveAttribute('href', '/crm/c1');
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
