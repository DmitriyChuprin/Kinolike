// Opt-in destructive-safety check against the disposable PostgreSQL instance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { Client } = require('pg');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};
assert.equal(process.env.KINOLIKE_PG_INTEGRATION, '1');
for (const [key, value] of Object.entries(expected)) assert.equal(process.env[key], value);

const helper = path.join(__dirname, 'disposableDatabase.js');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kl149-db-safety-'));
const childFile = path.join(work, 'child.cjs');
const supervisorFile = path.join(work, 'supervisor.cjs');
fs.writeFileSync(childFile, `
const fs = require('node:fs');
const { Client } = require(${JSON.stringify(require.resolve('pg'))});
(async () => {
  if (process.env.CHILD_MODE === 'fail') process.exit(17);
  if (!['wait', 'wait-idle'].includes(process.env.CHILD_MODE)) process.exit(0);
  if (process.env.CHILD_MODE === 'wait') {
    const db = new Client();
    await db.connect();
    await db.query('SELECT 1');
  }
  fs.writeFileSync(process.env.READY_FILE, JSON.stringify({
    pid: process.pid, database: process.env.PGDATABASE }));
  setInterval(() => {}, 1000);
})().catch(error => { console.error(error); process.exitCode = 1; });
`);
fs.writeFileSync(supervisorFile, `
const { runInDisposableDatabase } = require(${JSON.stringify(helper)});
runInDisposableDatabase(${JSON.stringify(childFile)}, 'safety')
  .then(code => { process.exitCode = code; })
  .catch(error => { console.error(error); process.exitCode = 1; });
`);

function supervisor(mode, readyFile) {
  const child = spawn(process.execPath, [supervisorFile], {
    env: { ...process.env, CHILD_MODE: mode, READY_FILE: readyFile || '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const done = new Promise(resolve => child.once('exit', (code, signal) =>
    resolve({ code, signal, output })));
  return { child, done };
}

async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}

async function main() {
  const connection = { host: expected.PGHOST, port: Number(expected.PGPORT),
    user: expected.PGUSER, password: expected.PGPASSWORD };
  const admin = new Client({ ...connection, database: 'postgres' });
  await admin.connect();
  const foreign = `kltest_foreign_${randomBytes(12).toString('hex')}`;
  const activeRunId = randomBytes(12).toString('hex');
  const activeOwned = `kltest_active_${activeRunId}`;
  let createdForeign = false;
  let foreignConnection;
  let activeConnection;
  let orphanPid;
  try {
    await admin.query(`CREATE DATABASE "${foreign}"`);
    createdForeign = true;
    foreignConnection = new Client({ ...connection, database: foreign });
    await foreignConnection.connect();
    await foreignConnection.query('CREATE TABLE foreign_marker(id int PRIMARY KEY)');
    await foreignConnection.query('INSERT INTO foreign_marker VALUES (42)');
    await admin.query(`CREATE DATABASE "${activeOwned}"`);
    await admin.query(`COMMENT ON DATABASE "${activeOwned}" IS '${JSON.stringify({
      marker: 'kinolike-disposable-v2', database: activeOwned, runId: activeRunId,
      parentPid: 99999999, childPid: null, childState: 'exited',
    })}'`);
    activeConnection = new Client({ ...connection, database: activeOwned });
    await activeConnection.connect();

    for (const mode of ['ok', 'fail']) {
      const { done } = supervisor(mode);
      const result = await done;
      assert.equal(result.code, mode === 'ok' ? 0 : 17, result.output);
    }
    const parallel = await Promise.all([supervisor('ok').done, supervisor('ok').done]);
    assert(parallel.every(result => result.code === 0), JSON.stringify(parallel));
    assert.equal((await foreignConnection.query('SELECT id FROM foreign_marker')).rows[0].id, 42);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [activeOwned])).rowCount, 1,
      'an active database with a valid marker must not be dropped');
    await activeConnection.end();
    activeConnection = null;
    assert.equal((await supervisor('ok').done).code, 0);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [activeOwned])).rowCount, 0,
      'inactive confirmed test database should be reclaimed');

    const sigtermReady = path.join(work, 'sigterm.json');
    const sigterm = supervisor('wait', sigtermReady);
    await until(() => fs.existsSync(sigtermReady), 'SIGTERM child ready');
    const sigtermDatabase = JSON.parse(fs.readFileSync(sigtermReady)).database;
    sigterm.child.kill('SIGTERM');
    assert.equal((await sigterm.done).code, 130);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [sigtermDatabase])).rowCount, 0);

    const sigkillReady = path.join(work, 'sigkill.json');
    const sigkill = supervisor('wait', sigkillReady);
    await until(() => fs.existsSync(sigkillReady), 'SIGKILL child ready');
    const orphan = JSON.parse(fs.readFileSync(sigkillReady));
    orphanPid = orphan.pid;
    sigkill.child.kill('SIGKILL');
    await sigkill.done;
    assert.equal((await supervisor('ok').done).code, 0);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [orphan.database])).rowCount, 1,
      'living orphan child must retain its database');
    process.kill(orphanPid, 'SIGTERM');
    await until(async () => (await admin.query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=$1',
      [orphan.database])).rows[0].count === 0, 'orphan disconnected');
    assert.equal((await supervisor('ok').done).code, 0);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [orphan.database])).rowCount, 0,
      'confirmed abandoned database must be reclaimed');
    const idleReady = path.join(work, 'idle.json');
    const idle = supervisor('wait-idle', idleReady);
    await until(() => fs.existsSync(idleReady), 'idle child ready');
    const idleOrphan = JSON.parse(fs.readFileSync(idleReady));
    orphanPid = idleOrphan.pid;
    idle.child.kill('SIGKILL');
    await idle.done;
    assert.equal((await supervisor('ok').done).code, 0);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [idleOrphan.database])).rowCount, 1,
      'living child without a database connection must still retain its database');
    process.kill(orphanPid, 'SIGTERM');
    await until(() => {
      try { return fs.readFileSync(`/proc/${orphanPid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z'); }
      catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    }, 'idle orphan exited');
    assert.equal((await supervisor('ok').done).code, 0);
    assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [idleOrphan.database])).rowCount, 0);
    assert.equal((await foreignConnection.query('SELECT id FROM foreign_marker')).rows[0].id, 42);
    console.log('PASS disposable database ownership, cleanup, concurrency, SIGTERM and SIGKILL');
  } finally {
    if (orphanPid) { try { process.kill(orphanPid, 'SIGTERM'); } catch { /* already stopped */ } }
    if (activeConnection) await activeConnection.end();
    if (foreignConnection) await foreignConnection.end();
    if (createdForeign) await admin.query(`DROP DATABASE "${foreign}"`);
    await admin.end();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
