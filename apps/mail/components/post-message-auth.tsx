'use client';

import { getTrustedOrigins, getPostMessageTargetOrigin } from '@/lib/embed-config';
import { useEffect } from 'react';

/**
 * Handles auto-authentication via postMessage from parent window (ruut_email)
 * Stores the bearer token in sessionStorage for API authentication
 */
export function PostMessageAuthHandler() {
  useEffect(() => {
    // Only run in browser
    if (typeof window === 'undefined') return;

    // Check if we already have a bearer token
    const existingToken = sessionStorage.getItem('zero-mail-bearer-token');
    if (existingToken) {
      return;
    }

    const handleMessage = (event: MessageEvent) => {
      // Security: Only accept messages from trusted origins
      const trustedOrigins = getTrustedOrigins();

      if (!trustedOrigins.includes(event.origin)) {
        return;
      }

      const { type, payload } = event.data;

      if (type === 'AUTH_TOKEN' && payload?.token) {
        // Store bearer token in sessionStorage
        sessionStorage.setItem('zero-mail-bearer-token', payload.token);

        // Store user info for UI
        sessionStorage.setItem(
          'zero-mail-user',
          JSON.stringify({
            id: payload.user?.id,
            email: payload.user?.email,
            name: payload.user?.name || payload.user?.email,
            image: null,
            emailVerified: true,
          }),
        );

        // Only redirect if not already on a mail page
        const currentPath = window.location.pathname;
        if (!currentPath.startsWith('/mail')) {
          window.location.href = '/mail/inbox';
        }
      }
    };

    window.addEventListener('message', handleMessage);

    // Notify parent that we're ready
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'ZERO_MAIL_READY' }, getPostMessageTargetOrigin());
    }

    return () => window.removeEventListener('message', handleMessage);
  }, []);

  return null;
}
