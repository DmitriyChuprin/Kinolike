const db = require('../db/database');

const LOCAL_LIMIT = 30;
const SHORT_PREFIX_CANDIDATES = 100;

async function searchCachedMetadata(query, type = 'multi', year = '') {
  const needle = String(query).trim();
  if (needle.length < 2) return [];
  const escaped = needle.replace(/[\\%_]/g, '\\$&');
  const contains = `%${escaped}%`;
  const shortQuery = needle.length < 3;
  const typeFilter = `($2 = 'multi' OR media_type = $2)`;
  const yearFilter = `($3::text IS NULL OR release_year::text = $3
        OR left(COALESCE(data->>'release_date', data->>'first_air_date', ''), 4) = $3)`;
  const shortCandidates = `WITH candidate_ids AS MATERIALIZED (
    SELECT id FROM (
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(title) LIKE lower($4) ESCAPE '\\' ORDER BY lower(title) LIMIT $6)
      UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(data->>'original_title') LIKE lower($4) ESCAPE '\\'
        ORDER BY lower(data->>'original_title') LIMIT $6)
      UNION ALL
      (SELECT id FROM media_metadata WHERE ${typeFilter} AND ${yearFilter}
        AND lower(data->>'original_name') LIKE lower($4) ESCAPE '\\'
        ORDER BY lower(data->>'original_name') LIMIT $6)
    ) matches
  )`;
  const tasks = [];
  if (type !== 'person') tasks.push(db.query(`
    ${shortQuery ? shortCandidates : ''}
    SELECT COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
      'id', mm.tmdb_id, 'media_type', mm.media_type,
      'title', COALESCE(mm.data->>'title', mm.title, mm.data->>'name')) AS item
    FROM media_metadata mm
    ${shortQuery ? 'JOIN (SELECT DISTINCT id FROM candidate_ids) candidates ON candidates.id = mm.id' : ''}
    WHERE ($2 = 'multi' OR mm.media_type = $2)
      AND ($3::text IS NULL OR mm.release_year::text = $3
        OR left(COALESCE(mm.data->>'release_date', mm.data->>'first_air_date', ''), 4) = $3)
      ${shortQuery ? '' : `AND (lower(mm.title) % lower($1) OR lower(mm.data->>'original_title') % lower($1)
        OR lower(mm.data->>'original_name') % lower($1) OR lower(mm.title) LIKE lower($4) ESCAPE '\\'
        OR lower(mm.data->>'original_title') LIKE lower($4) ESCAPE '\\'
        OR lower(mm.data->>'original_name') LIKE lower($4) ESCAPE '\\')`}
    ORDER BY GREATEST(similarity(lower(COALESCE(mm.title, '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_title', '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_name', '')), lower($1))) DESC
    LIMIT $5`, [needle, type, year || null, shortQuery ? `${escaped}%` : contains,
      LOCAL_LIMIT, ...(shortQuery ? [SHORT_PREFIX_CANDIDATES] : [])]));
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

module.exports = { searchCachedMetadata, LOCAL_LIMIT };
