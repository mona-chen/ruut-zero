import { phoneNumberClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import type { Auth } from '@zero/server/auth';

// Get bearer token from sessionStorage for auto-login
export const getBearerToken = () => {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem('zero-mail-bearer-token');
};

// Get auth headers including bearer token if available
export const getAuthHeaders = () => {
  const token = getBearerToken();
  return token ? { 'Authorization': `Bearer ${token}` } : {};
};

export const authClient = createAuthClient({
  baseURL: import.meta.env.VITE_PUBLIC_BACKEND_URL,
  fetchOptions: {
    credentials: 'include',
  } as RequestInit,
  plugins: [phoneNumberClient()],
});

export const { signIn, signUp, signOut, useSession, getSession, $fetch } = authClient;
export type Session = Awaited<ReturnType<Auth['api']['getSession']>>;
