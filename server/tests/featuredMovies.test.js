const assert = require('node:assert/strict');
const test = require('node:test');
const { __test } = require('../services/tmdb');
const tmdb = require('../services/tmdb');

const today = new Date('2026-10-11T23:59:59.999Z');
const movie = (id, overrides = {}) => ({
  id, title: `Фильм ${id}`, backdrop_path: `/backdrop-${id}.jpg`, release_date: '2026-08-01',
  popularity: 15, vote_count: 40, vote_average: 7.2, ...overrides,
});

test('featured banner selects distinct recent movies with a usable backdrop', () => {
  const candidates = Array.from({ length: 16 }, (_, index) => movie(index + 1));
  candidates.push(movie(1, { popularity: 999 }));
  candidates.push(movie(99, { backdrop_path: null }));
  candidates.push(movie(100, { release_date: '2023-01-01' }));
  const selected = __test.selectHeroMovies(candidates, { today });
  assert.equal(selected.length, 15);
  assert.equal(new Set(selected.map(item => item.id)).size, selected.length);
  assert(selected.every(item => item.backdrop_path && item.release_date >= '2024-10-11'));
});

test('featured banner progressively relaxes popularity and vote requirements', () => {
  const candidates = Array.from({ length: 12 }, (_, index) => movie(index + 1, {
    popularity: 1, vote_count: 0, release_date: '2026-09-01',
  }));
  const selected = __test.selectHeroMovies(candidates, { today });
  assert.equal(selected.length, 12, 'valid recent TMDB results remain a fallback instead of producing a tiny banner');
});

test('featured banner uses the last successful cache when TMDB is unavailable', async () => {
  const stale = { results: [movie(77)], generatedAt: '2026-10-10T00:00:00.000Z' };
  const result = await tmdb.getFeaturedMovies({
    getCache: async (_endpoint, _params, options) => options?.allowExpired ? stale : null,
    request: async () => { throw new Error('TMDB is down'); },
    saveCache: async () => assert.fail('a failed refresh must not replace the cache'),
    now: () => new Date(today),
  });
  assert.deepEqual(result, stale);
});
