import { HotkeyProviderWrapper } from '@/components/providers/hotkey-provider-wrapper';
import { OnboardingWrapper } from '@/components/onboarding';
import { AppSidebar } from '@/components/ui/app-sidebar';
import { ImapAuthProvider } from '@/lib/imap-auth';
import { ImapAuthGate } from '@/components/imap-auth-gate';
import { Outlet } from 'react-router';

export default function MailLayout() {
  return (
    <ImapAuthProvider>
      <ImapAuthGate>
        <HotkeyProviderWrapper>
          <AppSidebar />
          <div className="bg-sidebar dark:bg-sidebar w-full">
            <Outlet />
          </div>
          <OnboardingWrapper />
        </HotkeyProviderWrapper>
      </ImapAuthGate>
    </ImapAuthProvider>
  );
}
