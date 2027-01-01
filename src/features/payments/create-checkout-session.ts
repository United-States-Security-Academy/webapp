'use server';

import { count, eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { discountCodeRedemptions, discountCodes, enrollments } from '@/db/schema';
import { env } from '@/env';
import { ApiError } from '@/api-response/api-error';
import type { ActionResult } from '@/api-response/action-result';
import { requireAuthenticatedUserFromSession } from '@/features/auth/require-authenticated-user';
import { enforceRateLimit } from '@/rate-limit/enforce-rate-limit';
import { RATE_LIMIT_RULES } from '@/rate-limit/rate-limit-rules';
import { getCourseBySlug } from '@/features/courses/course-queries';
import { isUserEnrolledInCourse } from '@/features/enrollments/enrollment-queries';
import { resolveDiscountForCourse } from '@/features/discounts/resolve-discount';
import { getStripeClient } from './stripe-client';

// Stripe's minimum is 30 minutes; one more allows for clock differences.
const DISCOUNTED_CHECKOUT_LIFETIME_SECONDS = 31 * 60;

// Uses up a 100%-off code and enrolls the learner, or does neither (returns false). The lock on
// the code's row makes simultaneous requests wait their turn, so each one sees the uses before it
// and a limited code can't be used more often than allowed.
async function enrollWithFreeCode(discountCodeId: string, userId: string, courseId: string): Promise<boolean> {
  return db.transaction(async (transaction) => {
    const [discountCode] = await transaction
      .select({ isActive: discountCodes.isActive, expiresAt: discountCodes.expiresAt, maxRedemptions: discountCodes.maxRedemptions })
      .from(discountCodes)
      .where(eq(discountCodes.id, discountCodeId))
      .for('update');
    if (!discountCode?.isActive) return false;
    if (discountCode.expiresAt && discountCode.expiresAt.getTime() < Date.now()) return false;
    if (discountCode.maxRedemptions !== null) {
      const [usage] = await transaction
        .select({ total: count() })
        .from(discountCodeRedemptions)
        .where(eq(discountCodeRedemptions.discountCodeId, discountCodeId));
      if ((usage?.total ?? 0) >= discountCode.maxRedemptions) return false;
    }

    const [redemption] = await transaction
      .insert(discountCodeRedemptions)
      .values({ discountCodeId, userId, courseId })
      .onConflictDoNothing()
      .returning({ id: discountCodeRedemptions.id });
    if (!redemption) return false;

    await transaction.insert(enrollments).values({ userId, courseId }).onConflictDoNothing();
    return true;
  });
}

// checkoutUrl is null when a 100%-off code enrolled the learner directly, with nothing to pay.
export async function createCourseCheckoutSession(
  courseSlug: string,
  discountCodeInput?: string,
): Promise<ActionResult<{ checkoutUrl: string | null }>> {
  try {
    const authenticatedUser = await requireAuthenticatedUserFromSession();

    const courseRecord = await getCourseBySlug(courseSlug);
    if (!courseRecord) return { success: false, error: 'Course not found.' };
    if (courseRecord.status !== 'published') return { success: false, error: 'This course is not published yet.' };
    if (courseRecord.priceAmountMinor <= 0) {
      return { success: false, error: 'This course is free — use the enroll button instead.' };
    }

    const alreadyEnrolled = await isUserEnrolledInCourse(authenticatedUser.userId, courseRecord.id);
    if (alreadyEnrolled) return { success: false, error: 'You are already enrolled in this course.' };

    let amountMinor = courseRecord.priceAmountMinor;
    let discountCodeId: string | null = null;
    if (discountCodeInput?.trim()) {
      await enforceRateLimit(RATE_LIMIT_RULES.discountCode, authenticatedUser.userId);
      const resolved = await resolveDiscountForCourse(discountCodeInput, authenticatedUser, courseRecord);
      if (!resolved.success) return resolved;
      amountMinor = resolved.discountedAmountMinor;
      discountCodeId = resolved.discountCode.id;
    }

    if (amountMinor === 0 && discountCodeId) {
      const isEnrolled = await enrollWithFreeCode(discountCodeId, authenticatedUser.userId, courseRecord.id);
      if (!isEnrolled) return { success: false, error: 'This discount code can no longer be used.' };
      return { success: true, data: { checkoutUrl: null } };
    }

    const stripe = getStripeClient();
    const checkoutSession = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: courseRecord.currency.toLowerCase(),
            unit_amount: amountMinor,
            product_data: { name: courseRecord.title },
          },
          quantity: 1,
        },
      ],
      customer_email: authenticatedUser.email,
      client_reference_id: authenticatedUser.userId,
      metadata: {
        userId: authenticatedUser.userId,
        courseId: courseRecord.id,
        ...(discountCodeId && { discountCodeId }),
      },
      // A paid code is only marked as used once the payment arrives, so don't leave discounted
      // payment pages open for Stripe's default 24 hours.
      ...(discountCodeId && { expires_at: Math.floor(Date.now() / 1000) + DISCOUNTED_CHECKOUT_LIFETIME_SECONDS }),
      success_url: `${env.NEXT_PUBLIC_APP_URL}/checkout/success?course=${courseRecord.slug}`,
      cancel_url: `${env.NEXT_PUBLIC_APP_URL}/checkout/cancel?course=${courseRecord.slug}`,
    });

    if (!checkoutSession.url) return { success: false, error: 'Failed to create checkout session.' };
    return { success: true, data: { checkoutUrl: checkoutSession.url } };
  } catch (error) {
    if (error instanceof ApiError) return { success: false, error: error.message };
    throw error;
  }
}
