const db = require('../db/database');

const LOCAL_LIMIT = 30;

async function searchCachedMetadata(query, type = 'multi', year = '') {
  const needle = String(query).trim();
  if (needle.length < 2) return [];
  const contains = `%${needle.replace(/[\\%_]/g, '\\$&')}%`;
  const tasks = [];
  if (type !== 'person') tasks.push(db.query(`
    SELECT COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
      'id', mm.tmdb_id, 'media_type', mm.media_type,
      'title', COALESCE(mm.data->>'title', mm.title, mm.data->>'name')) AS item
    FROM media_metadata mm
    WHERE ($2 = 'multi' OR mm.media_type = $2)
      AND ($3::text IS NULL OR mm.release_year::text = $3
        OR left(COALESCE(mm.data->>'release_date', mm.data->>'first_air_date', ''), 4) = $3)
      AND (lower(mm.title) % lower($1) OR lower(mm.data->>'original_title') % lower($1)
        OR lower(mm.data->>'original_name') % lower($1) OR mm.title ILIKE $4 ESCAPE '\\'
        OR mm.data->>'original_title' ILIKE $4 ESCAPE '\\' OR mm.data->>'original_name' ILIKE $4 ESCAPE '\\')
    ORDER BY GREATEST(similarity(lower(COALESCE(mm.title, '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_title', '')), lower($1)),
      similarity(lower(COALESCE(mm.data->>'original_name', '')), lower($1))) DESC
    LIMIT $5`, [needle, type, year || null, contains, LOCAL_LIMIT]));
  if (!year && ['multi', 'person'].includes(type)) tasks.push(db.query(`
    SELECT jsonb_build_object('id', p.tmdb_id, 'media_type', 'person', 'name', p.name,
      'profile_path', p.profile_path, 'popularity', COALESCE(p.tmdb_popularity, 0),
      'known_for_department', CASE WHEN 'director' = ANY(p.imdb_primary_professions) THEN 'Directing' ELSE 'Acting' END) AS item
    FROM people p
    WHERE lower(p.name) % lower($1) OR p.name ILIKE $2 ESCAPE '\\'
    ORDER BY similarity(lower(p.name), lower($1)) DESC, p.tmdb_popularity DESC NULLS LAST
    LIMIT $3`, [needle, contains, LOCAL_LIMIT]));
  const results = await Promise.all(tasks);
  return results.flatMap(result => result.rows.map(row => row.item)).filter(item => Number(item?.id) > 0);
}

module.exports = { searchCachedMetadata, LOCAL_LIMIT };
