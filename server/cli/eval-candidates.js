// Сравнение источников кандидатов на одном и том же holdout:
//   head     — верх пула по IMDb (200 тайтлов, с фильтром по любимым жанрам) — как в проде;
//   head_all — верх пула по IMDb без фильтра по жанрам;
//   full     — весь пул quality gate (~2.5k тайтлов).
// Метрика та же, что в eval-recommendations.js: recall@20 и медианная позиция.
const db = require('../db/database');
const { build_user_profile, calculate_movie_score, movie_data } = require('../services/personalRecommendations');
const config = require('../services/recommendationConfig');
const { loadRated } = require('./eval-recommendations');

function rng(seed) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function loadPoolRows() {
  const { rows } = await db.query(`
    SELECT tmdb_id, media_type, features, genre_ids, imdb_rating, popularity
    FROM recommendation_pool
    WHERE vote_count >= $1 AND features IS NOT NULL`, [config.MIN_VOTE_COUNT]);
  return rows.map(row => ({
    key: `${row.media_type}:${row.tmdb_id}`,
    tmdb_id: Number(row.tmdb_id),
    media_type: row.media_type,
    details: row.features,
    genreIds: row.genre_ids || [],
    imdb_rating: row.imdb_rating == null ? null : Number(row.imdb_rating),
    popularity: row.popularity == null ? null : Number(row.popularity),
  }));
}

function rankByImdb(rows) {
  return [...rows].sort((a, b) => (b.imdb_rating ?? 0) - (a.imdb_rating ?? 0)
    || (b.popularity ?? 0) - (a.popularity ?? 0)
    || a.tmdb_id - b.tmdb_id);
}

function scoreTop(candidates, profile, holdoutKeys, limit = 20) {
  const scored = candidates
    .map(row => ({ key: row.key, movie: movie_data({ tmdb_id: row.tmdb_id, media_type: row.media_type, details: row.details }) }))
    .map(({ key, movie }) => ({ key, score: calculate_movie_score(movie, profile, {}).score }))
    .sort((a, b) => b.score - a.score);
  const hits = scored.slice(0, limit).filter(item => holdoutKeys.has(item.key)).length;
  const ranks = scored.map((item, index) => (holdoutKeys.has(item.key) ? index + 1 : null)).filter(Boolean).sort((a, b) => a - b);
  return { hits, medianRank: ranks.length ? ranks[Math.floor(ranks.length / 2)] : null };
}

async function evaluateSeed(pool, rated, seed) {
  const rand = rng(seed);
  const high = rated.filter(row => Number(row.rating) >= 8);
  const holdout = shuffle(high, rand).slice(0, Math.max(20, Math.round(high.length * 0.2)));
  const ratedKeys = new Set(rated.map(row => `${row.media_type}:${row.tmdb_id}`));
  const holdoutKeys = new Set(holdout.map(row => `${row.media_type}:${row.tmdb_id}`));
  const training = rated.filter(row => !holdoutKeys.has(`${row.media_type}:${row.tmdb_id}`));
  const trainingKeys = new Set(training.map(row => `${row.media_type}:${row.tmdb_id}`));
  const profile = build_user_profile(training);

  // Из пула убираем только то, что осталось в профиле: holdout должен быть
  // доступен для ранжирования, иначе метрика всегда нулевая.
  const available = pool.filter(row => !trainingKeys.has(row.key));
  const ranked = rankByImdb(available);
  const topGenres = new Set([...profile.features.genres.entries()]
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => Number(id)));
  const headWithGenres = ranked.filter(row => row.genreIds.some(id => topGenres.has(Number(id)))).slice(0, 200);
  const headAll = ranked.slice(0, 200);

  return {
    seed,
    holdout: holdout.filter(row => pool.some(item => item.key === `${row.media_type}:${row.tmdb_id}`)).length,
    ratedInPool: rated.filter(row => pool.some(item => item.key === `${row.media_type}:${row.tmdb_id}`)).length,
    head: scoreTop(headWithGenres, profile, holdoutKeys),
    head_all: scoreTop(headAll, profile, holdoutKeys),
    full: scoreTop(available, profile, holdoutKeys),
  };
}

async function main(userId, seeds) {
  const [rated, pool] = await Promise.all([loadRated(userId), loadPoolRows()]);
  const results = [];
  for (const seed of seeds) {
    const started = Date.now();
    const result = await evaluateSeed(pool, rated, seed);
    results.push(result);
    console.log(`seed ${seed}: head=${result.head.hits} head_all=${result.head_all.hits} full=${result.full.hits} (${Date.now() - started} мс, пул ${pool.length})`);
  }
  const mean = (variant, field) => Math.round((results.reduce((sum, r) => sum + r[variant][field], 0) / results.length) * 100) / 100;
  console.log(JSON.stringify({
    engine: config.ENGINE,
    pool: pool.length,
    runs: results.length,
    head: { recallAt20: mean('head', 'hits'), medianRank: mean('head', 'medianRank') },
    head_all: { recallAt20: mean('head_all', 'hits'), medianRank: mean('head_all', 'medianRank') },
    full: { recallAt20: mean('full', 'hits'), medianRank: mean('full', 'medianRank') },
  }, null, 2));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const seedsArg = args.find(arg => arg.startsWith('--seeds='));
  const userId = Number(args.find(arg => !arg.startsWith('--')) || 1);
  const seeds = seedsArg ? seedsArg.split('=')[1].split(',').map(Number) : [42, 1019, 2027, 3037, 4049, 5051];
  main(userId, seeds).catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.end());
}

module.exports = { evaluateSeed, loadPoolRows };
