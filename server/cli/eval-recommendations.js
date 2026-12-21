// Офлайн-оценка движка рекомендаций: holdout высоко оценённых фильмов.
// Профиль строится на остатке истории, затем holdout ранжируется вместе со
// случайной выборкой каталога. Метрики: recall@20 и медианная позиция.
const db = require('../db/database');
const { build_user_profile, calculate_movie_score, movie_data } = require('../services/personalRecommendations');
const config = require('../services/recommendationConfig');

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

async function loadRated(userId) {
  const { rows } = await db.query(`
    SELECT ul.tmdb_id, ul.media_type, ul.rating, mm.data AS details,
           ul.watched_at, ul.updated_at, ul.added_at
    FROM user_lists ul
    JOIN media_metadata mm ON mm.tmdb_id = ul.tmdb_id AND mm.media_type = ul.media_type
    WHERE ul.user_id = $1 AND ul.status = 'watched' AND ul.rating IS NOT NULL
    ORDER BY ul.updated_at DESC`, [userId]);
  return rows;
}

async function loadPool(excludeKeys, limit = 400, seed = 7) {
  // Детерминированный порядок: шумовой пул одинаков для обоих движков,
  // иначе сравнение получается непарным.
  const { rows } = await db.query(`
    SELECT tmdb_id, media_type, data AS details FROM media_metadata
    WHERE (data->>'vote_count')::int >= $1
    ORDER BY ((tmdb_id * $3) % 104729), tmdb_id LIMIT $2`, [config.MIN_VOTE_COUNT, limit * 2, seed]);
  return rows.filter(row => !excludeKeys.has(`${row.media_type}:${row.tmdb_id}`)).slice(0, limit);
}

async function evaluate(userId, { holdoutRatio = 0.2, poolSize = 400, seed = 42 } = {}) {
  const rated = await loadRated(userId);
  const rand = rng(seed);
  const high = rated.filter(row => Number(row.rating) >= 8);
  const holdout = shuffle(high, rand).slice(0, Math.max(20, Math.round(high.length * holdoutRatio)));
  const holdoutKeys = new Set(holdout.map(row => `${row.media_type}:${row.tmdb_id}`));
  const training = rated.filter(row => !holdoutKeys.has(`${row.media_type}:${row.tmdb_id}`));
  const profile = build_user_profile(training);
  const noise = await loadPool(new Set(rated.map(row => `${row.media_type}:${row.tmdb_id}`)), poolSize);
  const scored = [...holdout, ...noise]
    .map(row => ({ row, movie: movie_data(row) }))
    .map(({ row, movie }) => ({ key: `${row.media_type}:${row.tmdb_id}`, score: calculate_movie_score(movie, profile, {}).score }))
    .sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 20);
  const hits = top.filter(item => holdoutKeys.has(item.key)).length;
  const ranks = scored
    .map((item, index) => (holdoutKeys.has(item.key) ? index + 1 : null))
    .filter(Boolean)
    .sort((a, b) => a - b);
  return {
    engine: config.ENGINE,
    holdout: holdout.length,
    pool: scored.length,
    recallAt20: hits,
    precisionAt20: Math.round((hits / 20) * 1000) / 1000,
    medianRank: ranks.length ? ranks[Math.floor(ranks.length / 2)] : null,
  };
}

async function runMany(userId, runs = 3) {
  const results = [];
  for (let i = 0; i < runs; i += 1) {
    results.push(await evaluate(userId, { seed: 42 + i * 977 }));
  }
  const mean = key => Math.round((results.reduce((sum, r) => sum + r[key], 0) / results.length) * 100) / 100;
  return {
    engine: config.ENGINE,
    runs: results.length,
    recallAt20: mean('recallAt20'),
    precisionAt20: mean('precisionAt20'),
    medianRank: mean('medianRank'),
    detail: results,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const runsArg = args.find(arg => arg.startsWith('--runs='));
  const userId = Number(args.find(arg => !arg.startsWith('--')) || process.env.EVAL_USER_ID || 1);
  const runs = runsArg ? Number(runsArg.split('=')[1]) : 3;
  runMany(userId, runs)
    .then(result => { console.log(JSON.stringify(result, null, 2)); })
    .catch(error => { console.error(error); process.exitCode = 1; })
    .finally(() => db.end());
}

module.exports = { evaluate, runMany, loadRated, loadPool };
