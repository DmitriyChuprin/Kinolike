-- The existing metadata and people caches are the local typo-tolerant index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_media_metadata_title_trgm
  ON media_metadata USING gin (lower(title) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_media_metadata_original_title_trgm
  ON media_metadata USING gin (lower((data->>'original_title')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_media_metadata_original_name_trgm
  ON media_metadata USING gin (lower((data->>'original_name')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_people_name_trgm
  ON people USING gin (lower(name) gin_trgm_ops);
