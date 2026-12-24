'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface DemoVisitor {
  id: string;
  name: string;
  phoneMasked: string;
}

export interface DemoSessionData {
  sessionId: string;
  visitor: DemoVisitor;
  expiresAt: string;
  csrfToken: string;
}

interface DemoSessionContextValue {
  session: DemoSessionData | null;
  loading: boolean;
  error: string | null;
  resetting: boolean;
  resetDemo: () => Promise<boolean>;
  reloadSession: () => Promise<void>;
  authorizedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const DemoSessionContext = createContext<DemoSessionContextValue | null>(null);

let inflightRefreshPromise: Promise<DemoSessionData | null> | null = null;

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('demo_csrf='));
  if (!match) return null;
  const raw = match.slice('demo_csrf='.length);
  return raw ? decodeURIComponent(raw) : null;
}

async function performSingleFlightRefresh(
  csrfToken: string | null
): Promise<DemoSessionData | null> {
  if (!inflightRefreshPromise) {
    inflightRefreshPromise = (async () => {
      const headers = new Headers();
      if (csrfToken) {
        headers.set('X-CSRF-Token', csrfToken);
      }
      const res = await fetch('/api/demo/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) {
        return null;
      }
      return (await res.json()) as DemoSessionData;
    })().finally(() => {
      inflightRefreshPromise = null;
    });
  }
  return inflightRefreshPromise;
}

export function DemoSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<DemoSessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const csrfRef = useRef<string | null>(null);

  const bootstrapSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const existingCsrf = csrfRef.current ?? readCsrfCookie();
      if (existingCsrf) {
        const refreshed = await performSingleFlightRefresh(existingCsrf);
        if (refreshed) {
          csrfRef.current = refreshed.csrfToken;
          setSession(refreshed);
          return;
        }
      }

      const res = await fetch('/api/demo/session', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Não foi possível iniciar a sessão de demonstração.');
      }
      const data = (await res.json()) as DemoSessionData;
      csrfRef.current = data.csrfToken;
      setSession(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a sessão de demonstração.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void bootstrapSession();
  }, [bootstrapSession]);

  const authorizedFetch = useCallback(
    async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = new Headers(init.headers);
      const csrf = csrfRef.current ?? readCsrfCookie();
      if (method !== 'GET' && method !== 'HEAD' && csrf) {
        headers.set('X-CSRF-Token', csrf);
      }

      let response = await fetch(input, {
        ...init,
        credentials: 'same-origin',
        headers,
      });

      if (response.status === 401) {
        const refreshed = await performSingleFlightRefresh(csrfRef.current ?? readCsrfCookie());
        if (refreshed) {
          csrfRef.current = refreshed.csrfToken;
          setSession(refreshed);
          const retryHeaders = new Headers(init.headers);
          if (method !== 'GET' && method !== 'HEAD') {
            retryHeaders.set('X-CSRF-Token', refreshed.csrfToken);
          }
          response = await fetch(input, {
            ...init,
            credentials: 'same-origin',
            headers: retryHeaders,
          });
        }
      }

      return response;
    },
    []
  );

  const resetDemo = useCallback(async (): Promise<boolean> => {
    setResetting(true);
    setError(null);
    try {
      let csrf = csrfRef.current ?? readCsrfCookie();
      if (csrf) {
        const refreshed = await performSingleFlightRefresh(csrf);
        if (refreshed) {
          csrf = refreshed.csrfToken;
          csrfRef.current = refreshed.csrfToken;
        }
      }
      const headers = new Headers();
      if (csrf) {
        headers.set('X-CSRF-Token', csrf);
      }
      const res = await fetch('/api/demo/reset', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Não foi possível reiniciar a demonstração.');
      }
      const data = (await res.json()) as DemoSessionData;
      csrfRef.current = data.csrfToken;
      setSession(data);
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível reiniciar a demonstração.'
      );
      return false;
    } finally {
      setResetting(false);
    }
  }, []);

  return (
    <DemoSessionContext.Provider
      value={{
        session,
        loading,
        error,
        resetting,
        resetDemo,
        reloadSession: bootstrapSession,
        authorizedFetch,
      }}
    >
      {children}
    </DemoSessionContext.Provider>
  );
}

export function useDemoSession(): DemoSessionContextValue {
  const context = useContext(DemoSessionContext);
  if (!context) {
    throw new Error('useDemoSession must be used inside DemoSessionProvider.');
  }
  return context;
}
