import { redirect } from 'next/navigation';
import { getAuthenticatedUserFromSession } from './get-authenticated-user';
import type { AuthenticatedUser } from './auth-types';

// Call this first in every page under /admin, before loading any data. The check in admin/layout.tsx
// is not enough on its own: Next.js renders a page even when its layout redirects, and the page's
// content is then included in the response. The user lookup is cached per request, so checking in
// both places costs nothing extra.
export async function requireAdminPage(): Promise<AuthenticatedUser> {
  const authenticatedUser = await getAuthenticatedUserFromSession();
  if (!authenticatedUser) redirect('/sign-in');
  if (authenticatedUser.isAwaitingAdminTwoFactor) redirect('/two-factor');
  if (authenticatedUser.role !== 'admin') redirect('/sign-in');
  return authenticatedUser;
}
