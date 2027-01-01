import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ createSignedUrls: vi.fn() }));
vi.mock('@/env', () => ({ env: {} }));
vi.mock('@/supabase/admin-client', () => ({
  getSupabaseAdminClient: () => ({ storage: { from: (bucket: string) => ({ createSignedUrls: (...args: unknown[]) => storage.createSignedUrls(bucket, ...args) }) } }),
}));

const { createProfilePhotoViewUrls } = await import('@/features/profile/profile-photo-storage-client');
const PUBLIC_URL = 'https://project.example.com/storage/v1/object/public/profile-photos/user-1/photo?v=1';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  storage.createSignedUrls.mockReset();
});

describe('createProfilePhotoViewUrls', () => {
  it('gives short-lived signed links, only for users who have a photo', async () => {
    storage.createSignedUrls.mockResolvedValue({ data: [{ path: 'user-1/photo', signedUrl: 'https://signed', error: null }], error: null });
    const urls = await createProfilePhotoViewUrls([{ id: 'user-1', photoUrl: PUBLIC_URL }, { id: 'user-2', photoUrl: null }]);
    expect(storage.createSignedUrls).toHaveBeenCalledWith('profile-photos', ['user-1/photo'], 600);
    expect([...urls]).toEqual([['user-1', 'https://signed']]);
  });

  it('does not contact storage when nobody has a photo', async () => {
    await expect(createProfilePhotoViewUrls([{ id: 'user-1', photoUrl: null }])).resolves.toEqual(new Map());
    expect(storage.createSignedUrls).not.toHaveBeenCalled();
  });

  it('falls back to initials, not an error page, when a link cannot be made', async () => {
    storage.createSignedUrls.mockResolvedValue({ data: null, error: { message: 'down' } });
    await expect(createProfilePhotoViewUrls([{ id: 'user-1', photoUrl: PUBLIC_URL }])).resolves.toEqual(new Map());
    storage.createSignedUrls.mockResolvedValue({ data: [{ path: 'user-1/photo', signedUrl: '', error: 'not found' }], error: null });
    await expect(createProfilePhotoViewUrls([{ id: 'user-1', photoUrl: PUBLIC_URL }])).resolves.toEqual(new Map());
  });
});

describe('pages', () => {
  it('never show the stored public address', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const appDirectory = new URL('../src/app/', import.meta.url);
    const offenders = readdirSync(appDirectory, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => /src=\{\w+\.photoUrl\}/.test(readFileSync(new URL(file.replaceAll('\\', '/'), appDirectory), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
