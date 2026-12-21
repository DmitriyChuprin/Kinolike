// Замер пунктов 3–4: ротация выдачи (усталость от повторов + слоты
// исследования) и её цена в recall@20.
//   rotation — 3 последовательные генерации на реальном профиле: сколько
//              тайтлов повторяется между выдачами и сколько уникальных всего;
//   recall   — holdout-прогон с включёнными и выключенными слотами исследования.
const db = require('../db/database');
const ListItemModel = require('../models/listItem');
const config = require('../services/recommendationConfig');
const { build_user_profile, generate_recommendations, movie_data } = require('../services/personalRecommendations');
const { buildExposureIndex } = require('../services/recommendationExposure');
const localCandidates = require('../services/localCandidates');
const { loadRated } = require('./eval-recommendations');

function topGenresOf(profile) {
  return [...profile.features.genres.entries()]
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => Number(id))
    .filter(Number.isInteger);
}

async function candidatesFor(profile, excluded) {
  const rows = await localCandidates.loadCandidates({
    excludedKeys: excluded, genreIds: topGenresOf(profile), minVoteCount: config.MIN_VOTE_COUNT, limit: 200,
  });
  return rows.map(row => ({ ...row.details, media_type: row.media_type }));
}

const keysOf = list => new Set(list.map(item => `${item.media_type}:${item.tmdb_id}`));
const overlap = (a, b) => [...a].filter(key => b.has(key)).length;

async function rotation(userId, generations = 3) {
  const all = await ListItemModel.findAllWithMetadata(userId, { status: 'watched' });
  const watched = all.filter(item => item.status === 'watched' && ['movie', 'tv'].includes(item.media_type));
  const excluded = new Set(watched.map(item => `${item.media_type}:${item.tmdb_id}`));
  const profile = build_user_profile(watched.filter(item => item.source !== 'batch'));
  const candidates = await candidatesFor(profile, excluded);
  const start = Date.parse('2026-12-21T12:00:00Z');

  const simulate = (label, { exposure, exploration }) => {
    const sets = [];
    let rows = [];
    for (let step = 0; step < generations; step += 1) {
      const now = start + step * 86400000;
      const { recommendations } = generate_recommendations({
        watched, candidates, context: {
          now,
          exposure: exposure ? buildExposureIndex(rows) : undefined,
          exploration: exploration ? undefined : false,
          explorationSeed: Math.floor(now / (config.EXPLORATION.SEED_BUCKET_HOURS * 3600000)),
        },
      });
      const keys = keysOf(recommendations);
      sets.push(keys);
      if (exposure) rows = rows.concat(recommendations.map(item => ({ tmdb_id: item.tmdb_id, media_type: item.media_type, shown_at: new Date(now), opened_at: null })));
    }
    const union = new Set(sets.flatMap(set => [...set]));
    const pairs = sets.slice(1).map((set, index) => overlap(sets[index], set));
    console.log(`${label}: уникальных за ${generations} генерации — ${union.size}, пересечение соседних — ${pairs.join('/')}`);
    return { unique: union.size, overlaps: pairs };
  };

  const baseline = simulate('без усталости и исследования', { exposure: false, exploration: false });
  const explorationOnly = simulate('только слоты исследования  ', { exposure: false, exploration: true });
  const full = simulate('усталость + слоты        ', { exposure: true, exploration: true });
  return { baseline, explorationOnly, full };
}

async function recallWithExploration(userId, seeds = [42, 1019, 2027]) {
  const rated = await loadRated(userId);
  const rows = await localCandidates.loadFullPool({ excludedKeys: new Set(), minVoteCount: config.MIN_VOTE_COUNT });
  const pool = rows.map(row => ({ ...row.details, media_type: row.media_type, tmdb_id: row.id }));
  const results = [];
  for (const seed of seeds) {
    let s = seed;
    const rand = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const high = rated.filter(row => Number(row.rating) >= 8);
    const shuffled = [...high];
    for (let i = shuffled.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    const holdout = shuffled.slice(0, Math.max(20, Math.round(high.length * 0.2)));
    const holdoutKeys = new Set(holdout.map(row => `${row.media_type}:${row.tmdb_id}`));
    const training = rated.filter(row => !holdoutKeys.has(`${row.media_type}:${row.tmdb_id}`));
    const watched = training.map(row => ({ tmdb_id: row.tmdb_id, media_type: row.media_type, rating: row.rating, details: row.details }));
    const candidates = pool;
    const measure = exploration => {
      const { recommendations } = generate_recommendations({
        watched, candidates, context: { exploration: exploration ? undefined : false, explorationSeed: seed },
      });
      return recommendations.filter(item => holdoutKeys.has(`${item.media_type}:${item.tmdb_id}`)).length;
    };
    results.push({ seed, withSlots: measure(true), withoutSlots: measure(false) });
  }
  const mean = field => Math.round((results.reduce((sum, r) => sum + r[field], 0) / results.length) * 100) / 100;
  console.log('recall@20 со слотами:', mean('withSlots'), '| без слотов:', mean('withoutSlots'));
  return { withSlots: mean('withSlots'), withoutSlots: mean('withoutSlots') };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const userId = Number(args.find(arg => !arg.startsWith('--')) || 1);
  const part = args.find(arg => arg.startsWith('--part='))?.split('=')[1] || 'all';
  (async () => {
    if (part === 'all' || part === 'rotation') await rotation(userId);
    if (part === 'all' || part === 'recall') await recallWithExploration(userId);
  })().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.end());
}

module.exports = { rotation, recallWithExploration };
