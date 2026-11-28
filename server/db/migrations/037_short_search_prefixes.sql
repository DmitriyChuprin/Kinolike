-- pg_trgm cannot narrow two-character queries. Keep short suggestions on
-- expression indexes and rank only a bounded set of prefix candidates.
CREATE INDEX IF NOT EXISTS idx_media_metadata_title_prefix
  ON media_metadata (lower(title) text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_media_metadata_original_title_prefix
  ON media_metadata (lower((data->>'original_title')) text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_media_metadata_original_name_prefix
  ON media_metadata (lower((data->>'original_name')) text_pattern_ops);
