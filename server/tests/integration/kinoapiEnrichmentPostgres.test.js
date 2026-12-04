const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runInDisposableDatabase, databaseName } = require('./disposableDatabase');

if (process.env.KINOLIKE_DISPOSABLE_TEST !== 'kinoapi_enrichment') {
  runInDisposableDatabase(__filename, 'kinoapi_enrichment').then(code => { process.exitCode = code; })
    .catch(error => { console.error(error); process.exitCode = 1; });
} else {

const expected = { PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: databaseName('kinoapi_enrichment'), PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only' };
if (process.env.KINOLIKE_PG_INTEGRATION !== '1') throw new Error('Isolated PostgreSQL opt-in required');
for (const [key, value] of Object.entries(expected)) {
  if (process.env[key] !== value) throw new Error(`Refusing to write: ${key} must identify isolated PostgreSQL`);
}

const db = require('../../db/database');
const rateLimit = require('../../services/kinoapiRateLimit');
const { runPass, JOB_KEY } = require('../../services/kinoapiBackfill');
const enrichment = require('../../services/kinoapiEnrichment');
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/kinoapi-live', `${name}.json`))).body;
const movies = [135, 419, 550, 293166, 446858, 774817, 966341, 1090869, 1284186, 1624675].map(id => id + 9_000_000);
const series = [1399, 24428, 61507, 328311, 328317, 329369, 330772, 330773, 330774, 331942].map(id => id + 9_000_000);
const fixtureIds = [...movies, ...series];
// runPass scans the whole catalog in production. Scope only this test's
// candidate query so rows left by another integration test cannot enter its job.
const fixtureDatabase = {
  query(sql, params) {
    assert.match(sql, /SELECT id, tmdb_id, media_type, data FROM media_metadata/);
    return db.query(`SELECT id, tmdb_id, media_type, data FROM media_metadata
      WHERE id > $1 AND media_type IN ('movie', 'tv') AND tmdb_id = ANY($3::int[])
      ORDER BY id LIMIT $2`, [...params, fixtureIds]);
  },
};

async function main() {
  await db.initSchema();
  const database = (await db.query('SELECT current_database() AS name')).rows[0].name;
  assert.equal(database, databaseName('kinoapi_enrichment'));
  await db.query('DELETE FROM kinoapi_cache WHERE cache_key = $1', [JOB_KEY]);
  await db.query('DELETE FROM media_metadata WHERE tmdb_id = ANY($1::int[]) AND media_type = $2', [movies, 'movie']);
  await db.query('DELETE FROM media_metadata WHERE tmdb_id = ANY($1::int[]) AND media_type = $2', [series, 'tv']);
  const records = [...movies.map(id => [id, 'movie']), ...series.map(id => [id, 'tv'])];
  for (const [id, type] of records) {
    const data = { id, [type === 'tv' ? 'name' : 'title']: `TMDB ${type} ${id}`,
      overview: id % 2 ? 'Existing TMDB overview' : '',
      credits: { cast: [{ id: 900002, name: 'TMDB actor', character: 'Existing', order: 0 }],
        crew: [{ id: 700001, name: 'TMDB director', job: 'Director' }] } };
    await db.query(`INSERT INTO media_metadata (tmdb_id, media_type, data, locale, title, overview)
      VALUES ($1,$2,$3::jsonb,'ru-RU',$4,$5)`, [id, type, JSON.stringify(data), data.title || data.name, data.overview]);
  }

  const calls = [];
  let stop = false;
  let creditCalls = 0;
  const client = {
    enabled: () => true,
    titleByTmdb: async (id, type) => {
      calls.push(Date.now());
      const response = structuredClone(fixture(type === 'movie' ? 'movie-title' : 'tv-title'));
      response.data.id.tmdb = id;
      response.data.type = type;
      response.data.title.ru = 'Kino supplemental title';
      return response;
    },
    creditsByTmdb: async (id, type) => {
      calls.push(Date.now());
      creditCalls += 1;
      if (creditCalls === 4) stop = true;
      return fixture(id === 9_000_419 ? 'movie-director-credits' : type === 'movie' ? 'movie-credits' : 'tv-credits');
    },
  };

  const first = await runPass({ maxItems: 20, batchSize: 5, rescan: true, client, database: fixtureDatabase, shouldStop: () => stop });
  assert.equal(first.status, 'paused');
  assert.equal(first.processed, 4);
  stop = false;
  const second = await runPass({ maxItems: 20, batchSize: 5, client, database: fixtureDatabase });
  assert.equal(second.processed, 20);
  const completed = await runPass({ maxItems: 1, client, database: fixtureDatabase });
  assert.equal(completed.status, 'complete');
  assert.equal(creditCalls, 20);
  assert.ok(calls.every((time, index) => index === 0 || time - calls[index - 1] >= 400), 'background requests were spaced');

  const { rows } = await db.query(`SELECT tmdb_id, media_type, data FROM media_metadata
    WHERE (media_type = 'movie' AND tmdb_id = ANY($1::int[])) OR (media_type = 'tv' AND tmdb_id = ANY($2::int[]))`, [movies, series]);
  assert.equal(rows.length, 20);
  for (const row of rows) {
    assert.match(row.data.title || row.data.name, /^TMDB /);
    assert.equal(row.data.credits.cast.length, 1, 'TMDB source data must remain intact');
    assert.equal(row.data.credits.crew.length, 1);
    assert.equal(row.data._kinoapi.tmdbId, row.tmdb_id);
    const merged = enrichment.mergeTitle(row.data, row.data._kinoapi, row.media_type, row.tmdb_id);
    assert.equal(merged.credits.cast[0].name, 'TMDB actor');
    assert.equal(merged.credits.cast.filter(actor => actor.id === 900002).length, 1);
    assert.equal(new Set(merged.credits.cast.map(actor => actor.id)).size, merged.credits.cast.length);
    assert.equal(merged.credits.crew[0].name, 'TMDB director');
    assert.equal(merged.credits.crew.length, row.tmdb_id === 9_000_419 ? 2 : 1);
    if (row.tmdb_id % 2) assert.equal(merged.overview, 'Existing TMDB overview');
    else assert.equal(merged.overview, '[redacted]');
  }

  const repeat = await runPass({ maxItems: 20, batchSize: 10, rescan: true, client, database: fixtureDatabase, sleepFn: async () => {} });
  assert.equal(repeat.processed, 20);
  assert.equal(repeat.updated, 0, 'repeated enrichment must not rewrite identical snapshots');
  await db.query('DELETE FROM kinoapi_cache WHERE cache_key = $1', [rateLimit.SLOT_KEY]);
  const originalQuery = db.query;
  const reservations = [];
  try {
    // Capture the deadline returned by the same atomic reservation statement.
    // wait_ms is relative to each SQL completion and shrinks under DB/OS load;
    // comparing those values does not measure the reserved slot spacing.
    db.query = (sql, params) => {
      if (params?.[0] !== rateLimit.SLOT_KEY || !sql.includes('AS wait_ms')) return originalQuery(sql, params);
      return originalQuery(sql.replace('AS wait_ms',
        'AS wait_ms, (EXTRACT(EPOCH FROM expires_at) * 1000000)::bigint AS reserved_at_us'), params)
        .then(result => {
          if (result.rows[0]) reservations.push(BigInt(result.rows[0].reserved_at_us));
          return result;
        });
    };
    const waits = await Promise.all(Array.from({ length: 6 }, () => rateLimit.reserveSlot()));
    assert.ok(waits.every(wait => wait !== null), 'all concurrent requests reserve a slot');
  } finally {
    db.query = originalQuery;
  }
  assert.equal(reservations.length, 6);
  reservations.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const gaps = reservations.slice(1).map((value, index) => value - reservations[index]);
  assert.ok(gaps.every(gap => gap >= BigInt(rateLimit.INTERVAL_MS) * 1000n),
    `shared limiter must reserve at least ${rateLimit.INTERVAL_MS}ms between starts: ${gaps}`);
  console.log(JSON.stringify({ isolatedDatabase: database, seededMovies: movies.length, seededSeries: series.length,
    processed: second.processed, stoppedAfter: first.processed, repeatedUpdates: repeat.updated,
    creditCalls, minReservationGapMs: Number(gaps.reduce((a, b) => a < b ? a : b)) / 1000 }));
}

async function run() {
  try {
    await main();
  } finally {
    try {
      await db.query('DELETE FROM kinoapi_cache WHERE cache_key = ANY($1::text[])',
        [[JOB_KEY, rateLimit.SLOT_KEY, rateLimit.COOLDOWN_KEY]]);
      await db.query('DELETE FROM media_metadata WHERE tmdb_id = ANY($1::int[])', [fixtureIds]);
      const remaining = await db.query('SELECT count(*)::int AS count FROM kinoapi_cache WHERE cache_key = ANY($1::text[])',
        [[JOB_KEY, rateLimit.SLOT_KEY, rateLimit.COOLDOWN_KEY]]);
      assert.equal(remaining.rows[0].count, 0, 'limiter and job records must be removed');
    } finally {
      await db.pool.end();
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
}
