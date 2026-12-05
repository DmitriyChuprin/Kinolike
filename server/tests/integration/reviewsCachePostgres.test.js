const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { runInDisposableDatabase, databaseName } = require('./disposableDatabase');

if (process.env.KINOLIKE_DISPOSABLE_TEST !== 'reviews_cache') {
  runInDisposableDatabase(__filename, 'reviews_cache').then(code => { process.exitCode = code; })
    .catch(error => { console.error(error); process.exitCode = 1; });
} else {
  const expected = { PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: databaseName('reviews_cache'), PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only' };
  assert.equal(process.env.KINOLIKE_PG_INTEGRATION, '1');
  for (const [key, value] of Object.entries(expected)) assert.equal(process.env[key], value, `Refusing non-isolated database: ${key}`);

  const db = require('../../db/database');
  const fetchId = require.resolve('node-fetch');
  const originalFetch = require.cache[fetchId];
  let fetchCount = 0;
  require.cache[fetchId] = { id: fetchId, filename: fetchId, loaded: true, exports: async () => {
    fetchCount += 1;
    return { ok: true, json: async () => ({ page: 1, total_pages: 1, total_results: 1, results: [{ id: `live-${fetchCount}`, content: 'Fixture review' }] }) };
  } };
  delete require.cache[require.resolve('../../services/tmdb')];
  const tmdb = require('../../services/tmdb');

  (async () => {
    try {
      await db.initSchema();
      const current = (await db.query('SELECT current_database() AS name')).rows[0].name;
      assert.equal(current, expected.PGDATABASE);
      const id = 998877;
      const endpoint = `/movie/${id}/reviews`;
      const hash = crypto.createHash('md5').update(JSON.stringify({ language: 'ru-RU', page: 1 })).digest('hex');
      await db.query(`INSERT INTO tmdb_cache (endpoint, params_hash, response, expires_at)
        VALUES ($1, $2, $3::jsonb, '9999-12-31 23:59:59')`,
      [endpoint, hash, JSON.stringify({ page: 1, total_pages: 1, total_results: 1, results: [{ id: 'legacy' }] })]);
      const parallel = await Promise.all(Array.from({ length: 8 }, () => tmdb.getReviews('movie', id)));
      assert.equal(fetchCount, 1, 'one TMDB request for eight simultaneous consumers');
      assert.ok(parallel.every(value => value.results[0].id === 'live-1'));
      const fresh = await db.query('SELECT expires_at FROM tmdb_cache WHERE endpoint=$1 AND params_hash=$2', [endpoint, hash]);
      const hours = (new Date(fresh.rows[0].expires_at).getTime() - Date.now()) / 3600_000;
      assert.ok(hours > 23.9 && hours <= 24, `expected a 24h TTL, got ${hours}`);
      await tmdb.getReviews('movie', id);
      assert.equal(fetchCount, 1, 'fresh PostgreSQL cache must be reused');
      await db.query('UPDATE tmdb_cache SET expires_at = NOW() - INTERVAL \'1 second\' WHERE endpoint=$1 AND params_hash=$2', [endpoint, hash]);
      const refreshed = await tmdb.getReviews('movie', id);
      assert.equal(refreshed.results[0].id, 'live-2');
      assert.equal(fetchCount, 2);
      console.log('Review cache PostgreSQL: legacy replacement, TTL, expiry and coalescing PASS');
    } finally {
      if (originalFetch) require.cache[fetchId] = originalFetch; else delete require.cache[fetchId];
      await db.pool.end();
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
