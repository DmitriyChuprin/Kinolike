const test = require('node:test');
const assert = require('node:assert/strict');
const cache = require('../services/recommendationIntentCache');
const { mapWithConcurrency } = require('../services/personSearch');
const { searchQueryOnly, fallback_parse, parse_user_request } = require('../services/aiSearch');
const tmdb = require('../services/tmdb');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('cancelled recommendation waiter stops without cancelling the shared intent parse', async () => {
  cache.clearForTests();
  let calls = 0;
  const controller = new AbortController();
  const shared = cache.getOrParse('same query', async () => { calls += 1; await sleep(20); return { ok: true }; });
  const cancelled = cache.getOrParse('same query', async () => { calls += 1; return { wrong: true }; }, { signal: controller.signal });
  controller.abort(new Error('client disconnected'));
  await assert.rejects(cancelled, /client disconnected/);
  assert.deepEqual(await shared, { ok: true });
  assert.equal(calls, 1);
});

test('intent cache reuses successful parses and never caches errors', async () => {
  cache.clearForTests();
  let calls = 0;
  const parse = async () => ({ version: ++calls });
  assert.equal((await cache.getOrParse('  Light   Comedy ', parse)).version, 1);
  assert.equal((await cache.getOrParse('light comedy', parse)).version, 1);
  await assert.rejects(cache.getOrParse('bad', async () => { throw new Error('bad AI'); }), /bad AI/);
  await assert.rejects(cache.getOrParse('bad', async () => { throw new Error('bad AI again'); }), /bad AI again/);
});

test('bounded worker queue honours concurrency and stops before queued work after abort', async () => {
  const controller = new AbortController(); let active = 0; let peak = 0; const started = [];
  const work = mapWithConcurrency([1, 2, 3, 4, 5], 2, async (id) => {
    active += 1; peak = Math.max(peak, active); started.push(id);
    if (id === 1) controller.abort(new Error('deadline'));
    await sleep(5); active -= 1; return id;
  }, { signal: controller.signal });
  await assert.rejects(work, /deadline/);
  assert(peak <= 2); assert(started.length <= 2);
});

test('partial TMDB response returns only hard-verified IDs and reports warning', async () => {
  cache.clearForTests();
  const originals = { discoverMovies: tmdb.discoverMovies, getMovieDetails: tmdb.getMovieDetails };
  tmdb.discoverMovies = async () => ({ results: [{ id: 1 }, { id: 2 }] });
  tmdb.getMovieDetails = async (id) => {
    if (id === 2) throw new Error('upstream failed');
    return { id, title: 'Verified', release_date: '2025-01-01', genres: [{ id: 35 }], credits: { crew: [], cast: [] }, keywords: { keywords: [] }, vote_average: 7, vote_count: 100, popularity: 1 };
  };
  try {
    const result = await searchQueryOnly('комедия', { filters: { content_type: 'movie', genres: ['35'], year_from: 2025, year_to: 2025 } });
    assert.equal(result.partial, true); assert.equal(result.recommendations.length, 1); assert.equal(result.recommendations[0].tmdb_id, 1);
  } finally { Object.assign(tmdb, originals); }
});

test('request cancellation aborts the recommendation pipeline before detail work continues', async () => {
  cache.clearForTests();
  const originals = { discoverMovies: tmdb.discoverMovies, getMovieDetails: tmdb.getMovieDetails };
  const controller = new AbortController(); let details = 0;
  tmdb.discoverMovies = async () => ({ results: [{ id: 1 }, { id: 2 }, { id: 3 }] });
  tmdb.getMovieDetails = async (_id, options) => {
    details += 1;
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
  };
  setTimeout(() => controller.abort(new Error('deadline reached')), 5);
  try {
    await assert.rejects(searchQueryOnly('комедия', { signal: controller.signal, filters: { content_type: 'movie' } }), /deadline reached/);
    assert(details <= 4);
  } finally { Object.assign(tmdb, originals); }
});

test('fallback parser remains safe when no AI client is available', async () => {
  const parsed = await parse_user_request('Лёгкая романтическая комедия');
  assert.deepEqual(parsed.genres.sort(), fallback_parse('Лёгкая романтическая комедия').genres.sort());
});
