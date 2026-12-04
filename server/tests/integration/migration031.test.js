const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { runInDisposableDatabase, databaseName } = require('./disposableDatabase');

if (process.env.KINOLIKE_DISPOSABLE_TEST !== 'migration031') {
  runInDisposableDatabase(__filename, 'migration031').then(code => { process.exitCode = code; })
    .catch(error => { console.error(error); process.exitCode = 1; });
} else {

const expected = {
  host: '127.0.0.1',
  port: 55432,
  database: databaseName('migration031'),
  user: 'kinolike_test',
};

function assertIsolatedIntegrationDatabase() {
  if (process.env.KINOLIKE_PG_INTEGRATION !== '1') {
    throw new Error('Refusing migration integration test: set KINOLIKE_PG_INTEGRATION=1.');
  }
  for (const [key, value] of Object.entries(expected)) {
    const envKey = `PG${key === 'database' ? 'DATABASE' : key.toUpperCase()}`;
    if (String(process.env[envKey] || '') !== String(value)) {
      throw new Error(`Refusing non-isolated database: ${envKey} must be ${value}.`);
    }
  }
  if (process.env.PGPASSWORD !== 'kinolike_test_only') {
    throw new Error('Refusing non-isolated PostgreSQL password.');
  }
}

const root = path.resolve(__dirname, '../../..');
const migrationsDir = path.join(root, 'server/db/migrations');
const schemaPath = path.join(root, 'server/db/schema.sql');

function migrationFilesThrough(version) {
  return fs.readdirSync(migrationsDir)
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .sort()
    .filter((file) => Number(file.slice(0, 3)) <= version);
}

// Mirrors server/db/database.js: each pending migration is separately
// transactional and is registered only after its SQL succeeds.
async function applyMigrations(pool, files) {
  for (const file of files) {
    const applied = await pool.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
    if (applied.rowCount > 0) continue;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

async function resetDatabase(pool) {
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await pool.query('GRANT ALL ON SCHEMA public TO kinolike_test');
  await pool.query(fs.readFileSync(schemaPath, 'utf8'));
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function insertLegacyFixtures(pool) {
  const users = await pool.query(`
    INSERT INTO users (username, email, password_hash)
    VALUES
      ('migration-alice', 'migration-alice@example.test', 'hash'),
      ('migration-bob', 'migration-bob@example.test', 'hash')
    RETURNING id, username
  `);
  const alice = users.rows.find((user) => user.username === 'migration-alice').id;
  const bob = users.rows.find((user) => user.username === 'migration-bob').id;

  await pool.query(`
    INSERT INTO phantom_watch_positions
      (user_id, tmdb_id, media_type, season, episode, position_seconds, duration_seconds, completed_at, revision, translation_id)
    VALUES
      ($1, 1001, 'movie', 0, 0, 1200, 7200, NULL, 7, 'voice-a'),
      ($1, 1002, 'tv',    1, 2, 840,  2700, NULL, 3, 'voice-b'),
      ($2, 1003, 'movie', 0, 0, 7200, 7200, '2025-01-01T00:00:00Z', 4, NULL),
      ($2, 1004, 'tv',    2, 5, 2700, 2700, '2025-01-02T00:00:00Z', 8, 'voice-c')
  `, [alice, bob]);

  await pool.query(`
    INSERT INTO jellyfin_watch_positions
      (user_id, jellyfin_item_id, tmdb_id, media_type, position_seconds, duration_seconds)
    VALUES
      ($1, 'jf-movie-open',      2001, 'movie', 600,  7200),
      ($1, 'jf-series-s01e02',   2002, 'tv',    420,  2700),
      ($2, 'jf-movie-completed', 2003, 'movie', 7200, 7200),
      ($2, 'jf-series-s02e05',   2004, 'tv',    2700, 2700)
  `, [alice, bob]);

  await pool.query(`
    INSERT INTO jellyfin_playback_sessions
      (play_session_id, client_session_id, user_id, jellyfin_item_id, media_source_id, device_id,
       tmdb_id, media_type, position_ticks, duration_ticks, season, episode)
    VALUES
      ('legacy-playback-a', 'legacy-client-a', $1, 'jf-series-s01e02', 'source-a', 'device-a',
       2002, 'tv', 4200000000, 27000000000, 1, 2),
      ('legacy-playback-b', 'legacy-client-b', $2, 'jf-movie-completed', 'source-b', 'device-b',
       2003, 'movie', 72000000000, 72000000000, NULL, NULL)
  `, [alice, bob]);
}

async function snapshotLegacyData(pool) {
  const [phantom, jellyfin, sessions] = await Promise.all([
    pool.query(`SELECT user_id, tmdb_id, media_type, season, episode, position_seconds, duration_seconds,
                       completed_at, revision, translation_id
                FROM phantom_watch_positions
                ORDER BY user_id, tmdb_id, media_type, season, episode`),
    pool.query(`SELECT user_id, jellyfin_item_id, tmdb_id, media_type, position_seconds, duration_seconds
                FROM jellyfin_watch_positions
                ORDER BY user_id, jellyfin_item_id`),
    pool.query(`SELECT play_session_id, client_session_id, user_id, jellyfin_item_id, tmdb_id, media_type,
                       position_ticks, duration_ticks, season, episode
                FROM jellyfin_playback_sessions
                ORDER BY play_session_id`),
  ]);
  return { phantom: phantom.rows, jellyfin: jellyfin.rows, sessions: sessions.rows };
}

async function expectQueryFailure(pool, sql, params, expectedCode) {
  await assert.rejects(() => pool.query(sql, params), (error) => error && error.code === expectedCode);
}

async function verifyMigrationShape(pool) {
  const columns = await pool.query(`
    SELECT table_name, column_name, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (
        (table_name = 'phantom_watch_positions' AND column_name IN
          ('active_session_id', 'active_session_kind', 'active_event_sequence', 'active_event_id', 'ownership_revision'))
        OR (table_name = 'jellyfin_playback_sessions' AND column_name IN
          ('last_event_sequence', 'last_event_id', 'playback_intent_id', 'playback_intent_sequence',
           'progress_grant_request_id', 'progress_grant_active'))
        OR (table_name = 'jellyfin_watch_positions' AND column_name = 'canonical_revision')
      )
    ORDER BY table_name, column_name
  `);
  assert.strictEqual(columns.rowCount, 12, '031 must add all expected ownership columns');

  const defaults = new Map(columns.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
  assert.strictEqual(defaults.get('phantom_watch_positions.active_session_id').is_nullable, 'YES');
  assert.match(defaults.get('phantom_watch_positions.active_event_sequence').column_default, /0/);
  assert.match(defaults.get('phantom_watch_positions.ownership_revision').column_default, /0/);
  assert.match(defaults.get('jellyfin_watch_positions.canonical_revision').column_default, /0/);
  assert.strictEqual(defaults.get('jellyfin_playback_sessions.progress_grant_active').is_nullable, 'NO');

  const constraints = await pool.query(`
    SELECT conrelid::regclass::text AS table_name, contype, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE conrelid IN ('playback_progress_claims'::regclass, 'playback_device_intents'::regclass)
    ORDER BY table_name, contype, definition
  `);
  assert.ok(constraints.rows.some((row) => row.table_name === 'playback_progress_claims' && row.contype === 'p'));
  assert.ok(constraints.rows.some((row) => row.table_name === 'playback_progress_claims' && row.contype === 'f'));
  assert.ok(constraints.rows.some((row) => row.table_name === 'playback_progress_claims' && row.contype === 'c' && row.definition.includes("'movie'")));
  assert.ok(constraints.rows.some((row) => row.table_name === 'playback_device_intents' && row.contype === 'p'));
  assert.ok(constraints.rows.some((row) => row.table_name === 'playback_device_intents' && row.contype === 'f'));

  const indexes = await pool.query(`
    SELECT tablename, indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename IN ('playback_progress_claims', 'playback_device_intents')
    ORDER BY tablename, indexname
  `);
  assert.deepStrictEqual(indexes.rows, [
    { tablename: 'playback_device_intents', indexname: 'playback_device_intents_pkey' },
    { tablename: 'playback_progress_claims', indexname: 'playback_progress_claims_pkey' },
  ]);
}

async function verifyIntegrity(pool, userId) {
  await expectQueryFailure(pool, `
    INSERT INTO playback_progress_claims
      (user_id, tmdb_id, media_type, season, episode, session_id, request_id, token_hash, ownership_revision)
    VALUES ($1, 9001, 'invalid', 0, 0, 'session', 'request', 'hash', 1)
  `, [userId], '23514');
  await expectQueryFailure(pool, `
    INSERT INTO playback_progress_claims
      (user_id, tmdb_id, media_type, season, episode, session_id, request_id, token_hash, ownership_revision)
    VALUES (999999, 9001, 'movie', 0, 0, 'session', 'request', 'hash', 1)
  `, [], '23503');
  await expectQueryFailure(pool, `
    INSERT INTO playback_progress_claims
      (user_id, tmdb_id, media_type, season, episode, session_id, request_id, token_hash, ownership_revision)
    VALUES ($1, 9001, 'movie', 0, 0, NULL, 'request', 'hash', 1)
  `, [userId], '23502');
  await pool.query(`
    INSERT INTO playback_device_intents (user_id, device_id, last_intent_sequence, last_intent_id)
    VALUES ($1, 'test-device', 1, 'intent-1')
  `, [userId]);
  await expectQueryFailure(pool, `
    INSERT INTO playback_device_intents (user_id, device_id, last_intent_sequence, last_intent_id)
    VALUES ($1, 'test-device', 2, 'intent-2')
  `, [userId], '23505');
}

(async () => {
  assertIsolatedIntegrationDatabase();
  const pool = new Pool({ ...expected, password: process.env.PGPASSWORD });
  try {
    const connection = await pool.query('SELECT current_database() AS database, current_user AS username');
    assert.deepStrictEqual(connection.rows[0], { database: expected.database, username: expected.user });

    await resetDatabase(pool);
    const pre031 = migrationFilesThrough(30);
    assert.ok(pre031.includes('030_torrent_release_metadata.sql'));
    assert.ok(!pre031.includes('031_progress_session_ordering.sql'));
    await applyMigrations(pool, pre031);
    await insertLegacyFixtures(pool);
    const before = await snapshotLegacyData(pool);
    assert.deepStrictEqual([before.phantom.length, before.jellyfin.length, before.sessions.length], [4, 4, 2]);

    const migration031 = ['031_progress_session_ordering.sql'];
    await applyMigrations(pool, migration031);
    const after = await snapshotLegacyData(pool);
    assert.deepStrictEqual(after, before, '031 must preserve legacy progress values and row counts');

    await verifyMigrationShape(pool);
    const legacyOwnership = await pool.query(`
      SELECT active_session_id, active_session_kind, active_event_sequence, active_event_id, ownership_revision
      FROM phantom_watch_positions WHERE tmdb_id = 1002
    `);
    assert.deepStrictEqual(legacyOwnership.rows[0], {
      active_session_id: null,
      active_session_kind: null,
      active_event_sequence: '0',
      active_event_id: null,
      ownership_revision: '0',
    }, 'legacy rows must remain readable with nullable ownership fields');
    await verifyIntegrity(pool, before.phantom[0].user_id);

    const firstApplied = await pool.query(`SELECT applied_at FROM schema_migrations WHERE filename = '031_progress_session_ordering.sql'`);
    assert.strictEqual(firstApplied.rowCount, 1);
    await applyMigrations(pool, migration031);
    const secondApplied = await pool.query(`SELECT applied_at FROM schema_migrations WHERE filename = '031_progress_session_ordering.sql'`);
    assert.deepStrictEqual(secondApplied.rows, firstApplied.rows, 'an applied migration must be skipped by the standard migration journal');

    // Seed a genuine 031-era claim before applying 032. It represents a
    // server-issued hashed token only; no plaintext capability is persisted.
    await pool.query(`
      INSERT INTO playback_progress_claims
        (user_id, tmdb_id, media_type, season, episode, session_id, request_id, token_hash, ownership_revision)
      VALUES ($1, 1001, 'movie', 0, 0, 'migration-session', 'migration-request', 'hash-only', 1)
    `, [before.phantom[0].user_id]);
    const before032 = await snapshotLegacyData(pool);
    const claimBefore032 = await pool.query(`
      SELECT user_id, tmdb_id, media_type, season, episode, session_id, request_id, token_hash, ownership_revision
      FROM playback_progress_claims WHERE session_id = 'migration-session'
    `);
    await applyMigrations(pool, ['032_playback_progress_claim_expiry.sql']);
    assert.deepStrictEqual(await snapshotLegacyData(pool), before032, '032 must preserve pre-existing progress rows');
    const claimAfter032 = await pool.query(`
      SELECT user_id, tmdb_id, media_type, season, episode, session_id, request_id, token_hash, ownership_revision,
             expires_at > CURRENT_TIMESTAMP AS active
      FROM playback_progress_claims WHERE session_id = 'migration-session'
    `);
    assert.deepStrictEqual(
      claimAfter032.rows.map(({ active, ...claim }) => claim),
      claimBefore032.rows,
      '032 must preserve existing claim identity and hash'
    );
    assert.strictEqual(claimAfter032.rows[0].active, true, '032 must give a short compatibility TTL to existing claims');
    const ordering = await pool.query(`
      SELECT registration_order FROM jellyfin_playback_sessions ORDER BY play_session_id
    `);
    assert.strictEqual(ordering.rowCount, 2);
    assert.ok(ordering.rows.every((entry) => Number(entry.registration_order) > 0));
    const first032 = await pool.query(`SELECT applied_at FROM schema_migrations WHERE filename = '032_playback_progress_claim_expiry.sql'`);
    await applyMigrations(pool, ['032_playback_progress_claim_expiry.sql']);
    const second032 = await pool.query(`SELECT applied_at FROM schema_migrations WHERE filename = '032_playback_progress_claim_expiry.sql'`);
    assert.deepStrictEqual(second032.rows, first032.rows, '032 must be skipped after it is journaled');

    console.log('✓ migrations 031/032: fixtures preserved, schema verified, integrity constraints enforced, reruns skipped');
  } finally {
    // The test database is shared only by integration harnesses, but leaving
    // fixtures behind would make a later test dependent on execution order.
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await pool.query('GRANT ALL ON SCHEMA public TO kinolike_test');
    await pool.end();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
}
