const assert = require('node:assert/strict');
const test = require('node:test');

process.env.KINOAPI_API_KEY = 'test-key';
const db = require('../db/database');
const kinoapi = require('../services/kinoapi');

test('Kino API uses documented Bearer auth and maps a TMDB ID endpoint', async () => {
  const originalQuery = db.query;
  db.query = async (sql) => (/SELECT/.test(sql) ? { rows: [] } : { rows: [] });
  kinoapi.__test.resetThrottle();
  let request;
  const payload = await kinoapi.request('/api/v1/titles/by/tmdb/550?type=movie', {
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ data: { id: { tmdb: 550 } } }) };
    },
  });
  db.query = originalQuery;
  assert.equal(payload.data.id.tmdb, 550);
  assert.equal(request.options.headers.Authorization, 'Bearer test-key');
  assert.match(request.url, /\/api\/v1\/titles\/by\/tmdb\/550\?type=movie$/);
});

test('Kino API treats an absent title as optional enrichment', async () => {
  const originalQuery = db.query;
  db.query = async () => ({ rows: [] });
  kinoapi.__test.resetThrottle();
  const payload = await kinoapi.request('/api/v1/titles/by/tmdb/999?type=movie', {
    fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null } }),
  });
  db.query = originalQuery;
  assert.equal(payload, null);
});
