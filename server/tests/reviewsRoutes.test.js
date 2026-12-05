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
    const res = { status(code) { status = code; return this; }, json(value) { resolve({ status, value }); return this; } };
    Promise.resolve(fn({ params, query }, res)).catch(reject);
  });
}

test('flagged review routes normalize both types; disabled flag preserves legacy payload and AI summaries', async () => {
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
  const restores = [
    replaceModule('../services/tmdb', tmdb),
    replaceModule('../services/ai', { summarizeReviews: async (input) => { summaryInput = input; return { summary: 'Summary', sourceCount: 1 }; } }),
    replaceModule('../models/reviewSummary', { find: async () => null, save: async () => ({ summary: 'Summary', source_count: 1, source_language: 'en-US', generated_at: '2024-01-01' }) }),
    clearModule('../routes/tmdb'),
  ];
  try {
    const router = require('../routes/tmdb');
    const movie = handler(router, '/movie/:id/reviews');
    const tv = handler(router, '/tv/:id/reviews');
    const summary = handler(router, '/movie/:id/review-summary');
    delete process.env.REVIEWS_FEED_ENABLED;
    assert.deepEqual((await invoke(movie, { id: '550' })).value, raw);
    process.env.REVIEWS_FEED_ENABLED = 'true';
    const tvResponse = await invoke(tv, { id: '1399' }, { page: '2', language: 'en-US' });
    assert.equal(tvResponse.value.source, 'tmdb');
    assert.equal(tvResponse.value.reviews[0].rating, 8);
    assert.equal(calls[1].type, 'tv');
    assert.deepEqual(calls[1].options, { page: '2', language: 'en-US' });
    const summaryResponse = await invoke(summary, { id: '550' });
    assert.equal(summaryResponse.value.summary, 'Summary');
    assert.equal(summaryInput.reviews, raw.results);
    reviewError = new TypeError('Некорректная страница отзывов');
    assert.equal((await invoke(movie, { id: '550' }, { page: '-1' })).status, 400);
    reviewError = Object.assign(new Error('request timed out'), { name: 'AbortError' });
    assert.equal((await invoke(movie, { id: '550' })).status, 504);
  } finally {
    if (originalFlag === undefined) delete process.env.REVIEWS_FEED_ENABLED;
    else process.env.REVIEWS_FEED_ENABLED = originalFlag;
    restores.reverse().forEach(fn => fn());
  }
});
