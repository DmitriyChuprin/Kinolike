const assert = require('node:assert/strict');
const test = require('node:test');
const { fromKino, getDynamicHero, selectDynamicHero, visibleForUser } = require('../services/dynamicHero');

const NOW = new Date('2026-11-24T10:00:00Z');
function kino(id, type = 'movie', country = 'США', overrides = {}) {
  return {
    id: { tmdb: id }, type, title: { ru: `${type === 'tv' ? 'Сериал' : 'Фильм'} ${id}`, original: `Title ${id}` },
    description: { ru: `Описание ${id}` }, release: { date: '2026-10-20' }, genres: ['Драма'], countries: [country],
    images: { backdrop: `https://image.tmdb.org/t/p/original/backdrop-${id}.jpg`, poster: `https://image.tmdb.org/t/p/original/poster-${id}.jpg` },
    ratings: { tmdb: { value: 7.4, votes: 180 } }, ...overrides,
  };
}

test('documented Kino catalog produces a distinct daily movie/TV and Russian/international pool', async () => {
  let saved;
  const catalogCalls = [];
  const titles = [kino(1), kino(2, 'tv'), kino(3, 'movie', 'Россия'), kino(4, 'tv', 'Россия'),
    kino(5), kino(6), kino(7), kino(8), kino(1),
    kino(9, 'movie', 'США', { images: { poster: 'https://image.tmdb.org/t/p/original/portrait.jpg' } }),
    kino(10, 'movie', 'США', { release: { date: '2027-01-01' } })];
  const result = await getDynamicHero({ catalog: async params => { catalogCalls.push(params); return { data: params.type === 'tv' ? titles.filter(item => item.type === 'tv') : titles.filter(item => item.type === 'movie') }; },
    getCache: async () => null, saveCache: async (_endpoint, _params, response, ttl) => { saved = response; assert.equal(ttl, 24); },
    request: async () => { throw new Error('TMDB detail unavailable'); }, getFeatured: async () => assert.fail('Kino has enough candidates'),
    now: () => new Date(NOW) });
  assert.equal(catalogCalls.length, 3);
  assert.deepEqual(catalogCalls.map(call => [call.type, call.country || '']), [['movie', ''], ['tv', ''], ['movie', 'Россия']]);
  assert(catalogCalls.every(call => call.yearFrom === 2025 && call.yearTo === 2026));
  assert.equal(result.results.length, 8);
  assert.deepEqual(result, saved);
  const visible = selectDynamicHero(result.results, { today: NOW, limit: 7 });
  assert.equal(visible.length, 7);
  assert.equal(new Set(visible.map(item => `${item.media_type}:${item.id}`)).size, 7);
  assert(visible.some(item => item.media_type === 'movie'));
  assert(visible.some(item => item.media_type === 'tv'));
  assert(visible.some(item => item._hero_country === 'ru'));
  assert(visible.some(item => item._hero_country === 'other'));
  assert(visible.every(item => item.backdrop_path?.startsWith('/backdrop-')));
  assert(!visible.some(item => item.id === 9 || item.id === 10));
});

test('TMDB fills missing Kino artwork and metadata without replacing Kino identity', async () => {
  const titles = Array.from({ length: 5 }, (_, index) => kino(index + 20, 'movie', 'Россия', {
    images: {}, description: {}, genres: [], ratings: {},
  }));
  const calls = [];
  const result = await getDynamicHero({ catalog: async params => ({ data: params.country ? titles : [] }), getCache: async () => null,
    saveCache: async () => {}, getFeatured: async () => assert.fail('five enriched Kino titles suffice'),
    request: async (path, _params, options) => {
      calls.push({ path, options });
      return { backdrop_path: `/wide-${path.split('/').at(-1)}.jpg`, overview: 'TMDB описание', genres: [{ name: 'Драма' }], vote_average: 7.8, vote_count: 100 };
    }, now: () => new Date(NOW) });
  assert.equal(result.results.length, 5);
  assert(result.results.every(item => item._hero_source === 'kino' && item.backdrop_path && item.overview === 'TMDB описание'));
  assert.equal(calls.length, 5);
  assert(calls.every(call => call.options.timeoutMs === 3500 && call.options.maxRetries === 0));
});

test('last good daily collection survives Kino and TMDB outages after TMDB is tried', async () => {
  const stale = { results: [77, 78, 79, 80, 81].map(id => fromKino(kino(id))), generatedAt: '2026-11-23T00:00:00Z' };
  let tmdbCalls = 0;
  const result = await getDynamicHero({ catalog: async () => { throw new Error('Kino unavailable'); },
    getCache: async (_endpoint, _params, options) => options?.allowExpired ? stale : null,
    saveCache: async () => assert.fail('outage must not overwrite the last good collection'),
    request: async () => { tmdbCalls++; throw new Error('TMDB unavailable'); },
    getFeatured: async () => { tmdbCalls++; throw new Error('TMDB unavailable'); }, now: () => new Date(NOW) });
  assert.equal(tmdbCalls, 2);
  assert.deepEqual(result, stale);
});

