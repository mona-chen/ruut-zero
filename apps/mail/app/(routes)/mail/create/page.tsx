import { authProxy } from '@/lib/auth-proxy';
import { getRedirectUrl } from '@/lib/navigation';
import type { Route } from './+types/page';

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const isEmbedMode = url.searchParams.get('embed') === 'true';

  // In embed mode, bypass Better Auth completely
  if (!isEmbedMode) {
    const session = await authProxy.api.getSession({ headers: request.headers });
    if (!session) return Response.redirect(`${import.meta.env.VITE_PUBLIC_APP_URL}/login`);
  }
  const params = Object.fromEntries(url.searchParams.entries()) as {
    to?: string;
    subject?: string;
    body?: string;
  };
  const toParam = params.to || 'someone@someone.com';
  
  return Response.redirect(
    getRedirectUrl('/mail/inbox', url, {
      isComposeOpen: 'true',
      to: toParam,
      ...(params.subject && { subject: params.subject }),
    }),
  );
}

// export async function generateMetadata({ searchParams }: any) {
//   // Need to await searchParams in Next.js 15+
//   const params = await searchParams;

//   const toParam = params.to || 'someone';

//   // Create common metadata properties
//   const title = `Email ${toParam} on Zero`;
//   const description = 'Zero - The future of email is here';
//   const imageUrl = `/og-api/create?to=${encodeURIComponent(toParam)}${params.subject ? `&subject=${encodeURIComponent(params.subject)}` : ''}`;

//   // Create metadata object
//   return {
//     title,
//     description,
//     openGraph: {
//       title,
//       description,
//       images: [imageUrl],
//     },
//     twitter: {
//       card: 'summary_large_image',
//       title,
//       description,
//       images: [imageUrl],
//     },
//   };
// }
