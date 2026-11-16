const assert = require('assert');
const db = require('../../db/database');
const tmdb = require('../../services/tmdb');
const { saveMediaMetadata, getMovieDetails, getTvDetails } = tmdb;

const expected = { PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration', PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only' };
for (const [key, value] of Object.entries(expected)) if (String(process.env[key] || '') !== value) throw new Error(`Refusing non-isolated database: ${key}`);
if (process.env.KINOLIKE_PG_INTEGRATION !== '1') throw new Error('Set KINOLIKE_PG_INTEGRATION=1');

function fixture(id, genres) { return { id, title: `Fixture ${id}`, release_date: '2025-01-01', overview: 'fixture', genres, credits: { crew: [], cast: [] } }; }
function within(promise, label, ms = 1500) { return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out: ${label}`)), ms))]); }

(async () => {
  try {
    await db.initSchema();
    await db.query('TRUNCATE media_metadata, genres CASCADE');
    await Promise.all([
      saveMediaMetadata(10001, 'movie', fixture(10001, [{ id: 12, name: 'Shared' }, { id: 35, name: 'Comedy' }])),
      saveMediaMetadata(10002, 'movie', fixture(10002, [{ id: 35, name: 'Comedy' }, { id: 12, name: 'Shared' }])),
      saveMediaMetadata(10003, 'movie', fixture(10003, [{ id: 201, name: 'Same name' }])),
      saveMediaMetadata(10004, 'movie', fixture(10004, [{ id: 202, name: 'Same name' }])),
    ]);
    const genres = await db.query('SELECT id, name FROM genres ORDER BY id');
    assert(genres.rows.some((row) => row.id === 201) && genres.rows.some((row) => row.id === 202), 'same display name must retain both IDs');
    const links = await db.query('SELECT count(*)::int AS count FROM media_genres');
    assert.strictEqual(links.rows[0].count, 6);
    await Promise.all(Array.from({ length: 8 }, () => saveMediaMetadata(10005, 'movie', fixture(10005, [{ id: 12, name: 'Shared' }]))));
    const one = await db.query("SELECT count(*)::int AS count FROM media_metadata WHERE tmdb_id=10005 AND media_type='movie'");
    assert.strictEqual(one.rows[0].count, 1);
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(() => saveMediaMetadata(10006, 'movie', fixture(10006, []), { signal: aborted.signal }), { name: 'AbortError' });
    const absent = await db.query('SELECT 1 FROM media_metadata WHERE tmdb_id=10006'); assert.strictEqual(absent.rowCount, 0);
    let calls = 0; let release; let markStarted; let markAbortStarted; let markLateStarted; let releaseLate; let upstreamAborted = false; const endpointCalls = new Map();
    const started = new Promise((resolve) => { markStarted = resolve; });
    const abortStarted = new Promise((resolve) => { markAbortStarted = resolve; });
    const lateStarted = new Promise((resolve) => { markLateStarted = resolve; });
    tmdb.__test.setTransport(async (endpoint, _params, opts = {}) => {
      calls += 1;
      endpointCalls.set(endpoint, (endpointCalls.get(endpoint) || 0) + 1);
      if (endpoint.includes('/99999')) throw new Error('fixture upstream failure');
      if (endpoint.includes('/10009') && endpointCalls.get(endpoint) === 1) {
        await new Promise((_, reject) => {
          opts.signal.addEventListener('abort', () => { upstreamAborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
          markAbortStarted();
        });
      }
      if (endpoint.includes('/10010') && endpointCalls.get(endpoint) === 1) {
        opts.signal.addEventListener('abort', () => {}, { once: true }); // deliberately ignored
        markLateStarted();
        await new Promise((resolve) => { releaseLate = resolve; });
      }
      if (endpoint.includes('/10007')) {
        let resolveGate;
        const gate = new Promise((resolve) => { resolveGate = resolve; });
        release = resolveGate;
        markStarted();
        await gate;
      }
      return fixture(Number(endpoint.split('/').pop()), [{ id: 12, name: 'Shared' }]);
    });
    const firstAbort = new AbortController();
    const first = getMovieDetails(10007, { signal: firstAbort.signal });
    const second = getMovieDetails(10007);
    await started;
    firstAbort.abort(); release();
    await assert.rejects(first, { name: 'AbortError' });
    await second;
    assert.strictEqual(calls, 1, 'same movie must use one transport/hydration');
    assert.strictEqual(tmdb.__test.metadataHydrations.size, 0, 'registry must clear after success');
    await Promise.all([getMovieDetails(10008).catch(() => {}), getTvDetails(10008).catch(() => {})]);
    assert(calls >= 3, 'different ID/type must not coalesce');
    await assert.rejects(() => getMovieDetails(99999));
    await assert.rejects(() => getMovieDetails(99999));
    assert.strictEqual(tmdb.__test.metadataHydrations.size, 0, 'registry must clear after error');
    const abortA = new AbortController(); const abortB = new AbortController();
    const cancelledA = getMovieDetails(10009, { signal: abortA.signal });
    const cancelledB = getMovieDetails(10009, { signal: abortB.signal });
    await within(abortStarted, 'abort transport registration');
    abortA.abort(); abortB.abort();
    await within(Promise.all([assert.rejects(cancelledA, { name: 'AbortError' }), assert.rejects(cancelledB, { name: 'AbortError' })]), 'cancelled waiters');
    assert(upstreamAborted, 'all waiter cancellation must abort upstream');
    assert.strictEqual(tmdb.__test.metadataHydrations.size, 0, 'all-waiter abort must clear registry');
    await getMovieDetails(10009);
    assert.strictEqual(endpointCalls.get('/movie/10009'), 2, 'caller after collective abort must start new hydration');
    const ignoredA = new AbortController(); const ignoredB = new AbortController();
    const oldA = getMovieDetails(10010, { signal: ignoredA.signal });
    const oldB = getMovieDetails(10010, { signal: ignoredB.signal });
    await within(lateStarted, 'late transport registration');
    ignoredA.abort(); ignoredB.abort();
    await within(Promise.all([assert.rejects(oldA, { name: 'AbortError' }), assert.rejects(oldB, { name: 'AbortError' })]), 'ignored-abort callers');
    const replacement = getMovieDetails(10010); // new registry entry
    await replacement;
    releaseLate(); // old payload must observe internal abort before DB write
    await new Promise((resolve) => queueMicrotask(resolve));
    const saved = await db.query("SELECT count(*)::int AS count FROM media_metadata WHERE tmdb_id=10010 AND media_type='movie'");
    assert.strictEqual(saved.rows[0].count, 1, 'late cancelled hydration must not create an extra row');
    assert.strictEqual(tmdb.__test.metadataHydrations.size, 0, 'old completion must not remove new registry entry');
    tmdb.__test.setTransport(null);
    console.log('✓ TMDB hydration PostgreSQL: migration 033, ordered concurrent genres, duplicate names, idempotency and abort');
  } finally { await db.pool.end(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
