import { cache } from 'react';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { users } from '@/db/schema';
import { getSupabaseAdminClient } from '@/supabase/admin-client';
import { getSupabaseServerClient } from '@/supabase/server-client';
import { env } from '@/env';
import type { AuthenticatedUser } from './auth-types';

// Supabase signs session tokens with a rotating key pair, not a static secret — verify against the published JWKS.
const supabaseAuthIssuer = `${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;
const supabaseJwks = createRemoteJWKSet(new URL(`${supabaseAuthIssuer}/.well-known/jwks.json`));

function extractBearerToken(request: Request): string | null {
  const authorizationHeader = request.headers.get('authorization');
  if (!authorizationHeader?.startsWith('Bearer ')) return null;
  return authorizationHeader.slice('Bearer '.length);
}

async function extractCookieAccessToken(): Promise<string | null> {
  const supabase = await getSupabaseServerClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

interface SupabaseTokenClaims {
  userId: string;
  email?: string;
  displayName?: string;
  // 'aal2' once the session has passed a second factor (authenticator code); 'aal1' for password/Google alone.
  assuranceLevel?: string;
}

async function verifySupabaseAccessToken(supabaseAccessToken: string): Promise<SupabaseTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(supabaseAccessToken, supabaseJwks, {
      issuer: supabaseAuthIssuer,
      audience: 'authenticated',
    });
    if (typeof payload.sub !== 'string') return null;

    const userMetadata = payload.user_metadata as { full_name?: string; name?: string } | undefined;
    return {
      userId: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      displayName: userMetadata?.full_name || userMetadata?.name,
      assuranceLevel: typeof payload.aal === 'string' ? payload.aal : undefined,
    };
  } catch {
    return null;
  }
}

async function getUserRecordById(userId: string) {
  const [userRecord] = await db.select().from(users).where(eq(users.id, userId));
  return userRecord ?? null;
}

async function getUserRecordByEmail(email: string) {
  const [userRecord] = await db.select().from(users).where(eq(users.email, email));
  return userRecord ?? null;
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === '23505';
}

// Asks Supabase itself whether the account still exists: a session token stays valid for a while
// after its account is deleted.
async function getSupabaseAuthAccount(userId: string) {
  const { data, error } = await getSupabaseAdminClient().auth.admin.getUserById(userId);
  if (error?.status === 404) return null;
  if (error) throw new Error(`Failed to look up auth account: ${error.message}`);
  return data.user;
}

// A new Auth account whose email already belongs to one of our rows. That is normally someone
// whose Auth account was deleted directly in Supabase (bypassing our own admin "delete user"
// action, which removes the row too) and who signed up again. Our row, and everything tied to it
// (enrollments, progress, certificates), is then reconnected to them, but only if:
// - they have confirmed they own the email;
// - the original account is really gone (it may just have changed its email address);
// - the row is a learner's. Staff access must not come back just by signing up again: it needs
//   linked_user_id set to the row's id in the new account's app_metadata, which only someone with
//   access to the Supabase project can do (users can edit their user_metadata, not this).
async function reconnectExistingRecord(
  authAccount: { id: string; email_confirmed_at?: string; app_metadata?: Record<string, unknown> },
  email: string,
) {
  const existingUser = await getUserRecordByEmail(email);
  if (!existingUser) return null;

  const isLinked = authAccount.app_metadata?.linked_user_id === existingUser.id;
  const canReconnect =
    (existingUser.role === 'learner' || isLinked) && Boolean(authAccount.email_confirmed_at) && !(await getSupabaseAuthAccount(existingUser.id));
  if (!canReconnect) {
    console.error('Refused to connect a new auth account to an existing user record', {
      authUserId: authAccount.id,
      existingUserId: existingUser.id,
    });
    return null;
  }
  return existingUser;
}

// Instructor/admin accounts are always created deliberately (seed script, future admin invite
// flow) — this only ever provisions the 'learner' role, for people who self-registered via
// Supabase Auth directly (e.g. the sign-up form) and have no row in our own `users` table yet.
async function provisionLearnerRecord(claims: SupabaseTokenClaims) {
  const authAccount = await getSupabaseAuthAccount(claims.userId);
  if (!authAccount) return null;

  const email = authAccount.email || `${claims.userId}@unknown.local`;
  const displayName = claims.displayName || email.split('@')[0] || email;

  try {
    const [createdUser] = await db
      .insert(users)
      .values({ id: claims.userId, email, displayName, role: 'learner' })
      .onConflictDoNothing({ target: users.id })
      .returning();

    // onConflictDoNothing returns nothing on a race (another request provisioned it first) —
    // the row exists either way, so just re-read it.
    return createdUser ?? (await getUserRecordById(claims.userId));
  } catch (error) {
    // The insert above only guards against a conflict on `id`, so this is a conflict on `email`.
    if (isUniqueConstraintViolation(error)) return reconnectExistingRecord(authAccount, email);
    throw error;
  }
}

async function resolveAuthenticatedUser(supabaseAccessToken: string | null): Promise<AuthenticatedUser | null> {
  if (!supabaseAccessToken) return null;

  const claims = await verifySupabaseAccessToken(supabaseAccessToken);
  if (!claims) return null;

  const userRecord = (await getUserRecordById(claims.userId)) ?? (await provisionLearnerRecord(claims));
  if (!userRecord) return null;

  // Admin powers require two-factor. Until the session reaches aal2, an admin is treated as a
  // learner everywhere (pages, Server Actions, API routes) and sent to /two-factor to finish.
  if (userRecord.role === 'admin' && claims.assuranceLevel !== 'aal2') {
    return {
      userId: userRecord.id,
      email: userRecord.email,
      displayName: userRecord.displayName,
      role: 'learner',
      isAwaitingAdminTwoFactor: true,
    };
  }

  return {
    userId: userRecord.id,
    email: userRecord.email,
    displayName: userRecord.displayName,
    role: userRecord.role,
  };
}

// Single entry point for identity — bearer header (mobile) or session cookie (web/PWA), never both parsed ad hoc elsewhere.
export async function getAuthenticatedUser(request: Request): Promise<AuthenticatedUser | null> {
  const supabaseAccessToken = extractBearerToken(request) ?? (await extractCookieAccessToken());
  return resolveAuthenticatedUser(supabaseAccessToken);
}

// Cookie-only variant for Server Actions, which receive no Request object to read a bearer header from.
// Wrapped in React's cache() so a layout and its page share one lookup per request instead of
// each verifying the session and querying the user row (outside a render it simply runs each time).
export const getAuthenticatedUserFromSession = cache(async (): Promise<AuthenticatedUser | null> => {
  const supabaseAccessToken = await extractCookieAccessToken();
  return resolveAuthenticatedUser(supabaseAccessToken);
});