test('TMDB fallback keeps both movies and series when Kino has no data', async () => {
  const movie = id => ({ id, media_type: 'movie', title: `Фильм ${id}`, release_date: '2026-10-20', backdrop_path: `/movie-${id}.jpg` });
  const tv = { id: 41, name: 'Сериал 41', first_air_date: '2026-10-20', backdrop_path: '/tv-41.jpg' };
  const result = await getDynamicHero({ catalog: async () => null, getCache: async () => null, saveCache: async () => {},
    getFeatured: async () => ({ results: [movie(30), movie(31), movie(32), movie(33), movie(34)] }),
    request: async path => { assert.equal(path, '/discover/tv'); return { results: [tv] }; }, now: () => new Date(NOW) });
  assert.equal(result.results.length, 6);
  assert(result.results.some(item => item.media_type === 'tv'));
});

test('future-only and empty Kino HTTP 200 responses switch to TMDB without unnecessary detail requests', async () => {
  const movie = id => ({ id, title: `Фильм ${id}`, release_date: '2026-10-20', backdrop_path: `/movie-${id}.jpg` });
  for (const data of [[kino(90, 'movie', 'США', { release: { date: '2028-01-01' } })], []]) {
    let writes = 0;
    let detailCalls = 0;
    const result = await getDynamicHero({ catalog: async () => ({ data }), getCache: async () => null,
      saveCache: async () => { writes++; }, getFeatured: async () => ({ results: [30, 31, 32, 33, 34].map(movie) }),
      request: async path => { if (path !== '/discover/tv') detailCalls++; return { results: [{ id: 41, name: 'Сериал 41', first_air_date: '2026-10-20', backdrop_path: '/tv-41.jpg' }] }; },
      now: () => new Date(NOW) });
    assert.equal(detailCalls, 0);
    assert.equal(writes, 1, 'only the complete fallback is cached');
    assert.equal(result.results.length, 6);
    assert(!result.results.some(item => item.id === 90));
  }
});

test('both APIs unavailable and no saved collection do not write an empty cache', async () => {
  let writes = 0;
  await assert.rejects(getDynamicHero({ catalog: async () => null, getCache: async () => null,
    saveCache: async () => { writes++; }, getFeatured: async () => null, request: async () => null,
    now: () => new Date(NOW) }), /No complete featured collection/);
  assert.equal(writes, 0);
});

test('fresh cache is reused only when it has at least five released unique titles', async () => {
  const good = { results: [1, 2, 3, 4, 5].map(id => fromKino(kino(id))), generatedAt: NOW.toISOString() };
  const result = await getDynamicHero({ catalog: async () => assert.fail('fresh cache avoids external requests'),
    getCache: async () => good, saveCache: async () => assert.fail('cache hit must not be rewritten'), now: () => new Date(NOW) });
  assert.equal(result.results.length, 5);
  const future = { results: [fromKino(kino(10, 'movie', 'США', { release: { date: '2028-01-01' } }))] };
  const fallback = await getDynamicHero({ catalog: async () => null,
    getCache: async (_endpoint, _params, options) => options?.allowExpired ? good : future,
    saveCache: async () => {}, getFeatured: async () => ({ results: [] }), request: async () => ({ results: [] }),
    now: () => new Date(NOW) });
  assert.equal(fallback.results.length, 5);
  assert(!fallback.results.some(item => item.id === 10));
});

test('watched filtering is scoped by media type and the supplied user rows', () => {
  const pool = [kino(50), kino(50, 'tv'), kino(51), kino(52, 'tv'), kino(53), kino(54), kino(55), kino(56)]
    .map(fromKino);
  const firstUser = visibleForUser(pool, [{ media_type: 'movie', tmdb_id: 50 }, { media_type: 'tv', tmdb_id: 52 }], NOW);
  const secondUser = visibleForUser(pool, [{ media_type: 'movie', tmdb_id: 51 }], NOW);
  assert(!firstUser.some(item => item.media_type === 'movie' && item.id === 50));
  assert(!firstUser.some(item => item.media_type === 'tv' && item.id === 52));
  assert(firstUser.some(item => item.media_type === 'tv' && item.id === 50), 'movie completion does not hide the series with the same ID');
  assert(secondUser.some(item => item.media_type === 'movie' && item.id === 50));
  assert(!secondUser.some(item => item.media_type === 'movie' && item.id === 51));
});
