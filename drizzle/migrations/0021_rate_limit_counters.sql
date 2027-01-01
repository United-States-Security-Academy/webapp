CREATE TABLE IF NOT EXISTS "rate_limit_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"attempts" integer NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
-- Same as every other table: no policies, so the browser's anon/authenticated keys can't read or
-- change the counters. The app connects as the table owner and is not affected.
ALTER TABLE "rate_limit_counters" ENABLE ROW LEVEL SECURITY;
