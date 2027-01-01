import { requireAdminPage } from '@/features/auth/require-admin-page';
import { ConsoleShell } from '@/features/admin/console-shell';
import { NO_INDEX_METADATA } from '@/features/seo/site-seo';

export const metadata = NO_INDEX_METADATA;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const authenticatedUser = await requireAdminPage();

  return <ConsoleShell authenticatedUser={authenticatedUser}>{children}</ConsoleShell>;
}
