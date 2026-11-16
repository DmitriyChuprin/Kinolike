const assert = require('assert');
const test = require('node:test');

test('TMDB request with maxRetries=0 still performs one initial request', async () => {
  const tmdbPath = require.resolve('../services/tmdb');
  const dbPath = require.resolve('../db/database');
  const fetchPath = require.resolve('node-fetch');
  const oldTmdb = require.cache[tmdbPath];
  const oldDb = require.cache[dbPath];
  const oldFetch = require.cache[fetchPath];
  let calls = 0;
  try {
    require.cache[dbPath] = { exports: { query: async () => ({ rows: [] }) } };
    require.cache[fetchPath] = { exports: async () => {
      calls += 1;
      return { ok: true, json: async () => ({ results: [{ id: 1 }] }) };
    } };
    delete require.cache[tmdbPath];
    const tmdb = require('../services/tmdb');
    const result = await tmdb.tmdbRequest('/test/no-retry', {}, { maxRetries: 0, timeoutMs: 1_000 });
    assert.deepStrictEqual(result, { results: [{ id: 1 }] });
    assert.strictEqual(calls, 1);
  } finally {
    if (oldTmdb) require.cache[tmdbPath] = oldTmdb; else delete require.cache[tmdbPath];
    if (oldDb) require.cache[dbPath] = oldDb; else delete require.cache[dbPath];
    if (oldFetch) require.cache[fetchPath] = oldFetch; else delete require.cache[fetchPath];
  }
});

test('TMDB network error redacts an API key before it can reach a caller', () => {
  const { __test } = require('../services/tmdb');
  const error = __test.safeTmdbError(new Error('request failed https://example.test/?api_key=secret-value&language=ru'));
  assert.match(error.message, /api_key=\*\*\*/);
  assert.doesNotMatch(error.message, /secret-value/);
});
