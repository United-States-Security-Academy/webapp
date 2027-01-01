import { describe, expect, it, vi } from 'vitest';

vi.mock('@/supabase/server-client', () => ({
  getSupabaseServerClient: async () => ({ auth: { exchangeCodeForSession: async () => ({ error: null }) } }),
}));
const { GET } = await import('@/app/auth/callback/route');

async function getDestination(next?: string) {
  const url = new URL('https://app.example.com/auth/callback?code=abc');
  if (next !== undefined) url.searchParams.set('next', next);
  return (await GET(new Request(url))).headers.get('location');
}

describe('after Google sign-in', () => {
  it.each(['https://evil.example', '//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', 'javascript:alert(1)', 'https://app.example.com.evil.example', 'https://', ''])(
    'never leaves the site when next is %j',
    async (next) => {
      await expect(getDestination(next)).resolves.toBe('https://app.example.com/post-sign-in');
    },
  );

  it('goes to the normal landing page by default, and to a page on this site when asked', async () => {
    await expect(getDestination()).resolves.toBe('https://app.example.com/post-sign-in');
    await expect(getDestination('/dashboard/profile?tab=1')).resolves.toBe('https://app.example.com/dashboard/profile?tab=1');
  });
});
