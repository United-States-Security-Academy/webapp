import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '@/features/auth/auth-types';

// Next.js renders a page even when its layout redirects, and sends the page's content in the
// response. A check in admin/layout.tsx alone therefore leaks the page to signed-out visitors, so
// every admin page must refuse non-admins itself, before it loads anything.

const mocks = vi.hoisted(() => ({
  user: null as AuthenticatedUser | null,
  databaseCalls: [] as string[],
}));

vi.mock('@/features/auth/get-authenticated-user', () => ({
  getAuthenticatedUserFromSession: async () => mocks.user,
  getAuthenticatedUser: async () => mocks.user,
}));

vi.mock('@/env', () => ({ env: {} }));

// Any use of the database is recorded and then fails, so no real connection is ever made.
vi.mock('@/db/client', () => ({
  db: new Proxy(
    {},
    {
      get(_target, property) {
        mocks.databaseCalls.push(String(property));
        throw new Error('DATABASE_USED');
      },
    },
  ),
}));

const ADMIN_DIRECTORY = path.resolve(import.meta.dirname, '../src/app/admin');

// Found on disk rather than listed by hand, so a new admin page without a check fails here too.
const adminPages = readdirSync(ADMIN_DIRECTORY, { recursive: true, encoding: 'utf8' })
  .filter((file) => path.basename(file) === 'page.tsx')
  .map((file) => file.replaceAll('\\', '/'));

async function renderPage(file: string): Promise<unknown> {
  const { default: Page } = await import(pathToFileURL(path.join(ADMIN_DIRECTORY, file)).href);
  return Page({
    params: Promise.resolve({ userId: '00000000-0000-4000-8000-000000000000' }),
    searchParams: Promise.resolve({}),
  });
}

function buildUser(overrides: Partial<AuthenticatedUser>): AuthenticatedUser {
  return { userId: 'user-1', email: 'user@example.com', displayName: 'Test User', role: 'learner', ...overrides };
}

const REFUSED_VISITORS: { visitor: string; user: AuthenticatedUser | null; redirectsTo: string }[] = [
  { visitor: 'a signed-out visitor', user: null, redirectsTo: '/sign-in' },
  { visitor: 'a learner', user: buildUser({ role: 'learner' }), redirectsTo: '/sign-in' },
  { visitor: 'an instructor', user: buildUser({ role: 'instructor' }), redirectsTo: '/sign-in' },
  {
    visitor: 'an admin who has not entered their two-factor code',
    user: buildUser({ role: 'learner', isAwaitingAdminTwoFactor: true }),
    redirectsTo: '/two-factor',
  },
];

beforeEach(() => {
  mocks.user = null;
  mocks.databaseCalls.length = 0;
});

describe('admin pages', () => {
  it('finds the admin pages to check', () => {
    expect(adminPages).toEqual(expect.arrayContaining(['page.tsx', 'users/page.tsx', 'users/[userId]/page.tsx', 'discounts/page.tsx']));
  });

  describe.each(adminPages)('%s', (file) => {
    it.each(REFUSED_VISITORS)('redirects $visitor before loading any data', async ({ user, redirectsTo }) => {
      mocks.user = user;
      await expect(renderPage(file)).rejects.toMatchObject({ digest: expect.stringContaining(`NEXT_REDIRECT;replace;${redirectsTo};`) });
      expect(mocks.databaseCalls).toEqual([]);
    });

    it('lets an admin through to the data', async () => {
      mocks.user = buildUser({ role: 'admin' });
      await expect(renderPage(file)).rejects.toThrow('DATABASE_USED');
    });
  });
});
