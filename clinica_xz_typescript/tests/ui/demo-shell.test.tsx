import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoShell, DEMO_NOTICE_TEXT } from '@/components/layout/DemoShell';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

vi.mock('next/navigation', () => ({
  usePathname: () => '/minhas-consultas',
}));

describe('DemoShell navigation and demo notice', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('NAV-01 renders all 5 accessible navigation links with active route and mobile menu toggle', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          sessionId: 'sess-1',
          visitor: { id: 'vis-1', name: 'Marina Costa (Visitante Demo)', phoneMasked: '(11) 9****-4102' },
          expiresAt: '2026-12-31T00:00:00.000Z',
          csrfToken: 'csrf-1',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <DemoSessionProvider>
        <DemoShell>
          <div>Conteúdo principal</div>
        </DemoShell>
      </DemoSessionProvider>
    );

    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    expect(nav).toHaveTextContent('Agendar');
    expect(nav).toHaveTextContent('Minhas consultas');
    expect(nav).toHaveTextContent('Admin');
    expect(nav).toHaveTextContent('CRM');
    expect(nav).toHaveTextContent('WhatsApp simulado');

    const activeLink = screen.getByRole('link', { name: 'Minhas consultas' });
    expect(activeLink).toHaveAttribute('aria-current', 'page');

    const menuButton = screen.getByRole('button', { name: 'Abrir menu de navegação' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('navigation', { name: 'Navegação móvel' })).toBeInTheDocument();
  });

  it('NAV-02 displays persistent demo notice, visitor name and confirms before resetting demo', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/demo/session') {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-1',
            visitor: { id: 'vis-1', name: 'Marina Costa (Visitante Demo)', phoneMasked: '(11) 9****-4102' },
            expiresAt: '2026-12-31T00:00:00.000Z',
            csrfToken: 'csrf-1',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/demo/refresh') {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-1',
            visitor: { id: 'vis-1', name: 'Marina Costa (Visitante Demo)', phoneMasked: '(11) 9****-4102' },
            expiresAt: '2026-12-31T00:00:00.000Z',
            csrfToken: 'csrf-1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/demo/reset') {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-2',
            visitor: { id: 'vis-2', name: 'Marina Nova (Visitante Demo)', phoneMasked: '(11) 9****-9999' },
            expiresAt: '2027-01-01T00:00:00.000Z',
            csrfToken: 'csrf-2',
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
        <DemoShell>
          <div>Página teste</div>
        </DemoShell>
      </DemoSessionProvider>
    );

    expect(screen.getByText(DEMO_NOTICE_TEXT)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Visitante: Marina Costa/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Reiniciar demonstração' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('perderá o acesso');

    await user.click(screen.getByRole('button', { name: 'Confirmar reinício' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/reset',
        expect.objectContaining({ method: 'POST' })
      );
    });
    await waitFor(() => {
      expect(screen.getByText(/Visitante: Marina Nova/)).toBeInTheDocument();
    });
  });
});
