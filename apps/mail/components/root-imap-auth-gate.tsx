'use client';

import {
  getTrustedOrigins,
  getPostMessageTargetOrigin,
  EMBED_AUTH_TIMEOUT,
  isEmbedMode,
} from '@/lib/embed-config';
import { useEffect, useState, type ReactNode } from 'react';

/**
 * Root-level auth gate that blocks the entire app until IMAP auth is complete
 * This must be placed ABOVE QueryProvider to prevent TRPC calls from firing early
 */
export function RootImapAuthGate({ children }: { children: ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Check if we're in embed mode
    const url = new URL(window.location.href);
    const isEmbedMode = url.searchParams.get('embed') === 'true';

    if (!isEmbedMode) {
      setIsLoading(false);
      setIsAuthenticated(true);
      return;
    }

    // Check for existing token
    const checkAuth = () => {
      const token = sessionStorage.getItem('zero-mail-bearer-token');
      console.log('[RootImapAuthGate] Checking for token:', token ? 'found' : 'not found');
      if (token) {
        setIsAuthenticated(true);
        setIsLoading(false);
        return true;
      }
      return false;
    };

    if (checkAuth()) return;

    // Listen for auth token via postMessage
    const handleMessage = (event: MessageEvent) => {
      try {
        // Get trusted origins - fallback to allowing all in case of error
        let trustedOrigins: string[] = [];
        try {
          trustedOrigins = getTrustedOrigins();
        } catch (e) {
          console.warn('[RootImapAuthGate] Error getting trusted origins, allowing all:', e);
          trustedOrigins = [event.origin]; // Allow the sender's origin
        }

        console.log('[RootImapAuthGate] Received message:', event.data?.type, 'from:', event.origin);
        console.log('[RootImapAuthGate] Trusted origins:', trustedOrigins);

        // Always allow messages from parent window in embed mode
        const isFromParent = window.parent !== window && event.source === window.parent;
        
        if (!trustedOrigins.includes(event.origin) && !isFromParent) {
          console.log('[RootImapAuthGate] Origin not trusted:', event.origin);
          return;
        }

        const { type, payload } = event.data;

        if (type === 'AUTH_TOKEN' && payload?.token) {
          console.log('[RootImapAuthGate] Received AUTH_TOKEN, storing token. Token length:', payload.token.length);
          console.log('[RootImapAuthGate] Payload:', JSON.stringify(payload, null, 2));
          
          try {
            sessionStorage.setItem('zero-mail-bearer-token', payload.token);
            sessionStorage.setItem('zero-mail-user', JSON.stringify(payload.user));
            
            // Verify it was stored
            const verifyToken = sessionStorage.getItem('zero-mail-bearer-token');
            console.log('[RootImapAuthGate] Token stored successfully:', verifyToken ? 'Yes' : 'No');
            console.log('[RootImapAuthGate] Verified token length:', verifyToken?.length);
            
            setIsAuthenticated(true);
            setIsLoading(false);
          } catch (e) {
            console.error('[RootImapAuthGate] Error storing token:', e);
          }
        }
      } catch (error) {
        console.error('[RootImapAuthGate] Error in message handler:', error);
      }
    };

    window.addEventListener('message', handleMessage);

    // Also listen for storage events (in case token is set by another tab/component)
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'zero-mail-bearer-token' && event.newValue) {
        console.log('[RootImapAuthGate] Token added to sessionStorage via storage event');
        setIsAuthenticated(true);
        setIsLoading(false);
      }
    };

    window.addEventListener('storage', handleStorage);

    // Periodically check for token (in case it was set before storage event listener was attached)
    const interval = setInterval(() => {
      if (checkAuth()) {
        clearInterval(interval);
      }
    }, 500);

    // Notify parent we're ready
    if (window.parent !== window) {
      const targetOrigin = getPostMessageTargetOrigin();
      console.log('[RootImapAuthGate] Sending ZERO_MAIL_READY to parent, target origin:', targetOrigin);
      window.parent.postMessage({ type: 'ZERO_MAIL_READY' }, targetOrigin);
    } else {
      console.log('[RootImapAuthGate] Not in iframe, skipping ZERO_MAIL_READY');
    }

    // Timeout after 30 seconds (configurable via EMBED_AUTH_TIMEOUT)
    const timeout = setTimeout(() => {
      setIsLoading(false);
    }, EMBED_AUTH_TIMEOUT);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorage);
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, []);

  if (isLoading) {
    return (
      <div className="bg-background flex h-screen w-full items-center justify-center">
        <div className="text-center">
          <div className="border-primary mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-b-2"></div>
          <p className="text-muted-foreground text-lg">Loading email client...</p>
          <p className="text-muted-foreground mt-2 text-sm">Please wait while we authenticate</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const handleManualCheck = () => {
      const token = sessionStorage.getItem('zero-mail-bearer-token');
      console.log('[RootImapAuthGate] Manual check - Token:', token ? `Found (${token.length} chars)` : 'Not found');
      console.log('[RootImapAuthGate] Manual check - All sessionStorage keys:', Object.keys(sessionStorage));
      // Use console instead of alert since iframe might block alerts
      if (token) {
        console.log('%c[RootImapAuthGate] TOKEN FOUND:', 'color: green; font-weight: bold;', token.substring(0, 30) + '...');
      } else {
        console.log('%c[RootImapAuthGate] NO TOKEN IN STORAGE', 'color: red; font-weight: bold;');
      }
    };

    return (
      <div className="bg-background flex h-screen w-full items-center justify-center">
        <div className="text-center max-w-md px-4">
          <p className="text-destructive mb-2 text-lg">Authentication Failed</p>
          <p className="text-muted-foreground mb-4">Unable to access your email</p>
          <div className="bg-muted p-3 rounded text-left text-sm">
            <p className="font-semibold mb-1">Debug Info:</p>
            <p className="text-muted-foreground">• Embed mode: {isEmbedMode() ? 'yes' : 'no'}</p>
            <p className="text-muted-foreground">• Token in storage: {sessionStorage.getItem('zero-mail-bearer-token') ? 'yes' : 'no'}</p>
            <p className="text-muted-foreground">• Trusted origins: {(typeof window !== 'undefined' && window.location?.origin) || 'unknown'}</p>
          </div>
          <button 
            onClick={handleManualCheck}
            className="mt-4 px-4 py-2 bg-primary text-primary-foreground rounded hover:bg-primary/90"
          >
            Check Token Manually
          </button>
          <p className="text-muted-foreground mt-4 text-sm">
            Please close and reopen the email client
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
