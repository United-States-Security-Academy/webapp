-- Limits what can be uploaded to the buckets that were first made in the dashboard (the structured
-- course buckets already have limits, see 0015). Browsers upload straight to Storage, so these
-- limits are what stops a user storing, say, a web page or a huge file as their "profile photo".
-- Files already stored are not changed or removed, and a bucket that doesn't exist is skipped.
UPDATE storage.buckets
SET file_size_limit = 10485760, -- 10 MB
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
WHERE id IN ('profile-photos', 'course-thumbnails');--> statement-breakpoint
UPDATE storage.buckets
SET file_size_limit = 104857600, -- 100 MB
    allowed_mime_types = ARRAY['application/pdf']
WHERE id = 'lesson-pdfs';
