import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { id: string; email: string; displayName: string; role: string };
type AuthAccount = { id: string; email: string; email_confirmed_at?: string; app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> };

const state = vi.hoisted(() => ({
  tokenUserId: 'auth-new',
  rows: [] as { id: string; email: string; displayName: string; role: string }[],
  authAccounts: [] as { id: string; email: string; email_confirmed_at?: string; app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> }[],
  authServiceIsDown: false,
}));

vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_SUPABASE_URL: 'https://project.example.com' } }));
vi.mock('jose', () => ({
  createRemoteJWKSet: () => null,
  jwtVerify: async () => ({ payload: { sub: state.tokenUserId, email: 'person@example.com', user_metadata: { full_name: 'New Person' }, aal: 'aal2' } }),
}));
vi.mock('@/supabase/admin-client', () => ({
  getSupabaseAdminClient: () => ({
    auth: {
      admin: {
        getUserById: async (userId: string) => {
          if (state.authServiceIsDown) return { data: { user: null }, error: { status: 500, message: 'down' } };
          const user = state.authAccounts.find((account) => account.id === userId);
          return user ? { data: { user }, error: null } : { data: { user: null }, error: { status: 404, message: 'User not found' } };
        },
      },
    },
  }),
}));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  const asValues = (row: Row) => [row.id, row.email, row.displayName, row.role, '2027-01-01 00:00:00+00'];
  const { db } = createRecordingDb(({ sql, params }) => {
    if (sql.startsWith('insert')) {
      const [id, email, displayName, role] = params as string[];
      if (state.rows.some((row) => row.email === email)) throw Object.assign(new Error('duplicate email'), { code: '23505' });
      const row = { id: id!, email: email!, displayName: displayName!, role: role! };
      state.rows.push(row);
      return [asValues(row)];
    }
    const column = sql.includes('"users"."email" =') ? 'email' : 'id';
    return state.rows.filter((row) => row[column] === params[0]).map(asValues);
  });
  return { db };
});

const { getAuthenticatedUser } = await import('@/features/auth/get-authenticated-user');
const signIn = () => getAuthenticatedUser(new Request('https://app.example.com', { headers: { authorization: 'Bearer token' } }));

const confirmed = (id: string): AuthAccount => ({ id, email: 'person@example.com', email_confirmed_at: '2027-01-01' });
const existingRow = (role: string): Row => ({ id: 'auth-old', email: 'person@example.com', displayName: 'Existing Person', role });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.assign(state, { rows: [], authAccounts: [confirmed('auth-new')], authServiceIsDown: false });
});

describe('first sign-in', () => {
  it('creates a learner for a new account', async () => {
    await expect(signIn()).resolves.toMatchObject({ userId: 'auth-new', role: 'learner' });
    expect(state.rows).toHaveLength(1);
  });

  it("does not bring a deleted account back while its old session token is still valid", async () => {
    state.authAccounts = [];
    await expect(signIn()).resolves.toBeNull();
    expect(state.rows).toEqual([]);
  });

  it('reports an error, instead of guessing, when the account cannot be checked', async () => {
    state.authServiceIsDown = true;
    await expect(signIn()).rejects.toThrow();
    expect(state.rows).toEqual([]);
  });
});

describe('a new account whose email already has a record', () => {
  it('is reconnected to a learner record whose own account was deleted', async () => {
    state.rows = [existingRow('learner')];
    await expect(signIn()).resolves.toMatchObject({ userId: 'auth-old', displayName: 'Existing Person', role: 'learner' });
  });

  it('is refused while the original account still exists', async () => {
    state.rows = [existingRow('learner')];
    state.authAccounts.push(confirmed('auth-old'));
    await expect(signIn()).resolves.toBeNull();
  });

  it('is refused when the email was never confirmed', async () => {
    state.rows = [existingRow('learner')];
    state.authAccounts = [{ id: 'auth-new', email: 'person@example.com' }];
    await expect(signIn()).resolves.toBeNull();
  });

  it.each(['admin', 'instructor'])('never takes over an %s record on its own', async (role) => {
    state.rows = [existingRow(role)];
    await expect(signIn()).resolves.toBeNull();
  });

  it.each(['admin', 'instructor'])('is reconnected to an %s record that was deliberately linked to it', async (role) => {
    state.rows = [existingRow(role)];
    state.authAccounts = [{ ...confirmed('auth-new'), app_metadata: { linked_user_id: 'auth-old' } }];
    await expect(signIn()).resolves.toMatchObject({ userId: 'auth-old', role });
  });

  it('is refused when the link names another record, or was set by the user themselves', async () => {
    state.rows = [existingRow('admin')];
    state.authAccounts = [{ ...confirmed('auth-new'), app_metadata: { linked_user_id: 'someone-else' } }];
    await expect(signIn()).resolves.toBeNull();
    state.authAccounts = [{ ...confirmed('auth-new'), user_metadata: { linked_user_id: 'auth-old' } }];
    await expect(signIn()).resolves.toBeNull();
  });

  it('is refused despite a link while the original account exists or the email is unconfirmed', async () => {
    state.rows = [existingRow('admin')];
    const linked = { ...confirmed('auth-new'), app_metadata: { linked_user_id: 'auth-old' } };
    state.authAccounts = [linked, confirmed('auth-old')];
    await expect(signIn()).resolves.toBeNull();
    state.authAccounts = [{ ...linked, email_confirmed_at: undefined }];
    await expect(signIn()).resolves.toBeNull();
  });
});
