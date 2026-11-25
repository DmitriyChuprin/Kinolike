const assert = require('node:assert/strict');
const test = require('node:test');
const { buildPremiereSection, select, visibleForUser, fromKinoPremiere } = require('../services/premieres');

const NOW = new Date('2026-11-25T12:00:00Z');
const options = overrides => ({
  now: () => new Date(NOW), catalog: async () => ({ data: [] }), calendar: async () => ({ data: [] }),
  request: async () => ({ results: [] }), russianNew: async () => ({ results: [] }),
  getCache: async () => null, saveCache: async () => {}, ...overrides,
});
function kino(id, type = 'movie', date = '2026-11-20', place = 'США') {
  return { id: { tmdb: id }, type, title: { ru: `Название ${id}` }, release: { date },
    images: { poster: `/poster-${id}.jpg` }, countries: [place], ratings: { tmdb: { value: 7.8, votes: 100 } } };
}
function tmdb(id, type = 'movie', date = '2026-11-20') {
  return { id, media_type: type, [type === 'movie' ? 'title' : 'name']: `Название ${id}`,
    [type === 'movie' ? 'release_date' : 'first_air_date']: date, poster_path: `/poster-${id}.jpg`, original_language: 'en' };
}

test('released movies, series and Russian titles are classified with real dates', async () => {
  const records = [kino(1, 'movie'), kino(2, 'tv'), kino(3, 'movie', '2026-11-20', 'Россия'),
    kino(4, 'movie', '2026-12-01'), kino(5, 'movie', 'not-a-date')];
  const catalog = async () => ({ data: records });
  const movie = await buildPremiereSection('movies', options({ catalog }));
  const series = await buildPremiereSection('series', options({ catalog }));
  const russian = await buildPremiereSection('russian', options({ catalog }));
  assert.deepEqual(movie.items.map(item => item.id), [1, 3]);
  assert.deepEqual(series.items.map(item => item.id), [2]);
  assert.deepEqual(russian.items.map(item => item.id), [3]);
  assert(movie.items.every(item => item._premiere_source === 'kino'));
});

test('future calendar excludes today, past, invalid dates and duplicates', async () => {
  const records = [kino(1, 'movie', '2026-11-25'), kino(2, 'movie', '2026-11-26'),
    kino(2, 'movie', '2026-11-26'), kino(3, 'tv', '2026-12-05'),
    kino(4, 'tv', '2026-11-24'), kino(5, 'tv', '2027-07-01')];
  const ranges = [];
  const result = await buildPremiereSection('upcoming', options({ calendar: async query => { ranges.push(query); return { data: records }; } }));
  assert.deepEqual(result.items.map(item => item.id), [2, 3]);
  assert.deepEqual(ranges.map(query => [query.from, query.to]), [
    ['2026-11-26', '2026-12-25'], ['2026-12-26', '2027-01-25'], ['2027-01-26', '2027-02-25'],
  ]);
  assert(ranges.every(query => query.type === undefined));
});

test('calendar samples multiple dates and preserves a series among many films', () => {
  const firstDay = Array.from({ length: 100 }, (_, index) => fromKinoPremiere(kino(index + 10, 'movie', '2026-11-26')));
  const result = select([...firstDay, fromKinoPremiere(kino(100, 'tv', '2026-12-26')),
    fromKinoPremiere(kino(200, 'movie', '2027-01-26'))], 'upcoming', NOW);
  assert.equal(result.length, 80);
  assert.deepEqual(new Set(result.map(item => item.media_type)), new Set(['movie', 'tv']));
  assert.deepEqual(new Set(result.map(item => item.release_date || item.first_air_date)),
    new Set(['2026-11-26', '2026-12-26', '2027-01-26']));
});

test('calendar month windows stay contiguous across short months', async () => {
  const ranges = [];
  await buildPremiereSection('upcoming', options({ now: () => new Date('2027-01-31T12:00:00Z'),
    calendar: async query => { ranges.push([query.from, query.to]); return { data: [] }; } }));
  assert.deepEqual(ranges.slice(0, 3), [
    ['2027-02-01', '2027-02-28'], ['2027-03-01', '2027-03-31'], ['2027-04-01', '2027-04-30'],
  ]);
});

