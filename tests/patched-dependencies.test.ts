import { describe, expect, it } from 'vitest';
import packageLock from '../package-lock.json';

// Versions below these have published security holes that affect this app. The lockfile is checked
// because it decides what CI and Vercel install, including packages we don't list ourselves.
const MINIMUM_SAFE_VERSIONS = {
  // Remote code execution through image optimization (GHSA-2464-fhr4-w9xw), Server Action denial of
  // service (GHSA-p3m5-59mp-jv5r), and two issues fixed in 15.5.29 (GHSA-7qx7-33qx-rqx2, GHSA-f3mh-rxg3-f5g2).
  next: '15.5.29',
  // The image library behind the same remote code execution issue (GHSA-wq5f-xc86-pv6w).
  sharp: '0.35.5',
};

function isAtLeast(version: string, minimum: string): boolean {
  return version.localeCompare(minimum, 'en', { numeric: true }) >= 0;
}

const lockedPackages = Object.entries(packageLock.packages as Record<string, { version?: string }>);

describe('packages with known security holes', () => {
  it.each(Object.entries(MINIMUM_SAFE_VERSIONS))('locks %s to at least %s', (name, minimum) => {
    // Every copy counts, including one nested inside another package.
    const versions = lockedPackages
      .filter(([location]) => location === `node_modules/${name}` || location.endsWith(`/node_modules/${name}`))
      .map(([, lockedPackage]) => lockedPackage.version ?? '');
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.filter((version) => !isAtLeast(version, minimum))).toEqual([]);
  });
});
