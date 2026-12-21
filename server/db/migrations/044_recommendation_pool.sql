-- Пул кандидатов считается один раз (офлайн-фабрика), а не на каждый запрос:
-- извлечение genre_ids из JSONB по 2.5k строк занимает ~17 секунд.
CREATE TABLE IF NOT EXISTS recommendation_pool (
  media_metadata_id integer PRIMARY KEY REFERENCES media_metadata(id) ON DELETE CASCADE,
  tmdb_id integer NOT NULL,
  media_type text NOT NULL,
  vote_count integer NOT NULL,
  popularity numeric,
  imdb_rating real,
  genre_ids integer[] NOT NULL DEFAULT '{}',
  refreshed_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recommendation_pool_key ON recommendation_pool (media_type, tmdb_id);
CREATE INDEX IF NOT EXISTS idx_recommendation_pool_genres ON recommendation_pool USING gin (genre_ids);
CREATE INDEX IF NOT EXISTS idx_recommendation_pool_rank ON recommendation_pool (vote_count DESC, popularity DESC);
