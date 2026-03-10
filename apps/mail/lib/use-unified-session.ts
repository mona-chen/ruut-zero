import { useImapAuth } from './imap-auth';
import { useSession } from './auth-client';

/**
 * Unified hook that checks both Better Auth and IMAP auth
 * Used for components that need to work in both regular and embed modes
 */
export function useUnifiedSession() {
  const imapAuth = useImapAuth();
  const betterAuthSession = useSession();

  // If in IMAP embed mode, use that auth
  if (imapAuth.isAuthenticated) {
    return {
      data: {
        user: imapAuth.user,
        session: {
          token: imapAuth.token,
          userId: imapAuth.user?.id,
        },
      },
      isPending: false,
      error: null,
    };
  }

  // Otherwise use Better Auth
  return betterAuthSession;
}
