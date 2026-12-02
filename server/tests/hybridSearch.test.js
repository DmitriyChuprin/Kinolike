const assert = require('node:assert/strict');
const { test } = require('node:test');
const { performance } = require('node:perf_hooks');
const { createCatalogService } = require('../services/catalog');

const movie = (id, title) => ({ id, media_type: 'movie', title, release_date: '2009-11-13' });
const response = results => ({ results, total_pages: 1, total_results: results.length });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

for (const delay of [200, 400, 800, 1500, 3000]) {
  test(`remote literal exact title outranks partial local matches after ${delay}ms`, async () => {
    const service = createCatalogService(async () => {
      await sleep(delay);
      return response([movie(14161, '2012')]);
    }, { searchLocal: async () => [movie(1, 'Canap 2012'), movie(2, 'Bedurulanka 2012')] });
    const result = await service.search({ query: '2012', type: 'movie' });
    assert.equal(result.results[0].id, 14161);
    assert.equal(new Set(result.results.map(item => item.id)).size, result.results.length);
  });
}

test('ordinary and normalized remote literal titles outrank partial local titles', async () => {
  for (const [query, partial, exact] of [
    ['Interstellar', 'Interstellar 2', 'Interstellar'],
    ['Cafe', 'Cafe Society', 'Cafe'],
    ['Матрица', 'Матрица: Перезагрузка', 'Матрица'],
    ['東京', '東京物語', '東京'],
  ]) {
    const service = createCatalogService(async () => {
      await sleep(450);
      return response([movie(2, exact)]);
    }, { searchLocal: async () => [movie(1, partial)] });
    assert.equal((await service.search({ query, type: 'movie' })).results[0].id, 2, query);
  }
});

test('local literal title returns promptly if TMDB is slow', async () => {
  const service = createCatalogService(async () => { await sleep(1000); return response([]); },
    { searchLocal: async () => [movie(1, 'Interstellar')] });
  const start = performance.now();
  assert.equal((await service.search({ query: 'Interstellar', type: 'movie' })).results[0].id, 1);
  assert(performance.now() - start < 900);
});

test('remote error preserves partial local results and explicit criteria', async () => {
  const service = createCatalogService(async () => { throw new Error('TMDB unavailable'); },
    { searchLocal: async () => [movie(1, 'Canap 2012')] });
  assert.deepEqual((await service.search({ query: '2012', type: 'movie' })).results.map(item => item.id), [1]);
  assert.deepEqual((await service.search({ query: '2012', type: 'movie', year: '2010' })).results, []);
});

test('unresponsive TMDB has a bounded wait when local matches are partial', async () => {
  let observedTimeout;
  const service = createCatalogService((_endpoint, _params, options) => {
    observedTimeout = options.timeoutMs;
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  }, { searchLocal: async () => [movie(1, 'Canap 2012')] });
  const start = performance.now();
  assert.deepEqual((await service.search({ query: '2012', type: 'movie' })).results.map(item => item.id), [1]);
  assert.equal(observedTimeout, 3250);
  assert(performance.now() - start < 4200, 'partial local results must not wait for the global TMDB timeout');
});

test('local and remote copies of an exact title are deduplicated', async () => {
  const service = createCatalogService(async () => response([movie(14161, '2012'), movie(2, '2012')]),
    { searchLocal: async () => [movie(14161, '2012'), movie(3, '2012: Sequel')] });
  const result = await service.search({ query: '2012', type: 'movie' });
  assert.deepEqual(result.results.map(item => item.id), [14161, 2, 3]);
});
