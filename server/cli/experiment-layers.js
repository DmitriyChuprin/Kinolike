// Устойчивый офлайн-эксперимент: несколько шумовых пулов × несколько holdout.
const db = require('../db/database');
const { build_user_profile, calculate_movie_score, movie_data } = require('../services/personalRecommendations');
const { islandScore } = require('../services/tasteIslands');
const { affinityScore } = require('../services/entityAffinity');
const config = require('../services/recommendationConfig');

function rng(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }
function shuffle(arr, rand) { const a = [...arr]; for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

const POOL_SEEDS = (process.env.POOL_SEEDS || '7,101,202,303,404,505').split(',').map(Number);
const HOLDOUT_SEEDS = (process.env.HOLDOUT_SEEDS || '42,1019').split(',').map(Number);
const WEIGHTS = (process.env.WEIGHTS || '0.05,0.1,0.12,0.2').split(',').map(Number);

async function loadRated(userId) {
  const { rows } = await db.query(`
    SELECT ul.tmdb_id, ul.media_type, ul.rating, mm.data AS details
    FROM user_lists ul JOIN media_metadata mm ON mm.tmdb_id = ul.tmdb_id AND mm.media_type = ul.media_type
    WHERE ul.user_id = $1 AND ul.status = 'watched' AND ul.rating IS NOT NULL`, [userId]);
  return rows;
}

async function loadPool(excludeKeys, seed, limit = 400) {
  const { rows } = await db.query(`
    SELECT tmdb_id, media_type, data AS details FROM media_metadata
    WHERE (data->>'vote_count')::int >= $1
    ORDER BY ((tmdb_id * $3) % 104729), tmdb_id LIMIT $2`, [config.MIN_VOTE_COUNT, limit * 2, seed]);
  return rows.filter(row => !excludeKeys.has(`${row.media_type}:${row.tmdb_id}`)).slice(0, limit);
}

async function run(userId, layer) {
  const rated = await loadRated(userId);
  const allKeys = new Set(rated.map(r => `${r.media_type}:${r.tmdb_id}`));
  const high = rated.filter(r => Number(r.rating) >= 8);
  const results = {};
  const add = (name, value) => { (results[name] = results[name] || []).push(value); };

  for (const poolSeed of POOL_SEEDS) {
    const pool = await loadPool(allKeys, poolSeed, 400);
    for (const holdoutSeed of HOLDOUT_SEEDS) {
      const rand = rng(holdoutSeed);
      const holdout = shuffle(high, rand).slice(0, Math.max(20, Math.round(high.length * 0.2)));
      const holdoutKeys = new Set(holdout.map(r => `${r.media_type}:${r.tmdb_id}`));
      const training = rated.filter(r => !holdoutKeys.has(`${r.media_type}:${r.tmdb_id}`));
      const profile = build_user_profile(training);
      const movies = [...holdout, ...pool].map(row => ({ row, movie: movie_data(row) }));
      const keys = movies.map(({ row }) => `${row.media_type}:${row.tmdb_id}`);
      const base = movies.map(({ movie }) => calculate_movie_score(movie, profile, { weights: config.PERSONAL_RECOMMENDATION_WEIGHTS }).score);
      const raw = movies.map(({ movie }) => {
        if (layer === 'entity') {
          const value = affinityScore(movie, profile.entityAffinity);
          return value == null ? null : Math.max(0, Math.min(1, 0.5 + value / 8)) * 100;
        }
        return islandScore(movie, profile.islands) * 100;
      });
      // Реальная формула движка: взвешенное среднее с нормировкой по сумме весов.
      const engineScores = weight => movies.map(({ movie }) => calculate_movie_score(movie, profile, {
        weights: { ...config.PERSONAL_RECOMMENDATION_WEIGHTS, entity_affinity: weight },
      }).score);

      const recall = scores => {
        const indexed = scores.map((score, index) => ({ score, key: keys[index] })).sort((a, b) => b.score - a.score);
        return indexed.slice(0, 20).filter(item => holdoutKeys.has(item.key)).length;
      };
      add('v1', recall(base));
      if (layer === 'engine') {
        for (const weight of WEIGHTS) add(`engine_${weight}`, recall(engineScores(weight)));
        continue;
      }
      for (const weight of WEIGHTS) {
        const blended = base.map((score, index) => (raw[index] == null ? score : Math.round(score * (1 - weight) + raw[index] * weight)));
        add(`${layer}_${weight}`, recall(blended));
      }
    }
  }

  const rows = Object.entries(results)
    .map(([name, list]) => ({ name, avg: list.reduce((a, b) => a + b, 0) / list.length, list }))
    .sort((a, b) => b.avg - a.avg);
  console.log(`\n=== слой: ${layer}, пулов: ${POOL_SEEDS.length}, холдаутов: ${HOLDOUT_SEEDS.length}`);
  for (const row of rows) console.log(row.name.padEnd(14), 'recall@20 avg:', row.avg.toFixed(2), '|', row.list.join(','));
}

const layer = process.argv[2] || 'entity';
run(Number(process.argv[3] || 1), layer)
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => db.end());
