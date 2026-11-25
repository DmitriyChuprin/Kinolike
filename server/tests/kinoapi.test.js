const assert = require('node:assert/strict');
const test = require('node:test');

process.env.KINOAPI_API_KEY = 'test-key';
process.env.KINOAPI_TIMEOUT_MS = '500';
const db = require('../db/database');
const rateLimit = require('../services/kinoapiRateLimit');
const kinoapi = require('../services/kinoapi');

function response(status, data, headers = {}) {
  return { ok: status >= 200 && status < 300, status,
    headers: { get: name => headers[name.toLowerCase()] ?? null },
    json: async () => ({ data }) };
}

async function withMocks(run) {
  const oldQuery = db.query;
  const oldReserve = rateLimit.reserveSlot;
  const oldCooldown = rateLimit.cooldownWait;
  const oldDefer = rateLimit.deferFor;
  const cache = new Map();
  db.query = async (sql, params = []) => {
    if (sql.includes('SELECT response FROM kinoapi_cache')) return { rows: cache.has(params[0]) ? [{ response: cache.get(params[0]) }] : [] };
    if (sql.includes('INSERT INTO kinoapi_cache')) { cache.set(params[0], JSON.parse(params[1])); return { rows: [] }; }
    if (sql.includes('DELETE FROM kinoapi_cache')) return { rows: [] };
    throw new Error(`Unexpected query: ${sql}`);
  };
  rateLimit.reserveSlot = async () => 0;
  rateLimit.cooldownWait = async () => 0;
  rateLimit.deferFor = async () => {};
  kinoapi.__test.resetThrottle();
  try { await run(cache); }
  finally {
    db.query = oldQuery;
    rateLimit.reserveSlot = oldReserve;
    rateLimit.cooldownWait = oldCooldown;
    rateLimit.deferFor = oldDefer;
  }
}

test('Bearer, TMDB resolver and ratings contract', () => withMocks(async () => {
  let request;
  const payload = await kinoapi.request('/api/v1/titles/by/tmdb/550?type=movie', {
    fetchImpl: async (url, options) => {
      request = { url, options };
      return response(200, { id: { tmdb: 550 }, ratings: { kinopoisk: { value: 8.7, votes: 100 }, imdb: { value: 8.8, votes: 200 } } });
    },
  });
  assert.equal(payload.data.ratings.kinopoisk.value, 8.7);
  assert.equal(request.options.headers.Authorization, 'Bearer test-key');
  assert.match(request.url, /\/api\/v1\/titles\/by\/tmdb\/550\?type=movie$/);
}));

test('next-episode and existing similar paths use the supplied IDs', () => withMocks(async () => {
  const urls = [];
  const fake = async url => { urls.push(url); return response(200, []); };
  await kinoapi.nextEpisode(226102, { fetchImpl: fake });
  await kinoapi.similar('movie', 550, { fetchImpl: fake });
  assert.match(urls[0], /\/tv\/226102\/next-episode$/);
  assert.match(urls[1], /\/titles\/movie\/550\/similar\?limit=20$/);
}));

test('latest releases use the documented bounded Kino endpoint and daily cache', () => withMocks(async cache => {
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return response(200, [{ id: { tmdb: 1 }, type: 'movie' }]); };
  const first = await kinoapi.latest(60, { fetchImpl });
  const second = await kinoapi.latest(60, { fetchImpl });
  assert.equal(first.data[0].id.tmdb, 1);
  assert.deepEqual(second, first);
  assert.equal(urls.length, 1, 'the second request uses Kino API cache');
  assert.match(urls[0], /\/api\/v1\/titles\/latest\?limit=60$/);
  assert(cache.has(kinoapi.__test.keyFor('/api/v1/titles/latest?limit=60')));
}));

test('catalog uses documented year, popularity, country and pagination parameters with cache', () => withMocks(async () => {
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return response(200, [{ id: { tmdb: 1 }, type: 'movie' }]); };
  const query = { type: 'movie', yearFrom: 2025, yearTo: 2026, country: 'Россия', page: 2, limit: 140 };
  const first = await kinoapi.catalog(query, { fetchImpl });
  const second = await kinoapi.catalog(query, { fetchImpl });
  assert.deepEqual(second, first);
  assert.equal(urls.length, 1);
  const url = new URL(urls[0]);
  assert.equal(url.pathname, '/api/v1/titles');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    type: 'movie', yearFrom: '2025', yearTo: '2026', sort: 'popularity', order: 'desc', page: '2', limit: '100', country: 'Россия',
  });
  assert.throws(() => kinoapi.catalog({ type: 'person' }), /requires movie or tv/);
}));

