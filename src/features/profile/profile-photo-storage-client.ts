import { getSupabaseAdminClient } from '@/supabase/admin-client';

const PROFILE_PHOTO_BUCKET = 'profile-photos';
const PHOTO_VIEW_URL_TTL_SECONDS = 60 * 10;

export function buildProfilePhotoStoragePath(userId: string): string {
  return `${userId}/photo`;
}

export async function createProfilePhotoUploadUrl(storagePath: string) {
  const supabaseAdminClient = getSupabaseAdminClient();
  const { data, error } = await supabaseAdminClient.storage
    .from(PROFILE_PHOTO_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: true });
  if (error) throw new Error(`Failed to create profile photo upload URL: ${error.message}`);
  return { signedUrl: data.signedUrl, token: data.token, path: data.path };
}

// Short-lived links to show photos with, by user id. Only make them for someone allowed to see the
// photo: the learner themselves or an admin. The stored photo_url only says that a photo exists;
// its public address stops working once the bucket is private (migration 0023).
// A photo that can't be linked is left out, so the page shows the person's initials instead.
export async function createProfilePhotoViewUrls(people: { id: string; photoUrl: string | null }[]): Promise<Map<string, string>> {
  const userIdByPath = new Map(people.filter((person) => person.photoUrl).map((person) => [buildProfilePhotoStoragePath(person.id), person.id]));
  const urls = new Map<string, string>();
  if (userIdByPath.size === 0) return urls;

  const { data, error } = await getSupabaseAdminClient()
    .storage.from(PROFILE_PHOTO_BUCKET)
    .createSignedUrls([...userIdByPath.keys()], PHOTO_VIEW_URL_TTL_SECONDS);
  if (error) {
    console.error(`Failed to create profile photo links: ${error.message}`);
    return urls;
  }
  for (const item of data) {
    const userId = item.path && userIdByPath.get(item.path);
    if (userId && item.signedUrl) urls.set(userId, item.signedUrl);
  }
  return urls;
}

export function getProfilePhotoPublicUrl(storagePath: string): string {
  const supabaseAdminClient = getSupabaseAdminClient();
  const { data } = supabaseAdminClient.storage.from(PROFILE_PHOTO_BUCKET).getPublicUrl(storagePath);
  return data.publicUrl;
}
