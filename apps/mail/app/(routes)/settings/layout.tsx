import { SettingsLayoutContent } from '@/components/ui/settings-content';
import { Outlet } from 'react-router';
import { authProxy } from '@/lib/auth-proxy';
import type { Route } from './+types/layout';
import { getRedirectUrl } from '@/lib/navigation';

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const isEmbedMode = url.searchParams.get('embed') === 'true';

  // In embed mode, bypass Better Auth completely
  if (!isEmbedMode) {
    const session = await authProxy.api.getSession({ headers: request.headers });
    if (!session) {
      return Response.redirect(getRedirectUrl('/login', url));
    }
  }

  return null;
}

export default function SettingsLayout() {
  return (
    <SettingsLayoutContent>
      <Outlet />
    </SettingsLayoutContent>
  );
}