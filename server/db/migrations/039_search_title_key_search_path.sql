-- Migration 038 is already deployed. Qualify the extension function so an
-- expression index can be restored while pg_restore sets search_path to ''.
-- The expression is unchanged; existing index keys remain valid.
CREATE OR REPLACE FUNCTION public.kinolike_search_title_key(value text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(
    translate(public.unaccent('public.unaccent'::regdictionary,
      lower(normalize(coalesce(value, ''), NFKC))), 'й', 'и'),
    '[^[:alnum:]]+', ' ', 'g'));
$$;
