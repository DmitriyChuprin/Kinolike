// Пул кандидатов из локального каталога: quality gate пропускает ~2.5k
// тайтлов, поэтому их можно выбрать и отскорить без обращений к TMDB.
const db = require('../db/database');
const config = require('./recommendationConfig');

const VOTE_COUNT_EXPR = `(CASE WHEN mm.data->>'vote_count' ~ '^[0-9]+$' THEN (mm.data->>'vote_count')::int ELSE 0 END)`;

async function loadCandidates({ excludedKeys = new Set(), genreIds = [], minVoteCount = config.MIN_VOTE_COUNT, limit = 300 } = {}) {
  const genres = (genreIds || []).map(Number).filter(Number.isInteger);
  const { rows } = await db.query(`
    SELECT mm.tmdb_id, mm.media_type,
           jsonb_strip_nulls(COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
             'imdb_id', mm.imdb_id,
             'imdb_rating', mm.imdb_rating,
             'imdb_votes', mm.imdb_votes
           )) AS details
    FROM media_metadata mm
    WHERE ${VOTE_COUNT_EXPR} >= $1
      AND ($2::int[] IS NULL OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(mm.data->'genres') g
        WHERE (g->>'id') ~ '^[0-9]+$' AND (g->>'id')::int = ANY($2::int[])
      ))
    ORDER BY COALESCE(mm.imdb_rating, 0) DESC, (mm.data->>'popularity')::numeric DESC NULLS LAST, mm.tmdb_id
    LIMIT $3`, [minVoteCount, genres.length ? genres : null, limit + excludedKeys.size]);

  return rows
    .filter(row => !excludedKeys.has(`${row.media_type}:${row.tmdb_id}`))
    .slice(0, limit)
    .map(row => ({ id: Number(row.tmdb_id), media_type: row.media_type, details: row.details }));
}

module.exports = { loadCandidates, VOTE_COUNT_EXPR };
