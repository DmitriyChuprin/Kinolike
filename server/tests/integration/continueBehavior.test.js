const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const expected = { PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration', PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only' };
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing Continue integration test outside the isolated PostgreSQL instance.');
}

const root = path.resolve(__dirname, '../../..');
const db = require('../../db/database');
const progressStore = require('../../services/progressStore');
const lifecycle = require('../../services/playbackLifecycle');
const phantom = require('../../services/phantom');
const videohub = require('../../services/videohub');
// The test server only replaces authentication. The route and its SQL are real;
// no production account, Jellyfin instance, or third-party API is contacted.
require('../../middleware/auth').authMiddleware = (req, res, next) => {
  req.user = { id: Number(req.headers['x-test-user']) };
  next();
};
const streaming = require('../../routes/streaming');

async function migrateThrough(version) {
  await db.query('DROP SCHEMA public CASCADE');
  await db.query('CREATE SCHEMA public');
  await db.query('GRANT ALL ON SCHEMA public TO kinolike_test');
  await db.query(fs.readFileSync(path.join(root, 'server/db/schema.sql'), 'utf8'));
  await db.query('CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const files = fs.readdirSync(path.join(root, 'server/db/migrations')).filter(name => /^\d+_.+\.sql$/.test(name)).sort();
  for (const file of files.filter(name => Number(name.slice(0, 3)) <= version)) {
    await db.query(fs.readFileSync(path.join(root, 'server/db/migrations', file), 'utf8'));
    await db.query('INSERT INTO schema_migrations(filename) VALUES ($1)', [file]);
  }
}

async function request(base, path, userId, method = 'GET') {
  const response = await fetch(base + path, { method, headers: { 'x-test-user': String(userId) } });
  const body = await response.json();
  assert.equal(response.status, 200, `${method} ${path}: ${JSON.stringify(body)}`);
  return body;
}

async function run() {
  const app = express();
  app.use('/api/streaming', streaming);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalApply = progressStore.applyProgressEvent;
  const originalPhantom = phantom.lookup;
  const originalVideohub = videohub.lookup;
  try {
    await migrateThrough(32);
    const users = await db.query("INSERT INTO users(username,email,password_hash,jellyfin_enabled) VALUES ('continue-alice','alice@example.test','hash',TRUE),('continue-bob','bob@example.test','hash',TRUE) RETURNING id");
    const [alice, bob] = users.rows.map(row => row.id);

    // Pre-migration positions need the most recent session to retain S02E05.
    await db.query("INSERT INTO jellyfin_watch_positions(user_id,jellyfin_item_id,tmdb_id,media_type,position_seconds,duration_seconds) VALUES ($1,'legacy-episode-25',1399,'tv',900,3600)", [alice]);
    await db.query("INSERT INTO jellyfin_playback_sessions(play_session_id,client_session_id,user_id,jellyfin_item_id,media_source_id,device_id,tmdb_id,media_type,season,episode) VALUES ('legacy-session-25','legacy-client-25',$1,'legacy-episode-25','legacy-source-25','legacy-device-25',1399,'tv',2,5)", [alice]);
    await db.query(fs.readFileSync(path.join(root, 'server/db/migrations/035_continue_source_identity.sql'), 'utf8'));
    const legacy = await db.query("SELECT season,episode FROM jellyfin_watch_positions WHERE user_id=$1 AND jellyfin_item_id='legacy-episode-25'", [alice]);
    assert.deepEqual([legacy.rows[0].season, legacy.rows[0].episode], [2, 5]);

    // New Jellyfin writes retain episode identity independently of session cleanup.
    progressStore.applyProgressEvent = async () => ({ accepted: true, progress: { revision: 4 } });
    await lifecycle.saveWatchPosition({ user_id: alice, jellyfin_item_id: 'new-episode-26', tmdb_id: 1399, media_type: 'tv', season: 2, episode: 6, play_session_id: 'new-session-26', last_event_sequence: 1 }, 450, 3600);
    progressStore.applyProgressEvent = originalApply;
    const newer = await db.query("SELECT season,episode FROM jellyfin_watch_positions WHERE user_id=$1 AND jellyfin_item_id='new-episode-26'", [alice]);
    assert.deepEqual([newer.rows[0].season, newer.rows[0].episode], [2, 6]);
    await db.query("DELETE FROM jellyfin_watch_positions WHERE user_id=$1 AND jellyfin_item_id='new-episode-26'", [alice]);

    // The owner kind and concrete provider survive a real progress claim.
    const online = { userId: alice, tmdbId: 550, mediaType: 'movie', season: 0, episode: 0, sessionId: 'videohub-session-1' };
    const claim = await progressStore.claimProgress({ ...online, sessionKind: 'online', requestId: 'videohub-open-1' });
    const saved = await progressStore.applyProgressEvent({ ...online, sessionKind: 'online', claimToken: claim.token, eventSequence: 1, eventId: 'videohub-event-1', position: 420, duration: 3600, translationId: 'voice-2', onlineSource: 'videohub' });
    assert.equal(saved.accepted, true);
    const onlineRow = await db.query('SELECT online_source,active_session_kind FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=550', [alice]);
    assert.deepEqual([onlineRow.rows[0].online_source, onlineRow.rows[0].active_session_kind], ['videohub', 'online']);

    // Jellyfin movie progress is independent from an older online position.
    await db.query("INSERT INTO jellyfin_watch_positions(user_id,jellyfin_item_id,tmdb_id,media_type,position_seconds,duration_seconds,season,episode) VALUES ($1,'movie-item-550',550,'movie',1200,3600,0,0)", [alice]);
    const moviePosition = await request(base, '/api/streaming/jellyfin/progress/movie-item-550?tmdb_id=550&media_type=movie', alice);
    assert.equal(moviePosition.position, 1200);
    await db.query("DELETE FROM jellyfin_watch_positions WHERE user_id=$1 AND jellyfin_item_id='movie-item-550'", [alice]);

    // The current Jellyfin S02E05 card wins over the old online row.
    await db.query("INSERT INTO phantom_watch_positions(user_id,tmdb_id,media_type,season,episode,position_seconds,duration_seconds,active_session_kind,online_source,updated_at) VALUES ($1,1399,'tv',2,5,900,3600,'jellyfin',NULL,CURRENT_TIMESTAMP - INTERVAL '1 minute'),($2,1399,'tv',2,5,1000,3600,'jellyfin',NULL,CURRENT_TIMESTAMP - INTERVAL '1 minute')", [alice, bob]);
    await db.query("INSERT INTO jellyfin_watch_positions(user_id,jellyfin_item_id,tmdb_id,media_type,position_seconds,duration_seconds,season,episode) VALUES ($1,'other-episode-25',1399,'tv',900,3600,2,5),($2,'bob-episode-25',1399,'tv',1000,3600,2,5)", [alice, bob]);
    await db.query("INSERT INTO streaming_links(user_id,tmdb_id,media_type,title,hash,stream_url) VALUES ($1,1399,'tv','Сериал','hash-1399','/stream/1399')", [alice]);
    const episodePosition = await request(base, '/api/streaming/jellyfin/progress/other-episode-25?tmdb_id=1399&media_type=tv&season=2&episode=5', alice);
    assert.equal(episodePosition.position, 900);
    const before = await request(base, '/api/streaming/progress/continue', alice);
    assert.ok(before.items.some(item => item.tmdbId === 1399 && item.source === 'jellyfin' && item.season === 2 && item.episode === 5));
    assert.ok(before.items.some(item => item.tmdbId === 550 && item.source === 'videohub'));

    await request(base, '/api/streaming/progress/continue?tmdbId=1399&mediaType=tv&season=2&episode=5', alice, 'DELETE');
    const after = await request(base, '/api/streaming/progress/continue', alice);
    assert.equal(after.items.some(item => item.tmdbId === 1399), false, 'removed card stays gone on fresh GET');
    assert.ok(after.items.some(item => item.tmdbId === 550 && item.source === 'videohub'));
    assert.equal((await db.query('SELECT 1 FROM jellyfin_watch_positions WHERE user_id=$1 AND tmdb_id=1399 AND season=2 AND episode=5', [alice])).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=1399 AND season=2 AND episode=5', [alice])).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM jellyfin_watch_positions WHERE user_id=$1 AND tmdb_id=1399 AND season=2 AND episode=5', [bob])).rowCount, 1, 'other user is untouched');
    assert.equal((await db.query('SELECT 1 FROM streaming_links WHERE user_id=$1 AND tmdb_id=1399', [alice])).rowCount, 1, 'catalog link is untouched');

    // A strict saved VideoHUB request cannot silently consult Phantom.
    let phantomCalls = 0;
    phantom.lookup = async () => { phantomCalls += 1; throw new Error('Phantom should not be queried'); };
    videohub.lookup = async () => { throw new Error('VideoHUB temporarily unavailable'); };
    const unavailable = await request(base, '/api/streaming/phantom/check?tmdb_id=550&media_type=movie&title=Film&source=videohub&strict_source=1', alice);
    assert.equal(unavailable.available, false);
    assert.equal(phantomCalls, 0);
    console.log('✓ Continue source identity, Jellyfin movie/TV resume, per-user removal, migration and strict VideoHUB');
  } finally {
    progressStore.applyProgressEvent = originalApply;
    phantom.lookup = originalPhantom;
    videohub.lookup = originalVideohub;
    await new Promise(resolve => server.close(resolve));
    // This test deliberately applies 035 outside the migration journal to
    // inspect legacy rows. Do not leave that partial migration for the next
    // integration test's initSchema() to apply a second time.
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
    await db.query('GRANT ALL ON SCHEMA public TO kinolike_test');
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
