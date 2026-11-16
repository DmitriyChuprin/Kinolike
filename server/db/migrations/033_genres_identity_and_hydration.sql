-- TMDB genre ID is the canonical identity.  Localized names are display data
-- and can legitimately coincide for distinct TMDB IDs.
ALTER TABLE genres DROP CONSTRAINT IF EXISTS genres_name_key;
CREATE INDEX IF NOT EXISTS idx_genres_name ON genres (name);
