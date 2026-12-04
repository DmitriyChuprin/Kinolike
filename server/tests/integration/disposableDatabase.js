const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { Client } = require('pg');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};
const marker = 'kinolike-disposable-v2';

function databaseName(name) {
  assert.match(name, /^[a-z][a-z0-9_]*$/);
  if (process.env.KINOLIKE_DISPOSABLE_TEST === name) {
    const database = process.env.KINOLIKE_DISPOSABLE_DATABASE;
    assert.match(database || '', /^kltest_[a-z0-9_]+_[0-9a-f]{24}$/);
    assert.equal(process.env.PGDATABASE, database);
    return database;
  }
  return `kltest_${name.slice(0, 12)}_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

function processExists(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    // An orphaned test may be a zombie until PID 1 reaps it; it cannot work.
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] !== 'Z';
  }
  catch (error) { return error.code !== 'ESRCH'; }
}

function parseOwnership(database, comment) {
  try {
    const owner = JSON.parse(comment);
    if (owner.marker !== marker || owner.database !== database
      || !/^kltest_[a-z0-9_]+_[0-9a-f]{24}$/.test(database)
      || !/^[0-9a-f]{24}$/.test(owner.runId)
      || !database.endsWith(`_${owner.runId}`)
      || !Number.isSafeInteger(owner.parentPid)) return null;
    return owner;
  } catch { return null; }
}

async function ownership(admin, database) {
  const { rows } = await admin.query(`SELECT datname,
    shobj_description(oid, 'pg_database') AS comment
    FROM pg_database WHERE datname = $1`, [database]);
  return rows.length ? parseOwnership(database, rows[0].comment) : null;
}

async function commentDatabase(admin, owner) {
  // Identifiers cannot be parameters; every name is generated and validated here.
  await admin.query(`COMMENT ON DATABASE "${owner.database}" IS '${JSON.stringify(owner)}'`);
}

async function removeOwnedDatabase(admin, database, runId, currentRun = false) {
  await admin.query('SELECT pg_advisory_lock(hashtext($1))', [database]);
  let disabled = false;
  try {
    const owner = await ownership(admin, database);
    if (!owner || owner.runId !== runId) return false;
    // On recovery, a living parent or child may be between two database calls.
    // For our own completed run, the child exit event is the stronger proof.
    if ((!currentRun && processExists(owner.parentPid))
      || (!currentRun && owner.childState === 'starting')
      || (owner.childPid && processExists(owner.childPid) && owner.childState !== 'exited')) return false;
    const active = await admin.query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = $1', [database]);
    if (active.rows[0].count !== 0) return false;
    await admin.query(`ALTER DATABASE "${database}" WITH ALLOW_CONNECTIONS false`);
    disabled = true;
    // Disabling new connections *before* checking sessions closes the TOCTOU
    // window. DROP without FORCE refuses to terminate somebody else's session.
    const { rows } = await admin.query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = $1', [database]);
    if (rows[0].count !== 0 || (await ownership(admin, database))?.runId !== runId) return false;
    await admin.query(`DROP DATABASE "${database}"`);
    disabled = false;
    return true;
  } finally {
    if (disabled) await admin.query(`ALTER DATABASE "${database}" WITH ALLOW_CONNECTIONS true`).catch(error => {
      console.warn(`Could not restore connections for ${database}: ${error.message}`);
    });
    await admin.query('SELECT pg_advisory_unlock(hashtext($1))', [database]);
  }
}

async function cleanAbandonedDatabases(admin) {
  const { rows } = await admin.query(`SELECT datname,
    shobj_description(oid, 'pg_database') AS comment FROM pg_database
    WHERE datname LIKE 'kltest\\_%' ESCAPE '\\'`);
  for (const row of rows) {
    const owner = parseOwnership(row.datname, row.comment);
    if (!owner) {
      // Prefix alone is never evidence of ownership, including a crash
      // between CREATE DATABASE and COMMENT ON DATABASE.
      console.warn(`Leaving unverified database ${row.datname}`);
      continue;
    }
    try {
      const removed = await removeOwnedDatabase(admin, row.datname, owner.runId);
      if (!removed) console.warn(`Leaving active or uncertain test database ${row.datname}`);
    } catch (error) { console.warn(`Leaving test database ${row.datname}: ${error.message}`); }
  }
}

async function runInDisposableDatabase(testFile, name) {
  assert.equal(process.env.KINOLIKE_PG_INTEGRATION, '1', 'isolated PostgreSQL opt-in required');
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(process.env[key], value, `${key} must identify the isolated test server`);
  }
  const database = databaseName(name);
  const runId = database.slice(-24);
  const owner = { marker, database, runId, parentPid: process.pid,
    childPid: null, childState: 'not-started' };
  const admin = new Client({ host: expected.PGHOST, port: Number(expected.PGPORT),
    database: 'postgres', user: expected.PGUSER, password: expected.PGPASSWORD });
  await admin.connect();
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
    await cleanAbandonedDatabases(admin);
    await admin.query(`CREATE DATABASE "${database}"`);
    await commentDatabase(admin, owner);
    if (interrupted) return 130;
    owner.childState = 'starting';
    await commentDatabase(admin, owner);
    child = spawn(process.execPath, [testFile], { stdio: 'inherit', env: {
      ...process.env, PGDATABASE: database, KINOLIKE_DISPOSABLE_TEST: name,
      KINOLIKE_DISPOSABLE_DATABASE: database,
    } });
    const childResult = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    owner.childPid = child.pid;
    owner.childState = 'running';
    await commentDatabase(admin, owner);
    const result = await childResult;
    owner.childState = 'exited';
    await commentDatabase(admin, owner);
    return interrupted ? 130 : (result.code ?? 1);
  } finally {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
    try {
      const removed = await removeOwnedDatabase(admin, database, runId, owner.childState === 'exited' || owner.childState === 'not-started');
      if (!removed) console.warn(`Leaving active or uncertain test database ${database}`);
    } catch (error) { console.warn(`Leaving test database ${database}: ${error.message}`); }
    await admin.end();
  }
}

module.exports = { runInDisposableDatabase, databaseName };
