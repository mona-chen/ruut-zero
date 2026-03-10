import { getRedirectUrl } from '@/lib/navigation';
import type { Route } from './+types/page';

export function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  return Response.redirect(getRedirectUrl('/mail/inbox', url));
}
