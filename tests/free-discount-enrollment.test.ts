import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ isActive: true, maxRedemptions: null as number | null, redemptionCount: 0, alreadyRedeemed: false, percentOff: 100 }));
const recording = vi.hoisted(() => ({ current: null as unknown as { queries: { sql: string; params: unknown[] }[] } }));
const stripe = vi.hoisted(() => ({ create: vi.fn<(options: Record<string, unknown>) => Promise<{ url: string }>>(async () => ({ url: 'https://checkout.example.com' })) }));

vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_APP_URL: 'https://app.example.com' } }));
vi.mock('@/features/auth/get-authenticated-user', () => ({
  getAuthenticatedUserFromSession: async () => ({ userId: 'user-1', email: 'u@example.com', displayName: 'User', role: 'learner' }),
}));
vi.mock('@/features/courses/course-queries', () => ({
  getCourseBySlug: async () => ({ id: 'course-1', slug: 'course', title: 'Course', status: 'published', priceAmountMinor: 4900, currency: 'USD' }),
}));
vi.mock('@/features/enrollments/enrollment-queries', () => ({ isUserEnrolledInCourse: async () => false }));
vi.mock('@/features/payments/stripe-client', () => ({ getStripeClient: () => ({ checkout: { sessions: { create: stripe.create } } }) }));
// The first check passes: these tests are about what changes between that check and the enrollment.
vi.mock('@/features/discounts/resolve-discount', () => ({
  resolveDiscountForCourse: async () => ({ success: true, discountCode: { id: 'code-1' }, discountedAmountMinor: 4900 - 49 * state.percentOff }),
}));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  const created = createRecordingDb(({ sql }) => {
    if (sql.startsWith('insert into "discount_code_redemptions"')) return state.alreadyRedeemed ? [] : [['redemption-1']];
    if (sql.includes('count(')) return [[state.redemptionCount]];
    if (sql.includes('from "discount_codes"')) return [[state.isActive, null, state.maxRedemptions]];
    return [];
  });
  recording.current = created;
  return { db: created.db };
});

const { createCourseCheckoutSession } = await import('@/features/payments/create-checkout-session');
const enrolled = () => recording.current.queries.some(({ sql }) => sql.startsWith('insert into "enrollments"'));

beforeEach(() => {
  Object.assign(state, { isActive: true, maxRedemptions: null, redemptionCount: 0, alreadyRedeemed: false, percentOff: 100 });
  recording.current.queries.length = 0;
  stripe.create.mockClear();
});

describe('a code that makes the course free', () => {
  it('enrolls the learner, holding a lock on the code while it is used', async () => {
    await expect(createCourseCheckoutSession('course', 'FREE')).resolves.toMatchObject({ success: true, data: { checkoutUrl: null } });
    expect(enrolled()).toBe(true);
    const statements = recording.current.queries.map(({ sql }) => sql);
    const transactionStart = statements.indexOf('begin');
    expect(statements[transactionStart + 1]).toMatch(/from "discount_codes".* for update$/);
  });

  it('does not enroll when someone else took the last use first', async () => {
    Object.assign(state, { maxRedemptions: 1, redemptionCount: 1 });
    await expect(createCourseCheckoutSession('course', 'FREE')).resolves.toMatchObject({ success: false });
    expect(enrolled()).toBe(false);
  });

  it('does not enroll when the same learner already used the code in another tab', async () => {
    state.alreadyRedeemed = true;
    await expect(createCourseCheckoutSession('course', 'FREE')).resolves.toMatchObject({ success: false });
    expect(enrolled()).toBe(false);
  });

  it('does not enroll when the code was switched off meanwhile', async () => {
    state.isActive = false;
    await expect(createCourseCheckoutSession('course', 'FREE')).resolves.toMatchObject({ success: false });
    expect(enrolled()).toBe(false);
  });
});

describe('a code that lowers the price', () => {
  it('gives a payment page that expires in about 30 minutes, so old discounted pages cannot pile up', async () => {
    state.percentOff = 50;
    await expect(createCourseCheckoutSession('course', 'HALF')).resolves.toMatchObject({ success: true });
    const expiresAt = Number(stripe.create.mock.calls[0]?.[0].expires_at);
    const minutesLeft = (expiresAt - Date.now() / 1000) / 60;
    expect(minutesLeft).toBeGreaterThan(30);
    expect(minutesLeft).toBeLessThan(35);
  });
});
