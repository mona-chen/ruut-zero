'use client';

import { useImapAuth, isImapEmbedMode } from '@/lib/imap-auth';
import type { ReactNode } from 'react';

/**
 * Wrapper that delays rendering children until IMAP auth is complete
 * This prevents TRPC calls from firing before the bearer token is available
 */
export function ImapAuthGate({ children }: { children: ReactNode }) {
  const imapAuth = useImapAuth();
  
  // Only apply gate in embed mode
  if (!isImapEmbedMode()) {
    return <>{children}</>;
  }

  // Show loading while waiting for auth
  if (imapAuth.isLoading) {
    return (
      <div className="flex h-screen w-full items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Authenticating...</p>
        </div>
      </div>
    );
  }

  // If not authenticated after loading, show error
  if (!imapAuth.isAuthenticated) {
    return (
      <div className="flex h-screen w-full items-center justify-center">
        <div className="text-center">
          <p className="text-destructive mb-2">Authentication failed</p>
          <p className="text-muted-foreground text-sm">Please try opening the email again</p>
        </div>
      </div>
    );
  }

  // Auth complete, render children
  return <>{children}</>;
}