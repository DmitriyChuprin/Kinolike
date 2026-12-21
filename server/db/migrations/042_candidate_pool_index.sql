-- Пул кандидатов для рекомендаций: quality gate по vote_count должен читаться
-- индексом, иначе выборка по 269k строкам JSONB занимает секунды.
CREATE INDEX IF NOT EXISTS idx_media_metadata_vote_count
  ON media_metadata ((CASE WHEN data->>'vote_count' ~ '^[0-9]+$' THEN (data->>'vote_count')::int ELSE 0 END))
  WHERE data IS NOT NULL;
