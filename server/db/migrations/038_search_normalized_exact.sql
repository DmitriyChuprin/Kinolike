-- A bounded LIKE/trigram candidate pool can exclude accent-folded exact
-- titles before JavaScript ranks them. An expression index makes the exact
-- normalized lookup deterministic without scanning the whole catalog.
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE OR REPLACE FUNCTION kinolike_search_title_key(value text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  -- NFKC keeps Hangul and Japanese voiced letters intact. unaccent handles
  -- Latin/Cyrillic marks; й needs the same breve folding as JS NFKD.
  SELECT btrim(regexp_replace(
    translate(unaccent('public.unaccent'::regdictionary,
      lower(normalize(coalesce(value, ''), NFKC))), 'й', 'и'),
    '[^[:alnum:]]+', ' ', 'g'));
$$;

CREATE INDEX IF NOT EXISTS idx_media_metadata_title_normalized_exact
  ON media_metadata (kinolike_search_title_key(title));
CREATE INDEX IF NOT EXISTS idx_media_metadata_original_title_normalized_exact
  ON media_metadata (kinolike_search_title_key(data->>'original_title'));
CREATE INDEX IF NOT EXISTS idx_media_metadata_original_name_normalized_exact
  ON media_metadata (kinolike_search_title_key(data->>'original_name'));
