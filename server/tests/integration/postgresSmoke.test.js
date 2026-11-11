const assert = require('assert');
const { Pool } = require('pg');

const expected = { host: '127.0.0.1', port: 55432, database: 'kinolike_integration', user: 'kinolike_test' };

if (process.env.KINOLIKE_PG_INTEGRATION !== '1') {
  throw new Error('Refusing PostgreSQL integration test: set KINOLIKE_PG_INTEGRATION=1.');
}
for (const [key, value] of Object.entries(expected)) {
  const envKey = `PG${key === 'database' ? 'DATABASE' : key.toUpperCase()}`;
  if (String(process.env[envKey] || '') !== String(value)) throw new Error(`Refusing non-isolated database: ${envKey} must be ${value}.`);
}
if (process.env.PGPASSWORD !== 'kinolike_test_only') throw new Error('Refusing non-isolated PostgreSQL password.');

const pool = new Pool({ ...expected, password: process.env.PGPASSWORD });
(async () => {
  try {
    const connection = await pool.query('SELECT current_database() AS database, current_user AS username');
    assert.deepStrictEqual(connection.rows[0], { database: expected.database, username: expected.user });
    await pool.query('CREATE TEMP TABLE smoke_progress (id INTEGER PRIMARY KEY, position INTEGER NOT NULL)');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO smoke_progress VALUES (1, 120)');
      await client.query('ROLLBACK');
    } finally { client.release(); }
    const afterRollback = await pool.query('SELECT * FROM smoke_progress');
    assert.strictEqual(afterRollback.rowCount, 0, 'rollback must remove test data');
    const first = await pool.connect(); const second = await pool.connect();
    try {
      await first.query('BEGIN'); await second.query('BEGIN');
      await first.query('INSERT INTO smoke_progress VALUES (1, 1)');
      await first.query('COMMIT');
      await second.query('ROLLBACK');
    } finally { first.release(); second.release(); }
    console.log('✓ isolated PostgreSQL smoke: connection, transaction rollback and independent clients');
  } finally { await pool.end(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
