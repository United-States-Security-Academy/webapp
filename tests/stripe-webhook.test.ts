import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ event: {} as unknown }));
const recording = vi.hoisted(() => ({ current: null as unknown as { queries: { sql: string; params: unknown[] }[] } }));

vi.mock('@/env', () => ({ env: { STRIPE_WEBHOOK_SECRET: 'test' } }));
vi.mock('@/features/payments/stripe-client', () => ({ getStripeClient: () => ({ webhooks: { constructEvent: () => state.event } }) }));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  const created = createRecordingDb(() => []);
  recording.current = created;
  return { db: created.db };
});

const { POST } = await import('@/app/api/webhooks/stripe/route');

async function deliver(type: string, paymentStatus: string) {
  state.event = {
    id: 'evt_1',
    type,
    data: { object: { id: 'cs_1', payment_status: paymentStatus, amount_total: 4900, currency: 'usd', metadata: { userId: 'user-1', courseId: 'course-1' } } },
  };
  const response = await POST(new Request('https://app.example.com', { method: 'POST', body: '{}', headers: { 'stripe-signature': 'x' } }));
  expect(response.status).toBe(200);
  return recording.current.queries.filter(({ sql }) => sql.startsWith('insert')).map(({ sql }) => /into "(\w+)"/.exec(sql)?.[1]);
}

beforeEach(() => {
  recording.current.queries.length = 0;
});

describe('Stripe webhook', () => {
  it('does not enroll anyone when checkout finished but the payment has not arrived', async () => {
    await expect(deliver('checkout.session.completed', 'unpaid')).resolves.toEqual([]);
  });

  it('enrolls the learner once a delayed payment arrives', async () => {
    await expect(deliver('checkout.session.async_payment_succeeded', 'paid')).resolves.toEqual(['payments', 'enrollments']);
  });

  it('does not enroll anyone when a delayed payment fails', async () => {
    await expect(deliver('checkout.session.async_payment_failed', 'unpaid')).resolves.toEqual([]);
  });

  it.each(['paid', 'no_payment_required'])('enrolls the learner right away when the checkout is %s', async (paymentStatus) => {
    await expect(deliver('checkout.session.completed', paymentStatus)).resolves.toEqual(['payments', 'enrollments']);
  });
});
