ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_preferred_streaming_source_check;

ALTER TABLE users
  ADD CONSTRAINT users_preferred_streaming_source_check
  CHECK (preferred_streaming_source IN ('phantom', 'videohub', 'rezka'));
