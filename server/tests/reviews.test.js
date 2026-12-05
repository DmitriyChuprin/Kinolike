const assert = require('node:assert/strict');
const test = require('node:test');

const stored = new Map();
const calls = [];
let now = Date.now();
let fetchReview = async () => ({ page: 1, total_pages: 1, total_results: 0, results: [] });
const dbId = require.resolve('../db/database');
const fetchId = require.resolve('node-fetch');
const oldDb = require.cache[dbId];
const oldFetch = require.cache[fetchId];
require.cache[dbId] = { id: dbId, filename: dbId, loaded: true, exports: {
  async query(sql, params) {
    if (sql.includes('SELECT response FROM tmdb_cache')) {
      const entry = stored.get(`${params[0]}:${params[1]}`);
      return { rows: entry && entry.expiresAt > now && (!params[2] || entry.expiresAt <= now + params[2] * 3600_000) ? [{ response: entry.value }] : [] };
    }
    if (sql.includes('INSERT INTO tmdb_cache')) {
      assert.match(sql, /INTERVAL '1 hour' \* 24/);
      stored.set(`${params[0]}:${params[1]}`, { value: JSON.parse(params[2]), expiresAt: now + 24 * 3600_000 });
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL in reviews test: ${sql}`);
  },
} };
require.cache[fetchId] = { id: fetchId, filename: fetchId, loaded: true, exports: async (url, options) => {
  const parsed = new URL(url);
  calls.push({ path: parsed.pathname, page: Number(parsed.searchParams.get('page')), language: parsed.searchParams.get('language'), timeout: options.timeout });
  const data = await fetchReview(parsed, options);
  if (data instanceof Error) throw data;
  if (data?.status) return { ok: false, status: data.status, headers: { get: (name) => data.headers?.[name] ?? null } };
  return { ok: true, json: async () => data };
} };
delete require.cache[require.resolve('../services/tmdb')];
const tmdb = require('../services/tmdb');
const { normalizeReviewPage } = require('../services/reviews');

function reset(handler) { stored.clear(); calls.length = 0; now = Date.now(); fetchReview = handler; }
function page(number, items, totalPages = 2) { return { page: number, total_pages: totalPages, total_results: items.length, results: items }; }

test('Russian movie reviews are paginated, deduplicated and cached for 24 hours', async () => {
  reset(async (url) => page(Number(url.searchParams.get('page')), [{ id: 'a', content: 'First' }, { id: 'a', content: 'Duplicate' }, { id: 'b' }]));
  const first = await tmdb.getReviews('movie', 550);
  assert.equal(first.language, 'ru-RU');
  assert.deepEqual(first.results.map(item => item.id), ['a', 'b']);
  assert.equal(calls[0].timeout, 5000);
  const second = await tmdb.getReviews('movie', 550);
  assert.equal(second.results.length, 2);
  assert.equal(calls.length, 1, 'cached page needs no second external request');
  now += 24 * 3600_000 + 1;
  await tmdb.getReviews('movie', 550);
  assert.equal(calls.length, 2, 'expired review cache must refresh');
});

test('legacy perpetual review cache is replaced by a 24-hour entry', async () => {
  reset(async () => page(1, [{ id: 'fresh' }]));
  const crypto = require('crypto');
  const hash = crypto.createHash('md5').update(JSON.stringify({ language: 'ru-RU', page: 1 })).digest('hex');
  stored.set(`/movie/557/reviews:${hash}`, { value: page(1, [{ id: 'old' }]), expiresAt: Date.parse('9999-12-31T23:59:59Z') });
  const result = await tmdb.getReviews('movie', 557);
  assert.equal(result.results[0].id, 'fresh');
  assert.equal(calls.length, 1);
});

test('TV fallback chooses English on page one and keeps the language for later pages', async () => {
  reset(async (url) => url.searchParams.get('language') === 'ru-RU' ? page(1, [])
    : page(Number(url.searchParams.get('page')), [{ id: `en-${url.searchParams.get('page')}` }]));
  const first = await tmdb.getReviews('tv', '1399');
  assert.equal(first.language, 'en-US');
  const second = await tmdb.getReviews('tv', '1399', { page: 2, language: first.language });
  assert.equal(second.language, 'en-US');
  assert.equal(second.results[0].id, 'en-2');
  assert.deepEqual(calls.map(call => `${call.language}:${call.page}`), ['ru-RU:1', 'en-US:1', 'en-US:2']);
});

test('auto language on page two checks cached Russian page one before requesting page two', async () => {
  reset(async (url) => url.searchParams.get('language') === 'ru-RU' ? page(1, []) : page(Number(url.searchParams.get('page')), [{ id: 'English' }]));
  const later = await tmdb.getReviews('movie', 551, { page: 2 });
  assert.equal(later.language, 'en-US');
  assert.deepEqual(calls.map(call => `${call.language}:${call.page}`), ['ru-RU:1', 'en-US:2']);
});

test('pages stay independent; overlapping source IDs are documented for client aggregation', async () => {
  reset(async (url) => page(Number(url.searchParams.get('page')), [
    { id: 'shared' }, { id: `page-${url.searchParams.get('page')}` }, { id: 'shared' },
  ]));
  const first = await tmdb.getReviews('movie', 560, { language: 'en-US' });
  const second = await tmdb.getReviews('movie', 560, { page: 2, language: first.language });
  assert.deepEqual(first.results.map(item => item.id), ['shared', 'page-1']);
  assert.deepEqual(second.results.map(item => item.id), ['shared', 'page-2']);
  assert.deepEqual(calls.map(call => call.page), [1, 2], 'no extra historical-page fetches');
});

test('parallel identical requests share unfinished TMDB work', async () => {
  let release;
  reset(async () => new Promise(resolve => { release = () => resolve(page(1, [{ id: 'one' }])); }));
  const pending = Array.from({ length: 8 }, () => tmdb.getReviews('movie', 552));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  release();
  assert.equal((await Promise.all(pending)).length, 8);
});

test('invalid inputs never reach TMDB', async () => {
  reset(async () => page(1, []));
  for (const [type, id, options] of [
    ['person', 1, {}], ['movie', '../1', {}], ['movie', 0, {}], ['tv', 1, { page: 0 }],
    ['tv', 1, { page: '1abc' }], ['tv', 1, { page: 501 }], ['tv', 1, { language: 'fr-FR' }],
  ]) await assert.rejects(tmdb.getReviews(type, id, options), TypeError);
  assert.equal(calls.length, 0);
});

test('empty data is a valid result, while upstream errors and invalid payloads are not cached', async () => {
  reset(async () => page(1, []));
  const empty = await tmdb.getReviews('movie', 553);
  assert.equal(empty.results.length, 0);
  assert.equal(empty.language, 'en-US');
  reset(async () => ({ status: 503 }));
  await assert.rejects(tmdb.getReviews('movie', 554));
  await assert.rejects(tmdb.getReviews('movie', 554));
  assert.equal(calls.length, 2);
  reset(async () => ({ results: 'bad' }));
  await assert.rejects(tmdb.getReviews('movie', 555));
  assert.equal(stored.size, 0);
  reset(async () => Object.assign(new Error('request timed out'), { name: 'AbortError' }));
  await assert.rejects(tmdb.getReviews('movie', 556), { name: 'AbortError' });
  assert.equal(stored.size, 0);
});

test('TMDB 429 preserves valid Retry-After, applies a bounded cooldown and never caches the error', async () => {
  reset(async () => ({ status: 429, headers: { 'retry-after': '120' } }));
  await assert.rejects(tmdb.getReviews('movie', 558), { status: 429, retryAfter: 120 });
  await assert.rejects(tmdb.getReviews('movie', 558), { status: 429 });
  await assert.rejects(tmdb.getReviews('tv', 559), { status: 429 });
  assert.equal(calls.length, 1, 'later review requests must respect shared cooldown');
  assert.equal(stored.size, 0, '429 must not be cached as an empty page');
});

test('normalization treats HTML as text and rejects unsafe external links', () => {
  const result = normalizeReviewPage({ language: 'en-US', page: 1, total_pages: 1, total_results: 2, results: [
    { id: 'a', author: '<img onerror=alert(1)>', content: '<script>alert(1)</script>', url: 'https://www.themoviedb.org.evil.test/review/a', author_details: {}, created_at: 'bad' },
    { id: 'b', author: 'A', content: 'B', url: 'https://www.themoviedb.org/review/b', author_details: { rating: 0 }, spoiler: true, created_at: '2024-01-02T03:04:05Z' },
  ] });
  assert.equal(result.source, 'tmdb');
  assert.equal(result.reviews[0].rating, null);
  assert.equal(result.reviews[0].spoiler, null);
  assert.equal(result.reviews[0].originalUrl, null);
  assert.equal(result.reviews[0].content, '<script>alert(1)</script>', 'content stays inert JSON text; clients must render text nodes');
  assert.equal(result.reviews[1].rating, 0, 'an explicit zero is distinct from an absent rating');
  assert.equal(result.reviews[1].spoiler, true);
  assert.equal(result.reviews[1].originalUrl, 'https://www.themoviedb.org/review/b');
  assert.ok(result.reviews[1].createdAt.startsWith('2024-01-02'));
  const oversized = normalizeReviewPage({ language: 'ru-RU', page: 1, total_pages: 1, total_results: 1, results: [{ id: 'x'.repeat(300), author: 'a'.repeat(300), content: 'c'.repeat(30000) }] });
  assert.equal(oversized.reviews[0].sourceId.length, 128);
  assert.equal(oversized.reviews[0].author.length, 160);
  assert.equal(oversized.reviews[0].content.length, 20000);
});

test.after(() => {
  if (oldDb) require.cache[dbId] = oldDb; else delete require.cache[dbId];
  if (oldFetch) require.cache[fetchId] = oldFetch; else delete require.cache[fetchId];
  delete require.cache[require.resolve('../services/tmdb')];
});
