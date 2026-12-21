// Пул кандидатов из локального каталога: quality gate пропускает ~2.5k
// тайтлов. Числовые поля и жанры вынесены в таблицу recommendation_pool
// (обновляется refreshPool), чтобы выборка занимала миллисекунды.
const db = require('../db/database');
const config = require('./recommendationConfig');

const POOL_MIN_VOTE_COUNT = 30;

// Компактная проекция полей, которых достаточно для `movie_data` и скоринга.
const FEATURES_PROJECTION = `
  jsonb_build_object(
    'id', mm.tmdb_id,
    'imdb_id', mm.imdb_id,
    'imdb_rating', mm.imdb_rating,
    'imdb_votes', mm.imdb_votes,
    'title', mm.data->'title',
    'name', mm.data->'name',
    'overview', mm.data->'overview',
    'genres', mm.data->'genres',
    'keywords', mm.data->'keywords',
    'credits', jsonb_build_object(
      'crew', COALESCE((SELECT jsonb_agg(c) FROM jsonb_array_elements(COALESCE(mm.data->'credits'->'crew', '[]'::jsonb)) c WHERE c->>'job' = 'Director'), '[]'::jsonb),
      'cast', COALESCE((SELECT jsonb_agg(t.c) FROM jsonb_array_elements(COALESCE(mm.data->'credits'->'cast', '[]'::jsonb)) WITH ORDINALITY AS t(c, ord) WHERE ord <= 10), '[]'::jsonb)
    ),
    'production_countries', mm.data->'production_countries',
    'production_companies', mm.data->'production_companies',
    'belongs_to_collection', mm.data->'belongs_to_collection',
    'original_language', mm.data->'original_language',
    'release_date', mm.data->'release_date',
    'first_air_date', mm.data->'first_air_date',
    'vote_average', mm.data->'vote_average',
    'vote_count', mm.data->'vote_count',
    'popularity', mm.data->'popularity',
    'runtime', mm.data->'runtime',
    'poster_path', mm.data->'poster_path',
    'backdrop_path', mm.data->'backdrop_path'
  )`;

async function refreshPool() {
  const started = Date.now();
  const { rowCount } = await db.query(`
    INSERT INTO recommendation_pool (media_metadata_id, tmdb_id, media_type, vote_count, popularity, imdb_rating, genre_ids, features, refreshed_at)
    SELECT mm.id, mm.tmdb_id, mm.media_type,
           (mm.data->>'vote_count')::int,
           (mm.data->>'popularity')::numeric,
           mm.imdb_rating,
           COALESCE((SELECT array_agg((g->>'id')::int)
                     FROM jsonb_array_elements(mm.data->'genres') g
                     WHERE (g->>'id') ~ '^[0-9]+$'), '{}'),
           ${FEATURES_PROJECTION},
           NOW()
    FROM media_metadata mm
    WHERE mm.data->>'vote_count' ~ '^[0-9]+$'
      AND (mm.data->>'vote_count')::int >= $1
    ON CONFLICT (media_metadata_id) DO UPDATE SET
      tmdb_id = EXCLUDED.tmdb_id, media_type = EXCLUDED.media_type,
      vote_count = EXCLUDED.vote_count, popularity = EXCLUDED.popularity,
      imdb_rating = EXCLUDED.imdb_rating, genre_ids = EXCLUDED.genre_ids,
      features = EXCLUDED.features, refreshed_at = NOW()`,
  [POOL_MIN_VOTE_COUNT]);
  console.log(`[RecommendationPool] обновлено строк: ${rowCount} за ${Date.now() - started} мс`);
  return rowCount;
}

async function poolSize() {
  const { rows } = await db.query('SELECT count(*)::int AS size FROM recommendation_pool');
  return rows[0]?.size || 0;
}

// Если таблица пула пуста (свежая установка или только что применённая миграция),
// наполняем её в фоне, не блокируя старт сервера.
async function ensurePool() {
  if (await poolSize() > 0) return;
  void refreshPool().catch(error => console.error('[RecommendationPool]', error.message));
}

async function loadCandidates({ excludedKeys = new Set(), genreIds = [], minVoteCount = config.MIN_VOTE_COUNT, limit = 300 } = {}) {
  const genres = (genreIds || []).map(Number).filter(Number.isInteger);
  // Двухфазная выборка: сначала лёгкие id из пула (сортировка по 18-КБ JSONB
  // уходила в disk-merge на 140 МБ и занимала секунды), потом метаданные по id.
  const { rows: keys } = await db.query(`
    SELECT p.media_metadata_id, p.tmdb_id, p.media_type
    FROM recommendation_pool p
    WHERE p.vote_count >= $1
      AND ($2::int[] IS NULL OR p.genre_ids && $2::int[])
    ORDER BY COALESCE(p.imdb_rating, 0) DESC, p.popularity DESC NULLS LAST, p.tmdb_id
    LIMIT $3`, [minVoteCount, genres.length ? genres : null, limit + excludedKeys.size]);

  const chosen = keys.filter(row => !excludedKeys.has(`${row.media_type}:${row.tmdb_id}`)).slice(0, limit);
  if (!chosen.length) return [];
  const { rows: meta } = await db.query(`
    SELECT mm.id, mm.tmdb_id, mm.media_type,
           jsonb_strip_nulls(COALESCE(mm.data, '{}'::jsonb) || jsonb_build_object(
             'imdb_id', mm.imdb_id,
             'imdb_rating', mm.imdb_rating,
             'imdb_votes', mm.imdb_votes
           )) AS details
    FROM media_metadata mm
    WHERE mm.id = ANY($1::int[])`, [chosen.map(row => row.media_metadata_id)]);

  const byId = new Map(meta.map(row => [row.id, row]));
  return chosen
    .map(row => byId.get(row.media_metadata_id))
    .filter(Boolean)
    .map(row => ({ id: Number(row.tmdb_id), media_type: row.media_type, details: row.details }));
}

// Весь пул quality gate (а не только «голова» по IMDb, как в loadCandidates).
// Нужен, когда отсечение кандидатов по рейтингу IMDb выкидывает хорошие тайтлы.
async function loadFullPool({ excludedKeys = new Set(), minVoteCount = config.MIN_VOTE_COUNT } = {}) {
  const { rows } = await db.query(`
    SELECT tmdb_id, media_type, features
    FROM recommendation_pool
    WHERE vote_count >= $1 AND features IS NOT NULL`, [minVoteCount]);
  return rows
    .filter(row => !excludedKeys.has(`${row.media_type}:${row.tmdb_id}`))
    .map(row => ({ id: Number(row.tmdb_id), media_type: row.media_type, details: row.features }));
}

module.exports = { loadCandidates, loadFullPool, refreshPool, ensurePool, poolSize, POOL_MIN_VOTE_COUNT };
