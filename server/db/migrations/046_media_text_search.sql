-- Поиск кандидатов по тексту для запросов без жанра («сериал про врачей»):
-- TMDB Discover умеет только жанры и годы, а свои ключевые слова у него
-- английские id. Поэтому ищем по русскому названию и описанию каталога.
-- Триграммные GIN-индексы делают ILIKE '%слово%' по 269k строк дешёвым.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_media_metadata_overview_trgm ON media_metadata USING gin (overview gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_media_metadata_title_trgm ON media_metadata USING gin (title gin_trgm_ops);