test('release calendar uses documented date range, type and daily cache', () => withMocks(async () => {
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return response(200, [{ id: { tmdb: 42 }, type: 'tv' }]); };
  const query = { from: '2026-11-26', to: '2027-02-25', type: 'tv', limit: 200 };
  const first = await kinoapi.releaseCalendar(query, { fetchImpl });
  const second = await kinoapi.releaseCalendar(query, { fetchImpl });
  assert.deepEqual(second, first);
  assert.equal(urls.length, 1);
  const url = new URL(urls[0]);
  assert.equal(url.pathname, '/api/v1/releases/calendar');
  assert.deepEqual(Object.fromEntries(url.searchParams), { from: query.from, to: query.to, type: 'tv', limit: '100' });
  assert.throws(() => kinoapi.releaseCalendar({ ...query, type: 'person' }), /optional media type/);
}));

test('release calendar can request mixed movies and series without type', () => withMocks(async () => {
  let url;
  await kinoapi.releaseCalendar({ from: '2026-11-26', to: '2026-12-25', limit: 100 }, {
    fetchImpl: async requested => { url = new URL(requested); return response(200, []); },
  });
  assert.equal(url.searchParams.has('type'), false);
}));

test('credits resolver uses the documented TMDB title path and type', () => withMocks(async () => {
  let url;
  const result = await kinoapi.creditsByTmdb(550, 'movie', {
    fetchImpl: async requested => { url = requested; return response(200, [{ id: 287, profession: 'actor' }]); },
  });
  assert.match(url, /\/titles\/by\/tmdb\/550\/credits\?type=movie$/);
  assert.equal(result.data[0].id, 287);
}));

test('movie and episode markers use the active video duration in milliseconds', () => withMocks(async () => {
  const urls = [];
  const fake = async url => { urls.push(url); return response(200, { introStart: 61, introEnd: 91 }); };
  await kinoapi.skipMarkers({ tmdbId: 550, mediaType: 'movie', duration: 139.25 }, { fetchImpl: fake });
  await kinoapi.skipMarkers({ tmdbId: 1399, mediaType: 'tv', season: 1, episode: 2, duration: 0 }, { fetchImpl: fake });
  assert.match(urls[0], /\/titles\/by\/tmdb\/550\/skip-markers\?type=movie&duration_ms=139250$/);
  assert.match(urls[1], /\/tv\/by\/tmdb\/1399\/seasons\/1\/episodes\/2\/skip-markers$/);
}));

test('401, 403 and 404 degrade without retry', async () => {
  for (const status of [401, 403, 404]) await withMocks(async () => {
    let calls = 0;
    const result = await kinoapi.request(`/api/v1/titles/by/tmdb/${status}?type=movie`, {
      fetchImpl: async () => { calls += 1; return response(status); },
    });
    assert.equal(result, null);
    assert.equal(calls, 1);
  });
});

test('5xx retries once; concurrent identical requests share fetch and cache', () => withMocks(async cache => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return calls === 1 ? response(503) : response(200, { id: { tmdb: 42 } }); };
  const path = '/api/v1/titles/by/tmdb/42?type=movie';
  const [a, b] = await Promise.all([
    kinoapi.request(path, { fetchImpl }), kinoapi.request(path, { fetchImpl }),
  ]);
  assert.deepEqual(a, b);
  assert.equal(calls, 2);
  assert.ok(cache.has(kinoapi.__test.keyFor(path)));
  await kinoapi.request(path, { fetchImpl });
  assert.equal(calls, 2);
}));

test('two 5xx responses return null after the bounded retry', () => withMocks(async () => {
  let calls = 0;
  const result = await kinoapi.request('/api/v1/tv/16/next-episode', {
    fetchImpl: async () => { calls += 1; return response(503); },
  });
  assert.equal(result, null);
  assert.equal(calls, 2);
}));

