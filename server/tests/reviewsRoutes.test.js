const assert = require('node:assert/strict');
const test = require('node:test');

function replaceModule(request, exports) {
  const resolved = require.resolve(request);
  const previous = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
  return () => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; };
}
function clearModule(request) {
  const resolved = require.resolve(request);
  const previous = require.cache[resolved];
  delete require.cache[resolved];
  return () => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; };
}
function handler(router, path) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods.get);
  assert.ok(layer, path);
  return layer.route.stack[0].handle;
}
function invoke(fn, params, query = {}) {
  return new Promise((resolve, reject) => {
    let status = 200;
    const headers = {};
    const res = { status(code) { status = code; return this; }, set(key, value) { headers[key] = value; return this; }, json(value) { resolve({ status, value, headers }); return this; } };
    Promise.resolve(fn({ params, query }, res)).catch(reject);
  });
}

test('flagged review routes normalize both types; disabled flag hides both feeds but preserves AI summaries', async () => {
  const originalFlag = process.env.REVIEWS_FEED_ENABLED;
  const calls = [];
  const raw = { language: 'en-US', page: 1, total_pages: 1, total_results: 1, results: [{ id: 'r1', author: 'Viewer', content: 'Good', author_details: { rating: 8 }, url: 'https://www.themoviedb.org/review/r1' }] };
  let reviewError = null;
  const tmdb = {
    tmdbRequest: async () => ({}),
    getMovieDetails: async () => ({ title: 'Movie', release_date: '2024-01-01' }),
    getTvDetails: async () => ({ name: 'TV', first_air_date: '2024-01-01' }),
    getReviews: async (type, id, options) => {
      calls.push({ type, id, options });
      if (reviewError) throw reviewError;
      return raw;
    },
  };
  let summaryInput;
  let summaryResult = { summary: 'Summary', sourceCount: 1 };
  const restores = [
    replaceModule('../services/tmdb', tmdb),
    replaceModule('../services/ai', { summarizeReviews: async (input) => { summaryInput = input; return summaryResult; } }),
    replaceModule('../models/reviewSummary', { find: async () => null, save: async () => ({ summary: 'Summary', source_count: 1, source_language: 'en-US', generated_at: '2024-01-01' }) }),
    clearModule('../routes/tmdb'),
  ];
  try {
    const router = require('../routes/tmdb');
    const movie = handler(router, '/movie/:id/reviews');
    const tv = handler(router, '/tv/:id/reviews');
    const status = handler(router, '/reviews-feed/status');
    const summary = handler(router, '/movie/:id/review-summary');
    delete process.env.REVIEWS_FEED_ENABLED;
    assert.deepEqual((await invoke(status, {})).value, { enabled: false });
    for (const route of [movie, tv]) {
      const response = await invoke(route, { id: '550' });
      assert.equal(response.status, 404);
      assert.equal(response.headers['Cache-Control'], 'no-store');
      assert.equal(JSON.stringify(response.value).includes('Good'), false);
    }
    assert.equal(calls.length, 0, 'disabled feed must not read TMDB or its cache');
    process.env.REVIEWS_FEED_ENABLED = 'false';
    assert.equal((await invoke(movie, { id: '550' })).status, 404);
    assert.equal(calls.length, 0);
    const summaryResponse = await invoke(summary, { id: '550' });
    assert.equal(summaryResponse.value.summary, 'Summary');
    assert.equal(JSON.stringify(summaryResponse.value).includes('Good'), false);
    assert.equal(summaryInput.reviews, raw.results);
    summaryResult = { summary: null, sourceCount: 0, reviews: raw.results };
    const emptySummary = await invoke(summary, { id: '550' });
    assert.equal(emptySummary.value.summary, null);
    assert.equal(JSON.stringify(emptySummary.value).includes('Good'), false, 'summary route must whitelist fields');
    summaryResult = { summary: 'Summary', sourceCount: 1 };
    process.env.REVIEWS_FEED_ENABLED = 'true';
    assert.deepEqual((await invoke(status, {})).value, { enabled: true });
    const movieResponse = await invoke(movie, { id: '550' });
    assert.equal(movieResponse.value.source, 'tmdb');
    const tvResponse = await invoke(tv, { id: '1399' }, { page: '2', language: 'en-US' });
    assert.equal(tvResponse.value.source, 'tmdb');
    assert.equal(tvResponse.value.reviews[0].rating, 8);
    assert.equal(calls.at(-1).type, 'tv');
    assert.deepEqual(calls.at(-1).options, { page: '2', language: 'en-US' });
    reviewError = new TypeError('Некорректная страница отзывов');
    assert.equal((await invoke(movie, { id: '550' }, { page: '-1' })).status, 400);
    reviewError = Object.assign(new Error('request timed out'), { name: 'AbortError' });
    assert.equal((await invoke(movie, { id: '550' })).status, 504);
    reviewError = Object.assign(new Error('TMDB API ошибка: 429'), { status: 429, retryAfter: 12 });
    const limited = await invoke(tv, { id: '1399' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['Retry-After'], '12');
    assert.equal(JSON.stringify(limited.value).includes('API ошибка'), false);
  } finally {
    if (originalFlag === undefined) delete process.env.REVIEWS_FEED_ENABLED;
    else process.env.REVIEWS_FEED_ENABLED = originalFlag;
    restores.reverse().forEach(fn => fn());
  }
});
