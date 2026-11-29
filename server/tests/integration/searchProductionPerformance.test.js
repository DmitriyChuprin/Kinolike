// Opt-in read-only benchmark against a restored production-sized database.
// Never point this at the working database: the exact connection guard below
// and the expected 250k+ catalog both have to match.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const db = require('../../db/database');
const { searchCachedMetadata } = require('../../services/localSearch');
const { createCatalogService } = require('../../services/catalog');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55434', PGDATABASE: 'kinolike_search',
  PGUSER: 'kinolike_search', PGPASSWORD: 'kl14_search_only',
};
if (process.env.KINOLIKE_SEARCH_PERF !== '1'
  || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing performance test outside the isolated restored PostgreSQL.');
}

function percentile(samples, fraction) {
  const sorted = [...samples].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1]);
}

async function measure(label, cases, limitMs) {
  const cold = [];
  const warm = [];
  for (let round = 0; round < 10; round += 1) {
    for (const item of cases) {
      const start = performance.now();
      const results = await item.run();
      const elapsed = performance.now() - start;
      assert(results.some(result => Number(result.id) === item.id), `${item.name} was not found`);
      (round === 0 ? cold : warm).push(elapsed);
    }
  }
  const p95 = percentile(warm, 0.95);
  console.log(`${label}: cold_max=${Math.round(Math.max(...cold))}ms warm_p50=${percentile(warm, 0.5)}ms warm_p95=${p95}ms`);
  assert(p95 <= limitMs, `${label} p95 exceeded ${limitMs}ms`);
}

async function checkPlan(query, expectedIndex) {
  const original = db.query;
  let plan;
  db.query = async (sql, params) => {
    if (sql.includes('FROM media_metadata mm')) {
      const result = await original(`EXPLAIN (FORMAT JSON) ${sql}`, params);
      plan = result.rows[0]['QUERY PLAN'][0].Plan;
    }
    return original(sql, params);
  };
  try { await searchCachedMetadata(query, 'movie'); }
  finally { db.query = original; }
  const nodes = [];
  const visit = node => { nodes.push(node); (node.Plans || []).forEach(visit); };
  visit(plan);
  assert(nodes.some(node => node['Index Name']?.startsWith(expectedIndex)), `${query}: expected index not used`);
  assert(!nodes.some(node => node['Node Type'].includes('Seq Scan') && node['Relation Name'] === 'media_metadata'),
    `${query}: full catalog scan`);
}

async function run() {
  try {
    const { rows } = await db.query('SELECT count(*)::int AS count FROM media_metadata');
    assert(rows[0].count >= 250_000, 'restored catalog is too small');
    const migration = await db.query("SELECT 1 FROM schema_migrations WHERE filename='037_short_search_prefixes.sql'");
    assert.equal(migration.rows.length, 1, 'short-query migration is missing');
    await checkPlan('Interstellar', 'idx_media_metadata_title_trgm');
    await checkPlan('Ин', 'idx_media_metadata_title_prefix');

    const local = (name, id, type = 'movie') => ({
      name, id, run: () => searchCachedMetadata(name, type),
    });
    await measure('ordinary', [local('Interstellar', 157336), local('Интерстеллар', 157336),
      local('Матрица', 603), local('1917', 530915)], 500);
    await measure('short prefix', [local('Ин', 1518145), local('Ма', 1414398)], 2_000);
    await measure('numeric and year', [local('2012', 1560550), {
      name: 'Матрица 1999', id: 603,
      run: () => searchCachedMetadata('Матрица', 'movie', '1999'),
    }], 2_000);

    const offline = createCatalogService(async () => { throw new Error('TMDB unavailable'); },
      { searchLocal: searchCachedMetadata });
    await measure('typo and transliteration', [
      { name: 'Интерстелар', id: 157336, run: async () => (await offline.search({ query: 'Интерстелар' })).results },
      { name: 'igra prestolov', id: 1399, run: async () => (await offline.search({ query: 'igra prestolov' })).results },
    ], 1_000);

    const slow = createCatalogService(async () => {
      await new Promise(resolve => setTimeout(resolve, 1500));
      throw new Error('TMDB timeout');
    }, { searchLocal: searchCachedMetadata });
    const slowStart = performance.now();
    const slowResult = await slow.search({ query: 'Interstellar', type: 'movie' });
    const slowElapsed = Math.round(performance.now() - slowStart);
    assert.equal(slowResult.results[0]?.id, 157336, 'local exact result survives slow TMDB');
    assert(slowElapsed < 2_000, 'local HTTP response must not await external timeout');
    const noResultStart = performance.now();
    assert.deepEqual(await searchCachedMetadata('zzzxxyy_no_catalog_result', 'movie'), []);
    const noResultElapsed = Math.round(performance.now() - noResultStart);
    assert(noResultElapsed < 2_000, 'no-result local search exceeded 2s');
    console.log(`slow_tmdb_local=${slowElapsed}ms no_results=${noResultElapsed}ms`);

    const starts = Array.from({ length: 8 }, () => performance.now());
    await Promise.all(starts.map(() => searchCachedMetadata('Interstellar', 'movie')));
    const concurrent = Math.round(performance.now() - Math.min(...starts));
    console.log(`parallel_8=${concurrent}ms`);
    assert(concurrent <= 2_000, 'parallel search requests exceeded 2s');
  } finally {
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
