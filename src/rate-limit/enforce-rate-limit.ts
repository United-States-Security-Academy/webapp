import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { rateLimitCounters } from '@/db/schema';
import { RateLimitError } from '@/api-response/api-error';
import type { RateLimitRule } from './rate-limit-rules';

function isMissingTable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '42P01';
}

// Counts one attempt by this user and throws a 429 RateLimitError once they are over the limit.
// The counters live in Postgres because the site runs on many short-lived servers that share no
// memory. It is a single statement, so simultaneous requests can't slip past the count.
export async function enforceRateLimit(rule: RateLimitRule, userId: string): Promise<void> {
  const windowHasEnded = sql`${rateLimitCounters.windowStartedAt} <= now() - make_interval(secs => ${rule.windowSeconds})`;

  let counter: { attempts: number; secondsLeft: number } | undefined;
  try {
    [counter] = await db
      .insert(rateLimitCounters)
      .values({ key: `${rule.name}:${userId}`, attempts: 1, windowStartedAt: sql`now()` })
      .onConflictDoUpdate({
        target: rateLimitCounters.key,
        set: {
          attempts: sql`case when ${windowHasEnded} then 1 else ${rateLimitCounters.attempts} + 1 end`,
          windowStartedAt: sql`case when ${windowHasEnded} then now() else ${rateLimitCounters.windowStartedAt} end`,
        },
      })
      .returning({
        attempts: rateLimitCounters.attempts,
        secondsLeft: sql<number>`ceil(${rule.windowSeconds} - extract(epoch from now() - ${rateLimitCounters.windowStartedAt}))::int`,
      });
  } catch (error) {
    // Migration 0021 hasn't been run yet: keep the feature working without a limit until it is.
    if (isMissingTable(error)) {
      console.error('Rate limits are off: run migration 0021 to create rate_limit_counters.');
      return;
    }
    throw error;
  }

  if (counter && counter.attempts > rule.limit) {
    const secondsLeft = Math.max(1, counter.secondsLeft);
    const minutesLeft = Math.ceil(secondsLeft / 60);
    throw new RateLimitError(`${rule.message} Try again in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}.`, secondsLeft);
  }
}
