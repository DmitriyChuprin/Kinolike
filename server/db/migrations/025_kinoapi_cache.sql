-- Shared, bounded cache for Kino API.  Keeping it separate from TMDB makes
-- expiry and failure behaviour independent of the primary catalog source.
CREATE TABLE IF NOT EXISTS kinoapi_cache (
  cache_key TEXT PRIMARY KEY,
  response JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_kinoapi_cache_expires ON kinoapi_cache (expires_at);
