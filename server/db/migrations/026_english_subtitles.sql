ALTER TABLE users
  ADD COLUMN IF NOT EXISTS english_subtitles_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- Search metadata and the short-lived, normalized text are deliberately
-- separate: API identifiers can be retained for ranking without retaining a
-- provider URL or a long-lived copy of a subtitle file.
CREATE TABLE IF NOT EXISTS subtitle_search_cache (
  cache_key TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('opensubtitles', 'provider', 'none')),
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_subtitle_search_cache_expires ON subtitle_search_cache (expires_at);

CREATE TABLE IF NOT EXISTS subtitle_content_cache (
  cache_key TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_subtitle_content_cache_expires ON subtitle_content_cache (expires_at);
