import { QueryProvider } from './query-provider';
import { AutumnProvider } from 'autumn-js/react';
import { RootImapAuthGate } from '@/components/root-imap-auth-gate';
import type { PropsWithChildren } from 'react';

export function ServerProviders({
  children,
  connectionId,
}: PropsWithChildren<{ connectionId: string | null }>) {
  return (
    <AutumnProvider backendUrl={import.meta.env.VITE_PUBLIC_BACKEND_URL}>
      <QueryProvider connectionId={connectionId}>
        <RootImapAuthGate>{children}</RootImapAuthGate>
      </QueryProvider>
    </AutumnProvider>
  );
}
