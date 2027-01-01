import { pgTable, text, integer, timestamp } from 'drizzle-orm/pg-core';

// How often someone did a limited action in the current time window (see src/rate-limit/). One row
// per action and user, reused for every window, so the table stays small without any clean-up.
export const rateLimitCounters = pgTable('rate_limit_counters', {
  // e.g. "upload:<user id>"
  key: text('key').primaryKey(),
  attempts: integer('attempts').notNull(),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull(),
});
