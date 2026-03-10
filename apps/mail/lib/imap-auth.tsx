'use client';

import { getTrustedOrigins, getPostMessageTargetOrigin, EMBED_AUTH_TIMEOUT } from './embed-config';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

interface ImapAuthContextType {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: { id: string; email: string; name?: string } | null;
  token: string | null;
}

const ImapAuthContext = createContext<ImapAuthContextType>({
  isAuthenticated: false,
  isLoading: true,
  user: null,
  token: null,
});

export function ImapAuthProvider({ children }: { children: ReactNode }) {
  const [authState, setAuthState] = useState<ImapAuthContextType>({
    isAuthenticated: false,
    isLoading: true,
    user: null,
    token: null,
  });

  useEffect(() => {
    // Check if we're in embed mode
    const url = new URL(window.location.href);
    const isEmbedMode = url.searchParams.get('embed') === 'true';

    if (!isEmbedMode) {
      setAuthState({
        isAuthenticated: false,
        isLoading: false,
        user: null,
        token: null,
      });
      return;
    }

    // Check for existing bearer token
    const existingToken = sessionStorage.getItem('zero-mail-bearer-token');
    const existingUser = sessionStorage.getItem('zero-mail-user');

    if (existingToken && existingUser) {
      try {
        const user = JSON.parse(existingUser);
        setAuthState({
          isAuthenticated: true,
          isLoading: false,
          user,
          token: existingToken,
        });
        return;
      } catch {
        // Invalid stored data, clear it
        sessionStorage.removeItem('zero-mail-bearer-token');
        sessionStorage.removeItem('zero-mail-user');
      }
    }

    // Listen for auth token from parent
    const handleMessage = (event: MessageEvent) => {
      const trustedOrigins = getTrustedOrigins();

      if (!trustedOrigins.includes(event.origin)) return;

      const { type, payload } = event.data;

      if (type === 'AUTH_TOKEN' && payload?.token) {
        sessionStorage.setItem('zero-mail-bearer-token', payload.token);
        sessionStorage.setItem('zero-mail-user', JSON.stringify(payload.user));

        setAuthState({
          isAuthenticated: true,
          isLoading: false,
          user: payload.user,
          token: payload.token,
        });
      }
    };

    window.addEventListener('message', handleMessage);

    // Notify parent we're ready
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'ZERO_MAIL_READY' }, getPostMessageTargetOrigin());
    }

    // Set timeout to stop loading if no auth arrives
    const timeout = setTimeout(() => {
      setAuthState((prev) => ({
        ...prev,
        isLoading: false,
      }));
    }, EMBED_AUTH_TIMEOUT);

    return () => {
      window.removeEventListener('message', handleMessage);
      clearTimeout(timeout);
    };
  }, []);

  return <ImapAuthContext.Provider value={authState}>{children}</ImapAuthContext.Provider>;
}

export function useImapAuth() {
  return useContext(ImapAuthContext);
}

export function isImapEmbedMode(): boolean {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  return url.searchParams.get('embed') === 'true';
}

export function getImapBearerToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem('zero-mail-bearer-token');
}
