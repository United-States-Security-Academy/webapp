export interface RateLimitRule {
  // Starts the counter's key, so each rule is counted separately.
  name: string;
  limit: number;
  windowSeconds: number;
  message: string;
}

const HOUR_IN_SECONDS = 60 * 60;

// Every limit in one place. All are per signed-in user, never per IP address, because many
// learners can share one (an office, a training center).
//
// Signing in, signing up and password resets are not here: the browser sends those straight to
// Supabase, so a limit in this app could simply be skipped. They are limited in the Supabase
// dashboard (Authentication > Rate Limits, and Attack Protection for CAPTCHA).
export const RATE_LIMIT_RULES = {
  upload: {
    name: 'upload',
    limit: 20,
    windowSeconds: HOUR_IN_SECONDS,
    message: 'You have reached the limit of 20 uploads per hour.',
  },
  discountCode: {
    name: 'discount-code',
    limit: 20,
    windowSeconds: HOUR_IN_SECONDS,
    message: 'You have tried too many discount codes.',
  },
} as const satisfies Record<string, RateLimitRule>;
