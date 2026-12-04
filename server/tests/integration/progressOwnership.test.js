const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { runInDisposableDatabase, databaseName } = require('./disposableDatabase');

if (process.env.KINOLIKE_DISPOSABLE_TEST !== 'progress_ownership') {
  runInDisposableDatabase(__filename, 'progress_ownership').then(code => { process.exitCode = code; })
    .catch(error => { console.error(error); process.exitCode = 1; });
} else {

const expected = { host: '127.0.0.1', port: 55432, database: databaseName('progress_ownership'), user: 'kinolike_test' };
if (process.env.KINOLIKE_PG_INTEGRATION !== '1') throw new Error('Refusing ownership integration test: set KINOLIKE_PG_INTEGRATION=1.');
for (const [key, value] of Object.entries(expected)) {
  const envKey = `PG${key === 'database' ? 'DATABASE' : key.toUpperCase()}`;
  if (String(process.env[envKey] || '') !== String(value)) throw new Error(`Refusing non-isolated database: ${envKey} must be ${value}.`);
}
if (process.env.PGPASSWORD !== 'kinolike_test_only') throw new Error('Refusing non-isolated PostgreSQL password.');

const root = path.resolve(__dirname, '../../..');
const schemaPath = path.join(root, 'server/db/schema.sql');
const migrationsDir = path.join(root, 'server/db/migrations');
const db = require('../../db/database');
const store = require('../../services/progressStore');
const lifecycle = require('../../services/playbackLifecycle');
const jellyfin = require('../../services/jellyfin');

async function rebuildDatabase(pool) {
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await pool.query('GRANT ALL ON SCHEMA public TO kinolike_test');
  await pool.query(fs.readFileSync(schemaPath, 'utf8'));
  await pool.query('CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const migrations = fs.readdirSync(migrationsDir).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  for (const filename of migrations) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(fs.readFileSync(path.join(migrationsDir, filename), 'utf8'));
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
}

async function user(pool, username) {
  const result = await pool.query(
    'INSERT INTO users (username,email,password_hash) VALUES ($1,$2,$3) RETURNING id',
    [username, `${username}@example.test`, 'hash']
  );
  return result.rows[0].id;
}

function identity(userId, tmdbId, overrides = {}) {
  return { userId, tmdbId, mediaType: 'movie', season: 0, episode: 0, ...overrides };
}

async function row(pool, input) {
  const result = await pool.query(
    `SELECT * FROM phantom_watch_positions
      WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5`,
    [input.userId, input.tmdbId, input.mediaType, input.season, input.episode]
  );
  return result.rows[0];
}

async function apply(input, token, sequence, position, terminal = null) {
  return store.applyProgressEvent({ ...input, sessionId: input.sessionId, sessionKind: input.sessionKind || 'online', claimToken: token,
    eventSequence: sequence, eventId: `${input.sessionId}:${sequence}`, position, duration: 3600, terminal });
}

async function seedLegacyPosition(pool, userId) {
  await pool.query(`
    INSERT INTO phantom_watch_positions
      (user_id,tmdb_id,media_type,season,episode,position_seconds,duration_seconds,revision)
    VALUES ($1,900,'movie',0,0,456,3600,9)
  `, [userId]);
}

async function run() {
  const pool = new Pool({ ...expected, password: process.env.PGPASSWORD });
  const original = {
    start: jellyfin.reportPlaybackStart,
    progress: jellyfin.reportPlaybackProgress,
    stopped: jellyfin.reportPlaybackStopped,
  };
  try {
    assert.deepStrictEqual((await pool.query('SELECT current_database() AS database, current_user AS username')).rows[0], { database: expected.database, username: expected.user });
    await rebuildDatabase(pool);
    const alice = await user(pool, 'ownership-alice');
    const bob = await user(pool, 'ownership-bob');

    // 1. An explicit claim grants ownership and a capability token.
    const movie = identity(alice, 100);
    const first = await store.claimProgress({ ...movie, sessionId: 'phantom-a-0001', sessionKind: 'online', requestId: 'open-a-0001' });
    assert.ok(first.token && first.token.length >= 20);
    let current = await row(pool, movie);
    assert.strictEqual(current.active_session_id, 'phantom-a-0001');

    // 2. A successful event extends the TTL; an expired capability is refused.
    await pool.query(`UPDATE playback_progress_claims SET expires_at=CURRENT_TIMESTAMP + INTERVAL '1 second' WHERE session_id='phantom-a-0001'`);
    assert.strictEqual((await apply({ ...movie, sessionId: 'phantom-a-0001' }, first.token, 1, 100)).accepted, true);
    const renewed = await pool.query(`SELECT expires_at > CURRENT_TIMESTAMP + INTERVAL '4 minutes' AS renewed FROM playback_progress_claims WHERE session_id='phantom-a-0001'`);
    assert.strictEqual(renewed.rows[0].renewed, true);
    await pool.query(`UPDATE playback_progress_claims SET expires_at=CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE session_id='phantom-a-0001'`);
    assert.strictEqual((await apply({ ...movie, sessionId: 'phantom-a-0001' }, first.token, 2, 120)).accepted, false);

    // 3/4. Independent concurrent claims serialize on the canonical row; a
    // forged/no-token event has no write authority.
    const concurrent = identity(alice, 101);
    const [claimA, claimB] = await Promise.all([
      store.claimProgress({ ...concurrent, sessionId: 'phantom-c-a', sessionKind: 'online', requestId: 'open-c-a' }),
      store.claimProgress({ ...concurrent, sessionId: 'phantom-c-b', sessionKind: 'online', requestId: 'open-c-b' }),
    ]);
    current = await row(pool, concurrent);
    assert.ok(['phantom-c-a', 'phantom-c-b'].includes(current.active_session_id));
    const bySession = new Map([['phantom-c-a', claimA], ['phantom-c-b', claimB]]);
    const owner = current.active_session_id;
    const loser = owner === 'phantom-c-a' ? 'phantom-c-b' : 'phantom-c-a';
    assert.strictEqual((await apply({ ...concurrent, sessionId: owner }, bySession.get(owner).token, 1, 200)).accepted, true);
    assert.strictEqual((await apply({ ...concurrent, sessionId: loser }, bySession.get(loser).token, 1, 300)).accepted, false);
    assert.strictEqual((await apply({ ...concurrent, sessionId: owner }, 'not-a-valid-grant-token', 2, 250)).accepted, false);

    // 5/6. A new explicit owner defeats a delayed prior owner; stale event
    // sequence cannot replace newer canonical progress.
    const ordering = identity(alice, 102);
    const oldClaim = await store.claimProgress({ ...ordering, sessionId: 'phantom-old-01', sessionKind: 'online', requestId: 'open-old-01' });
    assert.strictEqual((await apply({ ...ordering, sessionId: 'phantom-old-01' }, oldClaim.token, 1, 100)).accepted, true);
    const newClaim = await store.claimProgress({ ...ordering, sessionId: 'phantom-new-01', sessionKind: 'online', requestId: 'open-new-01' });
    assert.strictEqual((await apply({ ...ordering, sessionId: 'phantom-old-01' }, oldClaim.token, 2, 150)).accepted, false);
    assert.strictEqual((await apply({ ...ordering, sessionId: 'phantom-new-01' }, newClaim.token, 2, 250)).accepted, true);
    assert.strictEqual((await apply({ ...ordering, sessionId: 'phantom-new-01' }, newClaim.token, 1, 10)).accepted, false);
    assert.strictEqual(Number((await row(pool, ordering)).position_seconds), 250);

    // 7. Completion is a tombstone until a new explicit opening claims it.
    const completion = identity(alice, 103);
    const completionClaim = await store.claimProgress({ ...completion, sessionId: 'phantom-end-001', sessionKind: 'online', requestId: 'open-end-001' });
    assert.strictEqual((await apply({ ...completion, sessionId: 'phantom-end-001' }, completionClaim.token, 1, 3600, 'ended')).accepted, true);
    assert.strictEqual(Boolean((await row(pool, completion)).completed_at), true);
    await apply({ ...completion, sessionId: 'phantom-end-001' }, completionClaim.token, 2, 10);
    assert.strictEqual(Boolean((await row(pool, completion)).completed_at), true);
    const replayClaim = await store.claimProgress({ ...completion, sessionId: 'phantom-replay01', sessionKind: 'online', requestId: 'open-replay01' });
    await apply({ ...completion, sessionId: 'phantom-replay01' }, replayClaim.token, 1, 15);
    assert.strictEqual(Boolean((await row(pool, completion)).completed_at), false);

    // 8. Series episode identities are independent rows.
    const episode1 = identity(alice, 104, { mediaType: 'tv', season: 1, episode: 1 });
    const episode2 = identity(alice, 104, { mediaType: 'tv', season: 1, episode: 2 });
    const episodeClaim1 = await store.claimProgress({ ...episode1, sessionId: 'phantom-s01e01', sessionKind: 'online', requestId: 'open-s01e01' });
    const episodeClaim2 = await store.claimProgress({ ...episode2, sessionId: 'phantom-s01e02', sessionKind: 'online', requestId: 'open-s01e02' });
    await apply({ ...episode1, sessionId: 'phantom-s01e01' }, episodeClaim1.token, 1, 111);
    await apply({ ...episode2, sessionId: 'phantom-s01e02' }, episodeClaim2.token, 1, 222);
    assert.strictEqual(Number((await row(pool, episode1)).position_seconds), 111);
    assert.strictEqual(Number((await row(pool, episode2)).position_seconds), 222);

    // Legacy rows have no active session but preserve their progress and can
    // participate after a new explicit claim.
    await seedLegacyPosition(pool, bob);
    const legacy = identity(bob, 900);
    const legacyClaim = await store.claimProgress({ ...legacy, sessionId: 'phantom-legacy', sessionKind: 'online', requestId: 'open-legacy' });
    assert.strictEqual(Number((await row(pool, legacy)).position_seconds), 456);
    assert.strictEqual((await apply({ ...legacy, sessionId: 'phantom-legacy' }, legacyClaim.token, 1, 500)).accepted, true);

    // PlaybackInfo: one intent grants ownership once. A replacement
    // PlaySessionId for the same intent rebinds it; a delayed old session
    // cannot take ownership back or update the Jellyfin item cache.
    jellyfin.reportPlaybackStart = async () => {};
    jellyfin.reportPlaybackProgress = async () => {};
    jellyfin.reportPlaybackStopped = async () => {};
    const playbackBase = { userId: alice, clientSessionId: 'client-jelly-1', itemId: 'item-jelly-1', tmdbId: 105, mediaType: 'movie', season: null, episode: null, deviceId: 'device-jelly-1', playbackIntentId: 'intent-jelly-1', playbackIntentSequence: 1 };
    await lifecycle.registerSession({ ...playbackBase, playback: { playSessionId: 'jelly-session-a', mediaSourceId: 'source-a' } });
    const jellyIdentity = identity(alice, 105);
    const firstJellyRow = await row(pool, jellyIdentity);
    const firstGeneration = Number(firstJellyRow.ownership_revision);
    await lifecycle.registerSession({ ...playbackBase, playback: { playSessionId: 'jelly-session-b', mediaSourceId: 'source-b' } });
    current = await row(pool, jellyIdentity);
    assert.strictEqual(current.active_session_id, 'jelly-session-b');
    assert.strictEqual(Number(current.ownership_revision), firstGeneration, 'same intent must not create a second ownership generation');
    await lifecycle.progressSession(alice, 'client-jelly-1', 'jelly-session-b', { positionSeconds: 600, durationSeconds: 3600, isPaused: false, eventSequence: 1, eventId: 'b:1' });
    await lifecycle.progressSession(alice, 'client-jelly-1', 'jelly-session-a', { positionSeconds: 50, durationSeconds: 3600, isPaused: false, eventSequence: 1, eventId: 'a:1' });
    assert.strictEqual(Number((await row(pool, jellyIdentity)).position_seconds), 600);
    const oldCache = await pool.query(`SELECT 1 FROM jellyfin_watch_positions WHERE user_id=$1 AND jellyfin_item_id='item-jelly-1' AND position_seconds=50`, [alice]);
    assert.strictEqual(oldCache.rowCount, 0, 'rejected old Jellyfin event must not update item cache');
    await lifecycle.registerSession({ ...playbackBase, playback: { playSessionId: 'jelly-session-a', mediaSourceId: 'source-a' } });
    assert.strictEqual((await row(pool, jellyIdentity)).active_session_id, 'jelly-session-b', 'delayed PlaybackInfo cannot reclaim ownership');

    // A second device uses a new explicit intent and becomes the sole owner.
    // A stale event from the first device must leave both canonical and
    // item-level Jellyfin progress unchanged.
    const deviceB = {
      ...playbackBase,
      clientSessionId: 'client-jelly-2', deviceId: 'device-jelly-2',
      playbackIntentId: 'intent-jelly-2', playbackIntentSequence: 1,
    };
    await lifecycle.registerSession({ ...deviceB, playback: { playSessionId: 'jelly-session-c', mediaSourceId: 'source-c' } });
    await lifecycle.progressSession(alice, 'client-jelly-2', 'jelly-session-c', { positionSeconds: 900, durationSeconds: 3600, isPaused: false, eventSequence: 1, eventId: 'c:1' });
    await lifecycle.progressSession(alice, 'client-jelly-1', 'jelly-session-b', { positionSeconds: 610, durationSeconds: 3600, isPaused: false, eventSequence: 2, eventId: 'b:2' });
    assert.strictEqual((await row(pool, jellyIdentity)).active_session_id, 'jelly-session-c');
    assert.strictEqual(Number((await row(pool, jellyIdentity)).position_seconds), 900);

    // Simulate an autoplay chain across the season boundary. Each PlaybackInfo
    // request has a new explicit episode intent and writes only its own media
    // identity, which is the backend contract used by the player controls.
    const seriesBase = {
      userId: alice, clientSessionId: 'client-series-1', itemId: 'item-series-s01e10', tmdbId: 106,
      mediaType: 'tv', deviceId: 'device-series-1', playbackIntentId: 'intent-series-1', playbackIntentSequence: 1,
    };
    await lifecycle.registerSession({ ...seriesBase, season: 1, episode: 10, playback: { playSessionId: 'series-s01e10', mediaSourceId: 'series-source-1' } });
    await lifecycle.progressSession(alice, 'client-series-1', 'series-s01e10', { positionSeconds: 1000, durationSeconds: 3600, isPaused: false, eventSequence: 1, eventId: 's01e10:1' });
    await lifecycle.registerSession({ ...seriesBase, itemId: 'item-series-s02e01', season: 2, episode: 1, playbackIntentId: 'intent-series-2', playbackIntentSequence: 2, playback: { playSessionId: 'series-s02e01', mediaSourceId: 'series-source-2' } });
    await lifecycle.progressSession(alice, 'client-series-1', 'series-s02e01', { positionSeconds: 110, durationSeconds: 3600, isPaused: false, eventSequence: 1, eventId: 's02e01:1' });
    await lifecycle.registerSession({ ...seriesBase, itemId: 'item-series-s02e02', season: 2, episode: 2, playbackIntentId: 'intent-series-3', playbackIntentSequence: 3, playback: { playSessionId: 'series-s02e02', mediaSourceId: 'series-source-3' } });
    await lifecycle.progressSession(alice, 'client-series-1', 'series-s02e02', { positionSeconds: 220, durationSeconds: 3600, isPaused: false, eventSequence: 1, eventId: 's02e02:1' });
    assert.strictEqual(Number((await row(pool, identity(alice, 106, { mediaType: 'tv', season: 1, episode: 10 }))).position_seconds), 1000);
    assert.strictEqual(Number((await row(pool, identity(alice, 106, { mediaType: 'tv', season: 2, episode: 1 }))).position_seconds), 110);
    assert.strictEqual(Number((await row(pool, identity(alice, 106, { mediaType: 'tv', season: 2, episode: 2 }))).position_seconds), 220);

    // A page reload is another explicit opening: it resumes the latest
    // canonical position before producing the next event.
    const reloaded = await store.claimProgress({ ...ordering, sessionId: 'phantom-reload-102', sessionKind: 'online', requestId: 'open-reload-102' });
    assert.strictEqual(Number((await row(pool, ordering)).position_seconds), 250);
    assert.strictEqual((await apply({ ...ordering, sessionId: 'phantom-reload-102' }, reloaded.token, 1, 260)).accepted, true);

    const completedForContinue = identity(alice, 107);
    const completedForContinueClaim = await store.claimProgress({ ...completedForContinue, sessionId: 'phantom-continue-end', sessionKind: 'online', requestId: 'open-continue-end' });
    await apply({ ...completedForContinue, sessionId: 'phantom-continue-end' }, completedForContinueClaim.token, 1, 3600, 'ended');

    // This reproduces the backend query behind the HomePage "Continue"
    // section and verifies that it keeps episode identity and excludes the
    // completed movie from the list.
    const continueRows = await pool.query(`
      SELECT tmdb_id, media_type, season, episode, position_seconds
      FROM phantom_watch_positions
      WHERE user_id=$1 AND completed_at IS NULL AND position_seconds > 5
        AND (duration_seconds = 0 OR position_seconds < duration_seconds * 0.95)
      ORDER BY updated_at DESC
    `, [alice]);
    assert.ok(continueRows.rows.some((entry) => Number(entry.tmdb_id) === 106 && Number(entry.season) === 2 && Number(entry.episode) === 2 && Number(entry.position_seconds) === 220));
    assert.ok(!continueRows.rows.some((entry) => Number(entry.tmdb_id) === 107), 'completed titles must not appear in Continue');

    console.log('✓ playback lifecycle: claims, TTL, device handoff, reload, completion, episode transitions, Continue query and Jellyfin PlaybackInfo rebind');
  } finally {
    jellyfin.reportPlaybackStart = original.start;
    jellyfin.reportPlaybackProgress = original.progress;
    jellyfin.reportPlaybackStopped = original.stopped;
    await pool.query('DROP SCHEMA public CASCADE').catch(() => {});
    await pool.query('CREATE SCHEMA public').catch(() => {});
    await pool.query('GRANT ALL ON SCHEMA public TO kinolike_test').catch(() => {});
    await pool.end();
    await db.pool.end();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
}
