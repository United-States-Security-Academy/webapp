import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

async function getHeadersForEveryPage() {
  const config = typeof nextConfig === 'function' ? await (nextConfig as () => Promise<{ headers?: () => Promise<unknown> }>)() : nextConfig;
  const rules = (await config.headers?.()) as { source: string; headers: { key: string; value: string }[] }[];
  return new Map(rules.find((rule) => rule.source === '/:path*')?.headers.map(({ key, value }) => [key, value]));
}

describe('Content-Security-Policy', () => {
  it('blocks plugins, base address changes, foreign form targets and framing on every page', async () => {
    const policy = (await getHeadersForEveryPage()).get('Content-Security-Policy');
    for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"]) {
      expect(policy).toContain(directive);
    }
  });

  it('only reports, and does not block, what the full source list would refuse', async () => {
    const headers = await getHeadersForEveryPage();
    expect(headers.get('Content-Security-Policy')).not.toContain('script-src');
    expect(headers.get('Content-Security-Policy-Report-Only')).toContain("script-src 'self'");
  });
});
