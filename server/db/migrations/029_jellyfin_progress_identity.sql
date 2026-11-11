-- Store the episode identity of a Jellyfin session so its progress can be
-- resumed through the online providers as well.
ALTER TABLE jellyfin_playback_sessions
  ADD COLUMN IF NOT EXISTS season INTEGER,
  ADD COLUMN IF NOT EXISTS episode INTEGER;
