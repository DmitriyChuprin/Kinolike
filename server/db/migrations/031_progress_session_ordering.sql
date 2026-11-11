-- Canonical progress remains in phantom_watch_positions.  These nullable
-- ownership fields make legacy rows readable until their first new session.
ALTER TABLE phantom_watch_positions
  ADD COLUMN IF NOT EXISTS active_session_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS active_session_kind TEXT NULL,
  ADD COLUMN IF NOT EXISTS active_event_sequence BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS active_event_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS ownership_revision BIGINT NOT NULL DEFAULT 0;

ALTER TABLE jellyfin_playback_sessions
  ADD COLUMN IF NOT EXISTS last_event_sequence BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_event_id TEXT NULL;

ALTER TABLE jellyfin_watch_positions
  ADD COLUMN IF NOT EXISTS canonical_revision BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS playback_progress_claims (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tmdb_id INTEGER NOT NULL,
  media_type TEXT NOT NULL CHECK(media_type IN ('movie', 'tv')),
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  ownership_revision BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, tmdb_id, media_type, season, episode, session_id, request_id)
);

CREATE TABLE IF NOT EXISTS playback_device_intents (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  last_intent_sequence BIGINT NOT NULL DEFAULT 0,
  last_intent_id TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, device_id)
);

ALTER TABLE jellyfin_playback_sessions
  ADD COLUMN IF NOT EXISTS playback_intent_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS playback_intent_sequence BIGINT NULL,
  ADD COLUMN IF NOT EXISTS progress_grant_request_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS progress_grant_active BOOLEAN NOT NULL DEFAULT FALSE;
