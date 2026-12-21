-- Части франшизы ищутся по belongs_to_collection.id внутри JSONB.
CREATE INDEX IF NOT EXISTS idx_media_metadata_collection
  ON media_metadata ((data->'belongs_to_collection'->>'id'))
  WHERE data ? 'belongs_to_collection';
