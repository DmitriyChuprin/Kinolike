const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const test = require('node:test');

function replaceModule(request, exports) {
  const resolved = require.resolve(request);
  const previous = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
  return () => {
    if (previous) require.cache[resolved] = previous;
    else delete require.cache[resolved];
  };
}

function clearModule(request) {
  const resolved = require.resolve(request);
  const previous = require.cache[resolved];
  delete require.cache[resolved];
  return () => {
    if (previous) require.cache[resolved] = previous;
    else delete require.cache[resolved];
  };
}

function route(router, method, path) {
  const layer = router.stack.find((candidate) => candidate.route?.path === path && candidate.route.methods[method]);
  assert.ok(layer, `route ${method.toUpperCase()} ${path} must exist`);
  return layer.route.stack.map((entry) => entry.handle);
}

function invoke(handlers, { params = {}, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = { params, headers, body: {} };
    let statusCode = 200;
    const res = {
      append() { return this; },
      status(code) { statusCode = code; return this; },
      json(payload) { resolve({ statusCode, payload }); return this; },
    };
    let index = 0;
    const next = (error) => {
      if (error) return reject(error);
      const handler = handlers[index++];
      if (!handler) return resolve({ statusCode, payload: undefined });
      Promise.resolve(handler(req, res, next)).catch(reject);
    };
    next();
  });
}

test('TMDB mutations require an authenticated administrator and manual sync rejects a duplicate run', async () => {
  let deleteCalls = 0;
  let syncCalls = 0;
  let releaseSync;
  const syncPending = new Promise((resolve) => { releaseSync = resolve; });
  const rowsForUser = new Map([
    [1, { token_version: 1, is_admin: false, jellyfin_enabled: true }],
    [2, { token_version: 1, is_admin: true, jellyfin_enabled: true }],
  ]);
  const db = {
    async query(sql, params) {
      const user = rowsForUser.get(Number(params?.[0]));
      if (sql.includes('SELECT token_version FROM users')) return { rows: user ? [{ token_version: user.token_version }] : [] };
      if (sql.includes('SELECT id, is_admin, jellyfin_enabled FROM users')) {
        return { rows: user ? [{ id: Number(params[0]), is_admin: user.is_admin, jellyfin_enabled: user.jellyfin_enabled }] : [] };
      }
      if (sql.startsWith('DELETE FROM media_metadata') || sql.startsWith('DELETE FROM tmdb_cache')) {
        deleteCalls += 1;
        return { rows: [] };
      }
      throw new Error(`Unexpected database query: ${sql}`);
    },
  };
  const restores = [
    replaceModule('../db/database', db),
    replaceModule('../services/tmdb', {
      tmdbRequest: async () => ({}),
      getMovieDetails: async (id) => ({ id: Number(id), title: 'Public movie' }),
    }),
    replaceModule('../services/ai', { summarizeReviews: async () => null }),
    replaceModule('../models/reviewSummary', {}),
    replaceModule('../services/kinoapi', {
      titleByTmdb: async () => null,
      creditsByTmdb: async () => null,
      nextEpisode: async () => null,
      episodes: async () => null,
    }),
    replaceModule('../services/tmdbSyncService', {
      getLastSyncTime: async () => null,
      runSync: async () => {
        syncCalls += 1;
        await syncPending;
        return { saved: 1 };
      },
    }),
    clearModule('../middleware/auth'),
    clearModule('../middleware/access'),
    clearModule('../routes/tmdb'),
  ];

  try {
    const router = require('../routes/tmdb');
    const deleteMetadata = route(router, 'delete', '/metadata/:type/:id');
    const runSync = route(router, 'post', '/sync/run');
    const movieDetails = route(router, 'get', '/movie/:id');
    const userToken = jwt.sign({ id: 1, token_version: 1 }, 'dev_secret');
    const adminToken = jwt.sign({ id: 2, token_version: 1 }, 'dev_secret');
    const headers = (token) => token ? { authorization: `Bearer ${token}` } : {};

    for (const [name, token] of [['no token', null], ['invalid token', 'invalid'], ['ordinary user', userToken]]) {
      const response = await invoke(deleteMetadata, { params: { type: 'movie', id: '42' }, headers: headers(token) });
      assert.equal(response.statusCode, name === 'ordinary user' ? 403 : 401, name);
      assert.equal(deleteCalls, 0, `${name} must not delete metadata`);
    }

    const adminDelete = await invoke(deleteMetadata, { params: { type: 'movie', id: '42' }, headers: headers(adminToken) });
    assert.equal(adminDelete.statusCode, 200);
    assert.equal(deleteCalls, 2, 'an administrator reaches both deletion queries');

    for (const [name, token] of [['no token', null], ['invalid token', 'invalid'], ['ordinary user', userToken]]) {
      const response = await invoke(runSync, { headers: headers(token) });
      assert.equal(response.statusCode, name === 'ordinary user' ? 403 : 401, name);
      assert.equal(syncCalls, 0, `${name} must not start a sync`);
    }

    const activeRequest = invoke(runSync, { headers: headers(adminToken) });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(syncCalls, 1);
    const duplicate = await invoke(runSync, { headers: headers(adminToken) });
    assert.equal(duplicate.statusCode, 409);
    assert.equal(syncCalls, 1, 'duplicate manual request must not start another sync');
    releaseSync();
    assert.equal((await activeRequest).statusCode, 200);

    const publicRoute = await invoke(movieDetails, { params: { id: '42' } });
    assert.equal(publicRoute.statusCode, 200, 'public TMDB reads remain public');
    assert.equal(publicRoute.payload.id, 42);
  } finally {
    restores.reverse().forEach((restore) => restore());
  }
});
