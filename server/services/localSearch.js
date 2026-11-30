const db = require('../db/database');
const { queryVariants, relevance } = require('./searchRanking');

const LOCAL_LIMIT = 30;
const CANDIDATES_PER_FIELD = 100;
const pendingSearches = new Map();

function rankCandidateRows(rows, variants) {
  const seen = new Set();
  return rows.filter(row => {
    const key = `${row.item.media_type}:${row.item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => relevance(b.item, variants) - relevance(a.item, variants))
    .slice(0, LOCAL_LIMIT);
}

async function loadCachedMetadata(query, type = 'multi', year = '') {
  const needle = String(query).trim();
  if (needle.length < 2) return [];
  const escaped = needle.replace(/[\\%_]/g, '\\$&');
  const contains = `%${escaped}%`;
  const shortQuery = [...needle].length < 4;
  // A GIN trigram match can recheck tens of thousands of rows for common
  // words before LIMIT is applied. Anchor the fuzzy pass to the longest word's
  // first trigram; this remains tolerant of suffix typos and uses the same
  // indexes as the existing substring search.
  const words = [...needle.toLocaleLowerCase('ru-RU').matchAll(/[\p{L}\p{N}\p{M}]+/gu)]
    .map(match => match[0]);
  // On a tie prefer the last word: leading articles such as "The" produce
  // very broad posting lists, while the following title word is selective.
  const longestWord = words.map((word, index) => ({ word, index }))
    .sort((a, b) => b.word.length - a.word.length || b.index - a.index)[0]?.word || '';
  // A mixed Latin/Cyrillic typo must not produce a cross-script trigram that
  // cannot exist in an otherwise matching title (e.g. Latin "a" in "Мaтрица").
  const runs = /[\p{Script=Latin}]/u.test(longestWord) && /[\p{Script=Cyrillic}]/u.test(longestWord)
    ? longestWord.match(/[\p{Script=Latin}\p{M}\p{N}]+|[\p{Script=Cyrillic}\p{M}\p{N}]+/gu) || []
    : [longestWord];
  const longest = runs.sort((a, b) => b.length - a.length)[0] || '';
  const anchorLength = [...needle].length === 4 ? 4 : 3;
  const anchor = longest.length >= anchorLength
    ? `%${longest.slice(0, anchorLength).replace(/[\\%_]/g, '\\$&')}%` : null;
  const typeFilter = `($2 = 'multi' OR media_type = $2)`;
  const yearFilter = `($3::text IS NULL OR release_year::text = $3
        OR left(COALESCE(data->>'release_date', data->>'first_air_date', ''), 4) = $3)`;
  const literalCandidates = `WITH candidate_ids AS MATERIALIZED (
    SELECT id FROM (
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(title) LIKE lower($4) ESCAPE '\\' ORDER BY lower(title) USING ~<~ LIMIT $6)
      UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(data->>'original_title') LIKE lower($4) ESCAPE '\\'
        ORDER BY lower(data->>'original_title') USING ~<~ LIMIT $6)
      UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(data->>'original_name') LIKE lower($4) ESCAPE '\\'
        ORDER BY lower(data->>'original_name') USING ~<~ LIMIT $6)
      ${shortQuery ? '' : `UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(title) LIKE lower($7) ESCAPE '\\' LIMIT $6)
      UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(data->>'original_title') LIKE lower($7) ESCAPE '\\' LIMIT $6)
      UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(data->>'original_name') LIKE lower($7) ESCAPE '\\' LIMIT $6)`}
    ) matches
  )`;
  const tasks = [];
  const mediaColumns = `COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
      'id', mm.tmdb_id, 'media_type', mm.media_type,
      'title', COALESCE(mm.data->>'title', mm.title, mm.data->>'name')) AS item`;
  const mediaFilters = `($2 = 'multi' OR mm.media_type = $2)
      AND ($3::text IS NULL OR mm.release_year::text = $3
        OR left(COALESCE(mm.data->>'release_date', mm.data->>'first_air_date', ''), 4) = $3)`;
  if (type !== 'person') tasks.push((async () => {
    // Fetch normalized exact titles through migration 038's expression
    // indexes before limiting the broader LIKE/trigram candidate pool.
    const exactQuery = `
      WITH candidate_ids AS MATERIALIZED (
        (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
          AND kinolike_search_title_key(title) = kinolike_search_title_key($1) LIMIT $4)
        UNION ALL
        (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
          AND kinolike_search_title_key(data->>'original_title') = kinolike_search_title_key($1) LIMIT $4)
        UNION ALL
        (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
          AND kinolike_search_title_key(data->>'original_name') = kinolike_search_title_key($1) LIMIT $4)
      )
      SELECT ${mediaColumns} FROM media_metadata mm
      JOIN (SELECT DISTINCT id FROM candidate_ids) candidates ON candidates.id = mm.id
      WHERE ${mediaFilters}`;
    // Prefix and literal substring matches are gathered with per-field limits
    // before the expensive similarity ranking. If fewer than five literal
    // candidates exist, the anchored trigram pass fills out sparse results.
    const [exact, literal] = await Promise.all([
      db.query(exactQuery, [needle, type, year || null, LOCAL_LIMIT]),
      db.query(`
    ${literalCandidates}
    SELECT ${mediaColumns}
    FROM media_metadata mm
    JOIN (SELECT DISTINCT id FROM candidate_ids) candidates ON candidates.id = mm.id
    WHERE ${mediaFilters}
    ORDER BY GREATEST(similarity(lower(COALESCE(mm.title, '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_title', '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_name', '')), lower($1))) DESC
    LIMIT $5`, [needle, type, year || null, `${escaped}%`, LOCAL_LIMIT,
      CANDIDATES_PER_FIELD, ...(!shortQuery ? [contains] : [])])]);
    const variants = queryVariants(needle);
    const combined = rankCandidateRows([...exact.rows, ...literal.rows], variants);
    if (literal.rows.length >= 5 || shortQuery
      || combined.filter(row => relevance(row.item, variants) >= 1000).length >= 5) {
      return { rows: combined };
    }
    const fuzzy = await db.query(`
    SELECT COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
      'id', mm.tmdb_id, 'media_type', mm.media_type,
      'title', COALESCE(mm.data->>'title', mm.title, mm.data->>'name')) AS item
    FROM media_metadata mm
    WHERE ${mediaFilters}
      AND ($4::text IS NULL OR lower(mm.title) LIKE $4 ESCAPE '\\'
        OR lower(mm.data->>'original_title') LIKE $4 ESCAPE '\\'
        OR lower(mm.data->>'original_name') LIKE $4 ESCAPE '\\')
      AND (lower(mm.title) % lower($1) OR lower(mm.data->>'original_title') % lower($1)
        OR lower(mm.data->>'original_name') % lower($1))
    ORDER BY GREATEST(similarity(lower(COALESCE(mm.title, '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_title', '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_name', '')), lower($1))) DESC
    LIMIT $5`, [needle, type, year || null, anchor, LOCAL_LIMIT]);
    return { rows: rankCandidateRows([...combined, ...fuzzy.rows], variants) };
  })());
  if (!year && ['multi', 'person'].includes(type)) tasks.push(db.query(`
    SELECT jsonb_build_object('id', p.tmdb_id, 'media_type', 'person', 'name', p.name,
      'profile_path', p.profile_path, 'popularity', COALESCE(p.tmdb_popularity, 0),
      'known_for_department', CASE WHEN 'director' = ANY(p.imdb_primary_professions) THEN 'Directing' ELSE 'Acting' END) AS item
    FROM people p
    WHERE lower(p.name) % lower($1) OR lower(p.name) LIKE lower($2) ESCAPE '\\'
    ORDER BY similarity(lower(p.name), lower($1)) DESC, p.tmdb_popularity DESC NULLS LAST
    LIMIT $3`, [needle, contains, LOCAL_LIMIT]));
  const results = await Promise.all(tasks);
  return results.flatMap(result => result.rows.map(row => row.item)).filter(item => Number(item?.id) > 0);
}

function searchCachedMetadata(query, type = 'multi', year = '') {
  // Cached metadata is public. Reuse only an unfinished identical lookup so
  // concurrent requests do not repeat the same SQL work or retain stale data.
  const key = JSON.stringify([String(query).trim(), type, String(year || '')]);
  let pending = pendingSearches.get(key);
  if (!pending) {
    pending = loadCachedMetadata(query, type, year);
    pendingSearches.set(key, pending);
    const clear = () => { if (pendingSearches.get(key) === pending) pendingSearches.delete(key); };
    pending.then(clear, clear);
  }
  return pending.then(items => items.map(item => ({ ...item })));
}

module.exports = { searchCachedMetadata, LOCAL_LIMIT };
