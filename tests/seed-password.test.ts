import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSeedPassword } from '../scripts/seed-password';

// The seed script is only ever read as text here. Never import scripts/seed.ts in a test: it runs
// on import, against whatever database .env.local points at.
const ROOT = path.resolve(import.meta.dirname, '..');
const scripts = readdirSync(path.join(ROOT, 'scripts')).filter((file) => file.endsWith('.ts'));

describe('seed account password', () => {
  it.each(scripts)('is not written in scripts/%s', (file) => {
    const source = readFileSync(path.join(ROOT, 'scripts', file), 'utf8');
    // A quoted value assigned to anything named "password". Booleans keep a match out of the output.
    expect(/password\w*\s*[:=]\s*['"`][^'"`]+['"`]/i.test(source)).toBe(false);
  });

  it('is not shown next to the seeded accounts in the README', () => {
    const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    expect(/@ussa-academy\.com`\s*\/\s*`(?!SEED_PASSWORD`)/.test(readme)).toBe(false);
  });

  it('comes from SEED_PASSWORD', () => {
    expect(readSeedPassword({ SEED_PASSWORD: 'x'.repeat(16) })).toBe('x'.repeat(16));
  });

  it.each([undefined, '', '   ', 'x'.repeat(15)])('stops the seed when SEED_PASSWORD is missing or short (%j)', (value) => {
    expect(() => readSeedPassword({ SEED_PASSWORD: value })).toThrow('Nothing was changed');
  });
});