test('Retry-After parses seconds and HTTP-date', () => {
  assert.equal(kinoapi.__test.retryAfterMs('12', 0), 12000);
  assert.equal(kinoapi.__test.retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('Wed, 21 Oct 2015 07:27:50 GMT')), 10000);
  assert.equal(kinoapi.__test.retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('Wed, 21 Oct 2015 07:28:10 GMT'), 'Wed, 21 Oct 2015 07:27:50 GMT'), 11000);
  assert.equal(kinoapi.__test.retryAfterMs('invalid', 0), 1000);
});

test('HTTP-date 429 is respected before retry', () => withMocks(async () => {
  let calls = 0; let resume = 0; const times = [];
  rateLimit.deferFor = async ms => { resume = Date.now() + ms; };
  rateLimit.cooldownWait = async () => Math.max(0, resume - Date.now());
  const retryDate = new Date(Date.now() + 1400).toUTCString();
  await kinoapi.request('/api/v1/tv/12/next-episode', {
    fetchImpl: async () => { times.push(Date.now()); calls += 1; return calls === 1 ? response(429, null, { 'retry-after': retryDate }) : response(200, {}); },
  });
  assert.equal(calls, 2);
  assert.ok(times[1] >= Date.parse(retryDate));
}));

test('a long Retry-After is stored and not retried early', () => withMocks(async () => {
  let calls = 0; let deferred = 0;
  rateLimit.deferFor = async ms => { deferred = ms; };
  await kinoapi.request('/api/v1/tv/13/next-episode', {
    fetchImpl: async () => { calls += 1; return response(429, null, { 'retry-after': '120' }); },
  });
  assert.equal(calls, 1);
  assert.equal(deferred, 120000);
}));

test('429 waits for permitted retry and does not retry a second 429', () => withMocks(async () => {
  let calls = 0; let deferred = 0;
  let resume = 0;
  rateLimit.deferFor = async ms => { deferred = ms; resume = Date.now() + ms; };
  rateLimit.cooldownWait = async () => Math.max(0, resume - Date.now());
  const started = Date.now();
  const result = await kinoapi.request('/api/v1/tv/10/next-episode', {
    fetchImpl: async () => { calls += 1; return response(429, null, { 'retry-after': '0.12' }); },
  });
  assert.equal(result, null);
  assert.equal(calls, 2);
  assert.equal(deferred, 120);
  assert.ok(Date.now() - started >= 110);
}));

test('waiting for 429 leaves the event loop free for other work', () => withMocks(async () => {
  let resume = 0; let timerRan = false; let calls = 0;
  rateLimit.deferFor = async ms => { resume = Date.now() + ms; };
  rateLimit.cooldownWait = async () => Math.max(0, resume - Date.now());
  setTimeout(() => { timerRan = true; }, 20);
  await kinoapi.request('/api/v1/tv/17/next-episode', {
    fetchImpl: async () => { calls += 1; return calls === 1 ? response(429, null, { 'retry-after': '0.1' }) : response(200, {}); },
  });
  assert.equal(calls, 2);
  assert.equal(timerRan, true);
}));

test('a failed shared limiter skips the optional API request', () => withMocks(async () => {
  rateLimit.reserveSlot = async () => { throw new Error('database unavailable'); };
  let calls = 0;
  const result = await kinoapi.request('/api/v1/tv/11/next-episode', {
    fetchImpl: async () => { calls += 1; return response(200, {}); },
  });
  assert.equal(result, null);
  assert.equal(calls, 0);
}));

test('without an API key the optional client makes no upstream request', async () => {
  const modulePath = require.resolve('../services/kinoapi');
  const originalModule = require.cache[modulePath];
  const originalKey = process.env.KINOAPI_API_KEY;
  try {
    delete process.env.KINOAPI_API_KEY;
    delete require.cache[modulePath];
    const disabled = require('../services/kinoapi');
    assert.equal(disabled.enabled(), false);
    const result = await disabled.request('/api/v1/tv/18/next-episode', {
      fetchImpl: async () => { throw new Error('must not call upstream'); },
    });
    assert.equal(result, null);
  } finally {
    process.env.KINOAPI_API_KEY = originalKey;
    require.cache[modulePath] = originalModule;
  }
});

