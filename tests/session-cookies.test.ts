import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const created = vi.hoisted(() => ({ options: [] as { cookieOptions?: { secure?: boolean } }[] }));
const record = vi.hoisted(() => (_url: string, _key: string, options: { cookieOptions?: { secure?: boolean } } = {}) => {
  created.options.push(options);
  return { auth: { getUser: async () => ({}) } };
});
vi.mock('@supabase/ssr', () => ({ createBrowserClient: record, createServerClient: record }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock('@/env', () => ({ env: {} }));
vi.mock('../env', () => ({ env: {} }));

// Every place that can write the session cookie. If one leaves Secure out, it undoes the others.
const WRITERS: [string, () => Promise<unknown>][] = [
  ['the browser', async () => (await import('@/supabase/browser-client')).getSupabaseBrowserClient()],
  ['the server', async () => (await import('@/supabase/server-client')).getSupabaseServerClient()],
  [
    'the middleware',
    async () => {
      const { NextRequest } = await import('next/server');
      return (await import('@/middleware')).middleware(new NextRequest('https://app.example.com/'));
    },
  ],
];

beforeEach(() => {
  vi.resetModules();
  created.options.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe.each(WRITERS)('session cookies written by %s', (_writer, createClient) => {
  it('are only ever sent over HTTPS on the live site', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await createClient();
    expect(created.options[0]?.cookieOptions?.secure).toBe(true);
  });

  it('still work over plain HTTP in local development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await createClient();
    expect(created.options[0]?.cookieOptions?.secure).toBe(false);
  });
});
