const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { runInDisposableDatabase, databaseName } = require('./disposableDatabase');

if (process.env.KINOLIKE_DISPOSABLE_TEST !== 'migration034') {
  runInDisposableDatabase(__filename, 'migration034').then(code => { process.exitCode = code; })
    .catch(error => { console.error(error); process.exitCode = 1; });
} else {

const expected = {
  host: '127.0.0.1',
  port: 55432,
  database: databaseName('migration034'),
  user: 'kinolike_test',
};

function assertIsolatedIntegrationDatabase() {
  if (process.env.KINOLIKE_PG_INTEGRATION !== '1') throw new Error('Refusing migration integration test: set KINOLIKE_PG_INTEGRATION=1.');
  for (const [key, value] of Object.entries(expected)) {
    const envKey = `PG${key === 'database' ? 'DATABASE' : key.toUpperCase()}`;
    if (String(process.env[envKey] || '') !== String(value)) throw new Error(`Refusing non-isolated database: ${envKey} must be ${value}.`);
  }
  if (process.env.PGPASSWORD !== 'kinolike_test_only') throw new Error('Refusing non-isolated PostgreSQL password.');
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

async function applyMigrations(pool, files) {
  for (const file of files) {
    const applied = await pool.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
    if (applied.rowCount) continue;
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
  await pool.query('CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
}

async function snapshot(pool, userId) {
  const feedback = await pool.query(`SELECT user_id, tmdb_id, media_type, action, reason, metadata
    FROM recommendation_feedback WHERE user_id = $1 ORDER BY tmdb_id`, [userId]);
  return feedback.rows;
}

(async () => {
  assertIsolatedIntegrationDatabase();
  const pool = new Pool({ ...expected, password: process.env.PGPASSWORD });
  try {
    const connection = await pool.query('SELECT current_database() AS database, current_user AS username');
    assert.deepStrictEqual(connection.rows[0], { database: expected.database, username: expected.user });

    await resetDatabase(pool);
    await applyMigrations(pool, migrationFilesThrough(33));
    const user = (await pool.query(`INSERT INTO users (username, email, password_hash)
      VALUES ('migration-034-user', 'migration-034@example.test', 'hash') RETURNING id`)).rows[0];
    await pool.query(`INSERT INTO recommendation_feedback (user_id, tmdb_id, media_type, action, reason, metadata)
      VALUES ($1, 101, 'movie', 'want_to_watch', NULL, '{}'::jsonb),
             ($1, 102, 'tv', 'watched', NULL, '{}'::jsonb),
             ($1, 103, 'movie', 'not_interested', 'too_old', '{}'::jsonb),
             ($1, 104, 'tv', 'hide', 'other', '{"source":"legacy"}'::jsonb),
             ($1, 105, 'movie', 'open', NULL, '{}'::jsonb)`, [user.id]);
    const before = await snapshot(pool, user.id);

    await applyMigrations(pool, ['034_recommendation_quality_feedback.sql']);
    assert.deepStrictEqual(await snapshot(pool, user.id), before, '034 must preserve legacy feedback rows');
    await pool.query(`INSERT INTO recommendation_feedback (user_id, tmdb_id, media_type, action)
      VALUES ($1, 106, 'movie', 'relevant'), ($1, 107, 'tv', 'irrelevant')`, [user.id]);

    const labels = await pool.query(`SELECT action FROM recommendation_feedback
      WHERE user_id = $1 AND action IN ('relevant', 'irrelevant') ORDER BY tmdb_id`, [user.id]);
    assert.deepStrictEqual(labels.rows.map((row) => row.action), ['relevant', 'irrelevant']);
    await pool.query(`INSERT INTO recommendation_feedback (user_id, tmdb_id, media_type, action)
      VALUES ($1, 106, 'movie', 'irrelevant')`, [user.id]);
    const repeated = await pool.query('SELECT action FROM recommendation_feedback WHERE user_id=$1 AND tmdb_id=106 ORDER BY id', [user.id]);
    assert.deepStrictEqual(repeated.rows.map(row => row.action), ['relevant', 'irrelevant'], 'repeated assessment is preserved');
    await assert.rejects(
      () => pool.query(`INSERT INTO recommendation_feedback (user_id, tmdb_id, media_type, action) VALUES ($1, 108, 'movie', 'invalid')`, [user.id]),
      error => error.code === '23514',
      'database still rejects unknown actions',
    );
    const index = await pool.query(`SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'recommendation_feedback'
        AND indexname = 'idx_recommendation_feedback_quality'`);
    assert.strictEqual(index.rowCount, 1, '034 must create its partial quality-feedback index');

    const firstApplied = await pool.query(`SELECT applied_at FROM schema_migrations WHERE filename = '034_recommendation_quality_feedback.sql'`);
    await applyMigrations(pool, ['034_recommendation_quality_feedback.sql']);
    const secondApplied = await pool.query(`SELECT applied_at FROM schema_migrations WHERE filename = '034_recommendation_quality_feedback.sql'`);
    assert.deepStrictEqual(secondApplied.rows, firstApplied.rows, 'standard migration journal must skip a previously applied 034');
    console.log('✓ isolated migration 034: legacy feedback preserved, labels accepted, index present and journal idempotent');
  } finally {
    await pool.end();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
}
