const assert = require('node:assert/strict');
const test = require('node:test');
const { runPass } = require('../services/kinoapiBackfill');

function fixture() {
  const titles = [
    { id: 1, tmdb_id: 550, media_type: 'movie' },
    { id: 2, tmdb_id: 1399, media_type: 'tv' },
    { id: 3, tmdb_id: 551, media_type: 'movie' },
  ];
  let state = { status: 'idle', cursorId: 0, processed: 0, updated: 0, missing: 0 };
  const calls = [];
  const store = {
    load: async () => ({ ...state }),
    save: async next => { state = { ...next }; },
    advance: async (cursorId, processed, updated, missing) => { state = { ...state, cursorId, processed, updated, missing }; },
    pause: async () => { state.status = 'paused'; },
    complete: async () => { state.status = 'complete'; },
  };
  const database = { query: async (sql, [cursor, limit]) => {
    assert.match(sql, /FROM media_metadata/);
    assert.match(sql, /id > \$1/);
    return { rows: titles.filter(row => row.id > cursor).slice(0, limit) };
  } };
  const client = { enabled: () => true, titleByTmdb: async (id, type) => {
    calls.push(`${type}:${id}`);
    return { data: { id: { tmdb: id }, type } };
  } };
  const mapper = { extractTitle: (payload, type, id) => ({ tmdbId: id, type }), persistSnapshot: async () => true };
  return { store, database, client, mapper, calls, state: () => state };
}

test('small pass resumes from a persistent cursor without scanning new titles', async () => {
  const f = fixture();
  const first = await runPass({ ...f, maxItems: 2, batchSize: 1, sleepFn: async () => {} });
  assert.equal(first.status, 'paused');
  assert.equal(first.cursorId, 2);
  assert.deepEqual(f.calls, ['movie:550', 'tv:1399']);
  const second = await runPass({ ...f, maxItems: 2, batchSize: 1, sleepFn: async () => {} });
  assert.equal(second.status, 'complete');
  assert.equal(second.cursorId, 3);
  assert.deepEqual(f.calls, ['movie:550', 'tv:1399', 'movie:551']);
});

test('external pause stops before the next item; rescan explicitly starts again', async () => {
  const f = fixture();
  const client = { ...f.client, titleByTmdb: async (id, type) => {
    const payload = await f.client.titleByTmdb(id, type);
    await f.store.pause();
    return payload;
  } };
  const paused = await runPass({ ...f, client, maxItems: 3, sleepFn: async () => {} });
  assert.equal(paused.status, 'paused');
  assert.equal(paused.cursorId, 1);
  const restarted = await runPass({ ...f, rescan: true, maxItems: 1, sleepFn: async () => {} });
  assert.equal(restarted.cursorId, 1);
  assert.equal(restarted.processed, 1);
});

test('limits and missing key prevent accidental work', async () => {
  const f = fixture();
  await assert.rejects(runPass({ ...f, maxItems: 101 }), /maxItems/);
  await assert.rejects(runPass({ ...f, batchSize: 11 }), /batchSize/);
  await assert.rejects(runPass({ ...f, client: { enabled: () => false } }), /key/);
  assert.deepEqual(f.calls, []);
});
