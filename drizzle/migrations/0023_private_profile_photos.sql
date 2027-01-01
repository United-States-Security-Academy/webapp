-- Makes profile photos private: they can then only be opened with the short-lived signed links the
-- server creates for the learner themselves and for admins. No files are changed or removed.
-- Run this only after the version of the site that uses signed links is live; older versions show
-- photos through the public address, which stops working here.
-- To undo: UPDATE storage.buckets SET public = true WHERE id = 'profile-photos';
UPDATE storage.buckets SET public = false WHERE id = 'profile-photos';