test('fetch timeout retries once and then degrades', () => withMocks(async () => {
  let calls = 0;
  const started = Date.now();
  const result = await kinoapi.request('/api/v1/tv/14/next-episode', {
    fetchImpl: (_, { signal }) => new Promise((_, reject) => {
      calls += 1;
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }),
  });
  assert.equal(result, null);
  assert.equal(calls, 2);
  assert.ok(Date.now() - started >= 950);
}));

test('cache TTL is passed to PostgreSQL and cleanup deletes only bounded expired cache rows', () => withMocks(async () => {
  const original = db.query;
  let ttl; let cleanupSql;
  db.query = async (sql, params) => {
    if (sql.includes('INSERT INTO kinoapi_cache')) ttl = params[2];
    if (sql.includes('DELETE FROM kinoapi_cache')) cleanupSql = sql;
    return original(sql, params);
  };
  await kinoapi.request('/api/v1/tv/15/next-episode', { ttl: 6 * 3600, fetchImpl: async () => response(200, {}) });
  kinoapi.__test.resetCleanup();
  await kinoapi.__test.cleanExpiredCache();
  assert.equal(ttl, 6 * 3600);
  assert.match(cleanupSql, /FROM kinoapi_cache WHERE expires_at < clock_timestamp\(\) LIMIT 500/);
}));

test('pending markers have short TTL and found markers retain seven days', () => withMocks(async () => {
  const oldQuery = db.query;
  const ttls = [];
  db.query = async (sql, params) => {
    if (sql.includes('INSERT INTO kinoapi_cache')) ttls.push(params[2]);
    return oldQuery(sql, params);
  };
  const pending = async () => ({ ok: true, status: 200, json: async () => ({ data: null, meta: { status: 'pending' } }) });
  const found = async () => ({ ok: true, status: 200, json: async () => ({ data: { introStart: 1, introEnd: 20 }, meta: { status: 'found' } }) });
  await kinoapi.skipMarkers({ tmdbId: 22, mediaType: 'movie', duration: 120 }, { fetchImpl: pending });
  await kinoapi.skipMarkers({ tmdbId: 23, mediaType: 'movie', duration: 120 }, { fetchImpl: found });
  assert.deepEqual(ttls, [60, 7 * 86400]);
  assert.equal(kinoapi.__test.markerTtl({ meta: { status: 'not_found' } }), 6 * 3600);
}));

test('shared PostgreSQL slot query is atomic and bounded for independent workers', async () => {
  const oldQuery = db.query;
  let nextAt = 0;
  const waits = [];
  db.query = async (sql, params) => {
    assert.match(sql, /ON CONFLICT \(cache_key\) DO UPDATE/);
    assert.match(sql, /WHERE kinoapi_cache\.expires_at/);
    const now = Date.now();
    if (nextAt >= now + params[2]) return { rows: [] };
    const start = Math.max(now, nextAt);
    nextAt = start + params[1];
    return { rows: [{ wait_ms: start - now }] };
  };
  try {
    // Both groups represent separate workers using one atomic database row.
    const results = await Promise.all(Array.from({ length: 2 }, () =>
      Promise.all(Array.from({ length: 5 }, () => rateLimit.reserveSlot()))));
    for (const group of results) waits.push(...group);
    assert.equal(waits.filter(wait => wait !== null).length, 10);
    assert.ok(Math.max(...waits) >= 1600);
    assert.equal(rateLimit.INTERVAL_MS, 200);
  } finally { db.query = oldQuery; }
});

test('429 cooldown is shared through the existing PostgreSQL cache table', async () => {
  const oldQuery = db.query;
  const statements = [];
  db.query = async (sql, params) => {
    statements.push({ sql, params });
    return { rows: sql.includes('SELECT GREATEST') ? [{ wait_ms: 1500 }] : [] };
  };
  try {
    await rateLimit.deferFor(3000);
    assert.equal(await rateLimit.cooldownWait(), 1500);
    assert.equal(statements[0].params[0], rateLimit.COOLDOWN_KEY);
    assert.equal(statements[0].params[1], 3000);
    assert.equal(statements[1].params[0], rateLimit.COOLDOWN_KEY);
  } finally { db.query = oldQuery; }
});
