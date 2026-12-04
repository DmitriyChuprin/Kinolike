const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { Client } = require('pg');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};

function databaseName(name) {
  assert.match(name, /^[a-z][a-z0-9_]*$/);
  return `kinolike_integration_${name}`;
}

async function runInDisposableDatabase(testFile, name) {
  assert.equal(process.env.KINOLIKE_PG_INTEGRATION, '1', 'isolated PostgreSQL opt-in required');
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(process.env[key], value, `${key} must identify the isolated test server`);
  }
  const database = databaseName(name);
  const admin = new Client({ host: expected.PGHOST, port: Number(expected.PGPORT),
    database: 'postgres', user: expected.PGUSER, password: expected.PGPASSWORD });
  await admin.connect();
  // Serialize reruns of the same test. The lock is released automatically if
  // the supervisor is killed, so the next run can remove a stale database.
  await admin.query('SELECT pg_advisory_lock(hashtext($1))', [database]);
  let child;
  let interrupted = false;
  const interrupt = signal => {
    interrupted = true;
    child?.kill(signal);
  };
  const onInterrupt = () => interrupt('SIGINT');
  const onTerminate = () => interrupt('SIGTERM');
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  try {
    // This name is reserved for this test alone. A prior interrupted run may
    // have left it behind; never reset the shared integration database.
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${database}"`);
    if (interrupted) return 130;
    child = spawn(process.execPath, [testFile], { stdio: 'inherit', env: {
      ...process.env, PGDATABASE: database, KINOLIKE_DISPOSABLE_TEST: name,
    } });
    const result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    return interrupted ? 130 : (result.code ?? 1);
  } finally {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
    // FORCE closes only connections to this dedicated database. If the child
    // was SIGKILLed, the next run performs the same cleanup before creating it.
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  }
}

module.exports = { runInDisposableDatabase, databaseName };
