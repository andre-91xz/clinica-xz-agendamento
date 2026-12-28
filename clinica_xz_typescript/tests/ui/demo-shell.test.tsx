import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoEntryScreen } from '@/components/home/DemoEntryScreen';
import { DemoShell, DEMO_NOTICE_TEXT } from '@/components/layout/DemoShell';
import { DemoSessionProvider } from '@/hooks/use-demo-session';

let mockPathname = '/minhas-consultas';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

function mockSessionBootstrap() {
  return vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        sessionId: 'sess-1',
        visitor: {
          id: 'vis-1',
          name: 'Marina Costa (Visitante Demo)',
          phoneMasked: '(11) 9****-4102',
        },
        expiresAt: '2026-12-31T00:00:00.000Z',
        csrfToken: 'csrf-1',
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    )
  );
}

describe('DemoShell contextual sidebar, entry screen and demo notice', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockPathname = '/minhas-consultas';
    document.cookie = 'demo_csrf=; Max-Age=0; path=/';
  });

  it('NAV-01 renders Client sidebar links, active route, mode switch and mobile drawer toggle', async () => {
    vi.stubGlobal('fetch', mockSessionBootstrap());
    const user = userEvent.setup();

    render(
      <DemoSessionProvider>
        <DemoShell>
          <div>Conteúdo principal</div>
        </DemoShell>
      </DemoSessionProvider>
    );

    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    expect(nav).toHaveTextContent('Minhas consultas');
    expect(nav).toHaveTextContent('Agendar');
    expect(nav).toHaveTextContent('WhatsApp cliente');
    expect(nav).not.toHaveTextContent('Consultas (Admin)');
    expect(nav).not.toHaveTextContent('CRM');

    const activeLink = screen.getByRole('link', { name: 'Minhas consultas' });
    expect(activeLink).toHaveAttribute('aria-current', 'page');

    const switchLink = screen.getByRole('link', { name: 'Trocar para Admin' });
    expect(switchLink).toHaveAttribute('href', '/admin');

    const menuButton = screen.getByRole('button', { name: 'Abrir menu de navegação' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('navigation', { name: 'Navegação móvel' })).toBeInTheDocument();
  });

  it('NAV-01 renders Admin sidebar links and switch back to Client mode on /crm', async () => {
    mockPathname = '/crm';
    vi.stubGlobal('fetch', mockSessionBootstrap());

    render(
      <DemoSessionProvider>
        <DemoShell>
          <div>CRM content</div>
        </DemoShell>
      </DemoSessionProvider>
    );

    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    expect(nav).toHaveTextContent('Consultas (Admin)');
    expect(nav).toHaveTextContent('CRM');
    expect(nav).not.toHaveTextContent('WhatsApp cliente');

    expect(screen.getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Trocar para Cliente' })).toHaveAttribute(
      'href',
      '/minhas-consultas'
    );
  });

  it('renders clean entry screen on / without sidebar and links to Client and Admin flows', async () => {
    mockPathname = '/';
    vi.stubGlobal('fetch', mockSessionBootstrap());

    render(
      <DemoSessionProvider>
        <DemoShell>
          <DemoEntryScreen />
        </DemoShell>
      </DemoSessionProvider>
    );

    expect(screen.queryByRole('navigation', { name: 'Navegação principal' })).not.toBeInTheDocument();
    expect(screen.getByText(DEMO_NOTICE_TEXT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Entrar como Cliente' })).toHaveAttribute(
      'href',
      '/minhas-consultas'
    );
    expect(screen.getByRole('link', { name: 'Entrar como Admin' })).toHaveAttribute(
      'href',
      '/admin'
    );
  });

  it('NAV-02 displays persistent demo notice, visitor name and confirms before resetting demo', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/demo/session') {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-1',
            visitor: {
              id: 'vis-1',
              name: 'Marina Costa (Visitante Demo)',
              phoneMasked: '(11) 9****-4102',
            },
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
            visitor: {
              id: 'vis-1',
              name: 'Marina Costa (Visitante Demo)',
              phoneMasked: '(11) 9****-4102',
            },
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
            visitor: {
              id: 'vis-2',
              name: 'Marina Nova (Visitante Demo)',
              phoneMasked: '(11) 9****-9999',
            },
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

    expect(screen.getAllByText(DEMO_NOTICE_TEXT).length).toBeGreaterThanOrEqual(1);
    await waitFor(() => {
      expect(screen.getAllByText(/Visitante: Marina Costa/).length).toBeGreaterThanOrEqual(1);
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
      expect(screen.getAllByText(/Visitante: Marina Nova/).length).toBeGreaterThanOrEqual(1);
    });
  });
});
