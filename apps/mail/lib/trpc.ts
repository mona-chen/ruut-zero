import { createTRPCClient, httpBatchLink } from '@trpc/client';
import type { AppRouter } from '@zero/server/trpc';
import superjson from 'superjson';

const getUrl = () => import.meta.env.VITE_PUBLIC_BACKEND_URL + '/api/trpc';

// Get bearer token from sessionStorage for auto-login
const getBearerToken = () => {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem('zero-mail-bearer-token');
};

export const api = createTRPCClient<AppRouter>({
    links: [
        httpBatchLink({
            maxItems: 1,
            url: getUrl(),
            transformer: superjson,
            fetch: (url, options) => {
                return fetch(url, {
                    ...options,
                    credentials: 'include',
                });
            },
            headers: () => {
                const headers: Record<string, string> = {
                    'Content-Type': 'application/json',
                };

                // Add bearer token from sessionStorage if available
                const bearerToken = getBearerToken();
                if (bearerToken) {
                    headers['Authorization'] = `Bearer ${bearerToken}`;
                }

                return headers;
            },
        }),
    ],
});
