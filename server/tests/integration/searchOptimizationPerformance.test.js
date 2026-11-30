// Opt-in, read-only benchmark of the restored production-sized catalog.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const db = require('../../db/database');
const { searchCachedMetadata } = require('../../services/localSearch');
const controls = require('../fixtures/searchRankingQueries.json');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55434', PGDATABASE: 'kinolike_search',
  PGUSER: 'kinolike_search', PGPASSWORD: 'kl14_search_only',
};
if (process.env.KINOLIKE_SEARCH_OPTIMIZATION_PERF !== '1'
  || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing benchmark outside isolated restored PostgreSQL.');
}

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1]);
}

async function corpus() {
  const picked = await db.query(`
    SELECT title FROM media_metadata
    WHERE id % 43 = 7 AND length(title) BETWEEN 6 AND 65
      AND title ~ '[[:alpha:]]'
    ORDER BY id LIMIT 140`);
  const long = await db.query(`
    SELECT title FROM media_metadata
    WHERE id % 53 = 11 AND length(title) BETWEEN 30 AND 100
    ORDER BY id LIMIT 35`);
  const fixed = controls.map(row => ({ query: row.query, type: row.mediaType ||
    (['actor', 'director', 'person'].includes(row.category) ? 'person' : 'multi'),
  group: ['typo', 'transliteration'].includes(row.category) ? 'fuzzy' : 'ordinary' }));
  const generated = [
    ...picked.rows.map(row => ({ query: row.title, type: 'multi', group: 'ordinary' })),
    ...long.rows.map(row => ({ query: row.title, type: 'multi', group: 'ordinary' })),
    ...['Love', 'The', 'Movie', 'House', 'Cora', 'Mambo', 'The Kid Crow',
      'Action', 'King', 'Story', 'Life', 'World', 'Game', 'Night', 'Day',
      'Война', 'Любовь', 'Дом', 'Жизнь', 'Кино'].map(query => ({ query, type: 'multi', group: 'ordinary' })),
    ...Array.from({ length: 30 }, (_, i) => ({ query: `zzzxxyy_nonexistent_${i}`, type: 'multi', group: 'ordinary' })),
    ...['Interstelar', 'Интерстелар', 'Matrx', 'Матрицаа', 'igra prestolov',
      'interstellr', 'interstelar', 'Blad Runer', 'Oppnheimer', 'Бегущий по лезвиу'].map(query =>
      ({ query, type: 'multi', group: 'fuzzy' })),
    ...['Кино東京', '東京Movie', 'فيلمMovie', 'भारतFilm', '영화Movie',
      '2012', '1917', '1984', 'Бегущий по лезвию 2049'].map(query => ({ query, type: 'multi', group: 'ordinary' })),
  ];
  const unique = [...new Map([...fixed, ...generated].map(row => [`${row.type}:${row.query}`, row])).values()];
  assert(unique.length >= 300, `only ${unique.length} distinct queries`);
  return unique;
}

async function run() {
  try {
    const count = await db.query('SELECT count(*)::int AS count FROM media_metadata');
    assert(count.rows[0].count >= 250_000, 'catalog is not production-sized');
    const queries = await corpus();
    const rounds = [];
    for (let round = 0; round < 2; round += 1) {
      const results = [];
      for (const [index, row] of queries.entries()) {
        const started = performance.now();
        const items = await searchCachedMetadata(row.query, row.type);
        assert.equal(new Set(items.map(item => `${item.media_type}:${item.id}`)).size, items.length,
          `${row.query}: duplicate local candidate`);
        const measured = { ...row, ms: Math.round(performance.now() - started), count: items.length };
        results.push(measured);
        if (measured.ms > 1000) console.log(`SLOW ${round ? 'warm' : 'cold'} ${JSON.stringify(measured)}`);
        if (index % 50 === 49) console.log(`PROGRESS ${round ? 'warm' : 'cold'} ${index + 1}/${queries.length}`);
      }
      rounds.push(results);
    }
    const summary = rounds.map((rows, index) => {
      const time = rows.map(row => row.ms);
      const ordinary = rows.filter(row => row.group === 'ordinary').map(row => row.ms);
      const fuzzy = rows.filter(row => row.group === 'fuzzy').map(row => row.ms);
      return { round: index ? 'warm' : 'cold', count: rows.length,
        p50: percentile(time, .5), p95: percentile(time, .95), p99: percentile(time, .99),
        max: Math.max(...time), ordinaryP95: percentile(ordinary, .95), fuzzyP95: percentile(fuzzy, .95),
        slowest: [...rows].sort((a, b) => b.ms - a.ms).slice(0, 10) };
    });
    console.log(JSON.stringify(summary, null, 2));
    if (process.env.KINOLIKE_SEARCH_OPTIMIZATION_OUTPUT) {
      require('node:fs').writeFileSync(process.env.KINOLIKE_SEARCH_OPTIMIZATION_OUTPUT,
        JSON.stringify({ summary, rounds }, null, 2) + '\n');
    }
    for (const entry of summary) {
      assert(entry.p95 <= 500, `${entry.round} overall p95 ${entry.p95}ms`);
      assert(entry.p99 <= 800, `${entry.round} overall p99 ${entry.p99}ms`);
      assert(entry.max <= 1000, `${entry.round} maximum ${entry.max}ms`);
      assert(entry.ordinaryP95 <= 500, `${entry.round} ordinary p95 ${entry.ordinaryP95}ms`);
      assert(entry.fuzzyP95 <= 1000, `${entry.round} fuzzy p95 ${entry.fuzzyP95}ms`);
    }
    const simultaneous = await Promise.all(Array.from({ length: 8 }, async () => {
      const started = performance.now();
      await searchCachedMetadata('The Kid Crow', 'multi');
      return Math.round(performance.now() - started);
    }));
    console.log(`parallel_8_p95=${percentile(simultaneous, .95)}ms`);
    assert(Math.max(...simultaneous) <= 1000, 'eight identical parallel searches exceeded 1 second');
    const mixedQueries = ['The Kid Crow', 'Mambo', 'Cora', 'The End', 'Love',
      '2012', 'Интерстелар', 'Мaтрица'];
    const mixed = await Promise.all(mixedQueries.map(async query => {
      const started = performance.now();
      await searchCachedMetadata(query, 'multi');
      return Math.round(performance.now() - started);
    }));
    console.log(`parallel_8_mixed_max=${Math.max(...mixed)}ms`);
    assert(Math.max(...mixed) <= 1000, 'eight mixed parallel searches exceeded 1 second');
  } finally { await db.pool.end(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
