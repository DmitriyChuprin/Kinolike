// Пул кандидатов из локального каталога: quality gate пропускает ~2.5k
// тайтлов. Числовые поля и жанры вынесены в таблицу recommendation_pool
// (обновляется refreshPool), чтобы выборка занимала миллисекунды.
const db = require('../db/database');
const config = require('./recommendationConfig');

const POOL_MIN_VOTE_COUNT = 30;

async function refreshPool() {
  const started = Date.now();
  const { rowCount } = await db.query(`
    INSERT INTO recommendation_pool (media_metadata_id, tmdb_id, media_type, vote_count, popularity, imdb_rating, genre_ids, refreshed_at)
    SELECT mm.id, mm.tmdb_id, mm.media_type,
           (mm.data->>'vote_count')::int,
           (mm.data->>'popularity')::numeric,
           mm.imdb_rating,
           COALESCE((SELECT array_agg((g->>'id')::int)
                     FROM jsonb_array_elements(mm.data->'genres') g
                     WHERE (g->>'id') ~ '^[0-9]+$'), '{}'),
           NOW()
    FROM media_metadata mm
    WHERE mm.data->>'vote_count' ~ '^[0-9]+$'
      AND (mm.data->>'vote_count')::int >= $1
    ON CONFLICT (media_metadata_id) DO UPDATE SET
      tmdb_id = EXCLUDED.tmdb_id, media_type = EXCLUDED.media_type,
      vote_count = EXCLUDED.vote_count, popularity = EXCLUDED.popularity,
      imdb_rating = EXCLUDED.imdb_rating, genre_ids = EXCLUDED.genre_ids, refreshed_at = NOW()`,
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

module.exports = { loadCandidates, refreshPool, ensurePool, poolSize, POOL_MIN_VOTE_COUNT };