test('per-user calendar keeps each month and both types after watched filtering', () => {
  const pool = [
    ...Array.from({ length: 30 }, (_, index) => fromKinoPremiere(kino(index + 1, 'movie', '2026-11-26'))),
    ...Array.from({ length: 20 }, (_, index) => fromKinoPremiere(kino(index + 101, 'tv', '2026-12-26'))),
    ...Array.from({ length: 20 }, (_, index) => fromKinoPremiere(kino(index + 201, 'movie', '2027-01-26'))),
  ];
  const watched = Array.from({ length: 24 }, (_, index) => ({ tmdb_id: index + 1, media_type: 'movie' }));
  const result = visibleForUser(pool, watched, 'upcoming');
  assert.equal(result.length, 24);
  assert(result.every(item => !(item.media_type === 'movie' && item.id <= 24)));
  assert.deepEqual(new Set(result.map(item => (item.release_date || item.first_air_date).slice(0, 7))),
    new Set(['2026-11', '2026-12', '2027-01']));
  assert.deepEqual(new Set(result.map(item => item.media_type)), new Set(['movie', 'tv']));
});

test('TMDB supplements insufficient Kino data and merges by media type and ID', async () => {
  let calls = 0;
  const result = await buildPremiereSection('movies', options({
    catalog: async () => ({ data: [kino(1)] }),
    request: async path => { calls++; assert.equal(path, '/discover/movie'); return { results: [tmdb(1), tmdb(2)] }; },
  }));
  assert.equal(calls, 1);
  assert.deepEqual(result.items.map(item => item.id), [1, 2]);
  assert.equal(result.items[0]._premiere_source, 'kino');
  assert.equal(result.items[1]._premiere_source, 'tmdb');
});

test('TMDB fallback covers movie and TV premieres when Kino calendar is down', async () => {
  const result = await buildPremiereSection('upcoming', options({
    calendar: async () => { throw new Error('Kino unavailable'); },
    request: async path => ({ results: [tmdb(path.endsWith('/movie') ? 1 : 2, path.endsWith('/movie') ? 'movie' : 'tv', '2026-12-01')] }),
  }));
  assert.deepEqual(new Set(result.items.map(item => item.media_type)), new Set(['movie', 'tv']));
});

test('Russian fallback reuses the existing curated TMDB collection', async () => {
  let called = 0;
  const result = await buildPremiereSection('russian', options({ russianNew: async () => {
    called++; return { results: [tmdb(7, 'tv'), tmdb(8, 'movie')] };
  }, request: async path => path.startsWith('/tv/') ? { origin_country: ['RU'] }
    : { production_countries: [{ iso_3166_1: 'RU' }] } }));
  assert.equal(called, 1);
  assert.deepEqual(result.items.map(item => item.id), [7, 8]);
  assert(result.items.every(item => item._premiere_country === 'ru'));
});

test('Russian-language metadata without confirmed Russian origin is not presented as Russian', async () => {
  const result = await buildPremiereSection('russian', options({
    russianNew: async () => ({ results: [tmdb(7, 'tv'), tmdb(8, 'movie')] }),
    request: async path => path.startsWith('/tv/') ? { origin_country: ['US'] }
      : { production_countries: [{ iso_3166_1: 'RU' }] },
  }));
  assert.deepEqual(result.items.map(item => item.id), [8]);
});

test('fresh and last successful caches survive provider failures without empty writes', async () => {
  const saved = { items: [fromKinoPremiere(kino(1))], generatedAt: '2026-11-24T00:00:00Z' };
  const fresh = await buildPremiereSection('movies', options({ getCache: async () => saved,
    catalog: async () => assert.fail('fresh cache must avoid Kino'), saveCache: async () => assert.fail('no rewrite') }));
  assert.equal(fresh.items.length, 1);
  let writes = 0;
  const stale = await buildPremiereSection('movies', options({
    catalog: async () => { throw new Error('Kino unavailable'); },
    request: async () => { throw new Error('TMDB unavailable'); },
    getCache: async (_endpoint, _params, options) => options?.allowExpired ? saved : null,
    saveCache: async () => { writes++; },
  }));
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.items, saved.items);
  const empty = await buildPremiereSection('movies', options({
    catalog: async () => null, request: async () => null, saveCache: async () => { writes++; },
  }));
  assert.equal(empty.unavailable, true);
  assert.deepEqual(empty.items, []);
  assert.equal(writes, 0);
});

test('selection rejects missing poster or date and preserves movie/TV identity', () => {
  const first = fromKinoPremiere(kino(1));
  const tv = fromKinoPremiere(kino(1, 'tv'));
  const missingPoster = { ...fromKinoPremiere(kino(2)), poster_path: null };
  const invalidDate = { ...fromKinoPremiere(kino(3)), release_date: '2026-02-30' };
  assert.deepEqual(select([first, first, tv, missingPoster, invalidDate], 'russian', NOW), []);
  assert.deepEqual(select([first, first, tv, missingPoster, invalidDate], 'upcoming', NOW), []);
  assert.deepEqual(select([first, first, tv, missingPoster, invalidDate], 'movies', NOW).map(item => item.id), [1]);
  assert.deepEqual(select([first, first, tv], 'series', NOW).map(item => item.id), [1]);
});
