const assert = require('node:assert/strict');
const { createCatalogService } = require('../services/catalog');
const { normalize, queryVariants, titleAndYear, relevance, rankResults } = require('../services/searchRanking');

async function run() {
  assert.equal(normalize('  Ёжик: В ТУМАНЕ! '), 'ежик в тумане');
  assert.equal(normalize('బెదురులంక 2012'), 'బెదురులంక 2012');
  assert.equal(normalize('東京 2012'), '東京 2012');
  assert.equal(normalize('Café 2012'), 'cafe 2012');
  assert.equal(normalize('देवनागरी 2012'), 'देवनागरी 2012');
  assert.equal(normalize('Кино東京 2012'), 'кино東京 2012');
  assert.equal(relevance({ title: 'బెదురులంక 2012' }, ['2012']) < 1000, true);
  assert.deepEqual(rankResults([
    { id: 1055200, title: 'Bedurulanka 2012', original_title: 'బెదురులంక 2012' },
    { id: 14161, title: '2012' },
    { id: 3, title: '２０１２' },
  ], '2012').map(item => item.id), [14161, 3, 1055200], 'literal numeric title wins across scripts');
  assert.deepEqual(rankResults([
    { id: 1, title: 'Café' }, { id: 2, title: 'Cafe' }, { id: 3, title: 'Café 東京' },
  ], 'Cafe').map(item => item.id), [2, 1, 3], 'literal title precedes accent-folded title');
  assert.deepEqual(rankResults([
    { id: 1, title: '2012!' }, { id: 2, title: '2012' },
  ], '2012').map(item => item.id), [2, 1], 'punctuation folding does not create a literal tie');
  assert.ok(queryVariants('brat').includes('брат'));
  assert.ok(queryVariants('bynt') .includes('инте'));
  assert.ok(queryVariants('интерстеллар').includes('interstellar'));
  assert.deepEqual(titleAndYear(' Матрица 1999 '), { title: 'Матрица', year: '1999' });
  assert.equal(titleAndYear('2012'), null);
  assert.equal(titleAndYear('1917'), null);
  assert.equal(titleAndYear('Бегущий по лезвию 2049'), null);

  const ranked = rankResults([
    { id: 2, media_type: 'movie', title: 'Братство', popularity: 200 },
    { id: 1, media_type: 'movie', title: 'Брат', popularity: 1 },
    { id: 1, media_type: 'movie', title: 'Брат', popularity: 1 },
    { id: 1, media_type: 'tv', name: 'Брат', popularity: 1 },
  ], 'Брат');
  assert.deepEqual(ranked.map(item => `${item.media_type}:${item.id}`), ['movie:1', 'tv:1', 'movie:2']);
  const topFive = rankResults([
    { id: 11, media_type: 'movie', title: 'Братство' },
    { id: 12, media_type: 'movie', title: 'Брат' },
    { id: 13, media_type: 'tv', name: 'Брат' },
    { id: 14, media_type: 'movie', title: 'Мой брат' },
    { id: 15, media_type: 'movie', title: 'Братец' },
    { id: 12, media_type: 'movie', title: 'Брат' },
  ], 'Брат').slice(0, 5);
  assert.deepEqual(topFive.map(item => `${item.media_type}:${item.id}`),
    ['movie:12', 'tv:13', 'movie:11', 'movie:15', 'movie:14'], 'exact titles lead the unique top five');

  const calls = [];
  const local = async (query, type) => {
    calls.push(`local:${query}:${type}`);
    if (query === 'интерстелар') return [{ id: 10, media_type: 'movie', title: 'Интерстеллар', original_title: 'Interstellar', release_date: '2014-11-05' }];
    if (query === 'брат') return [{ id: 20, media_type: 'movie', title: 'Брат', original_title: 'Brother', release_date: '1997-12-12' }];
    if (query === 'гаи ричи') return [{ id: 30, media_type: 'person', name: 'Гай Ричи', known_for_department: 'Directing' }];
    return [];
  };
  const remote = async (endpoint, params) => {
    calls.push(`tmdb:${endpoint}:${params.query}`);
    if (params.query === 'Брат') return { results: [{ id: 20, media_type: 'movie', title: 'Брат', release_date: '1997-12-12' }], total_pages: 1, total_results: 1 };
    return { results: [], total_pages: 0, total_results: 0 };
  };
  const service = createCatalogService(remote, { searchLocal: local });
  const typo = await service.search({ query: 'интерстелар' });
  assert.deepEqual(typo.results.map(item => item.id), [10]);
  const translit = await service.search({ query: 'brat' });
  assert.deepEqual(translit.results.map(item => item.id), [20]);
  const director = await service.search({ query: 'Гаи Ричи', type: 'person' });
  assert.deepEqual(director.results.map(item => item.known_for_department), ['Directing']);
  assert.ok(calls.filter(call => call.startsWith('tmdb:')).length <= 9, 'upstream variant expansion is bounded');

  const exact = await service.search({ query: 'Брат' });
  assert.equal(exact.results.filter(item => item.id === 20).length, 1, 'local and TMDB copies merge');
  const filtered = await service.search({ query: 'Брат', type: 'movie', year: '2020' });
  assert.deepEqual(filtered.results, [], 'explicit year criteria exclude cached and remote mismatches');

  const degraded = createCatalogService(async () => { throw new Error('TMDB offline'); }, { searchLocal: async () => [{ id: 50, media_type: 'tv', name: 'Локальный сериал' }] });
  assert.equal((await degraded.search({ query: 'локальный' })).results[0].id, 50);
  const slowRemote = createCatalogService(async () => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    throw new Error('TMDB offline');
  }, { searchLocal: async () => [{ id: 50, media_type: 'tv', name: 'Локальный сериал' }] });
  const slowStarted = Date.now();
  assert.equal((await slowRemote.search({ query: 'Локальный сериал' })).results[0].id, 50);
  assert(Date.now() - slowStarted < 3250, 'local results must not wait beyond the bounded TMDB deadline');
  await assert.rejects(createCatalogService(async () => { throw new Error('TMDB offline'); }).search({ query: 'unknown' }), /TMDB offline/);

  const matrix = { id: 603, media_type: 'movie', title: 'Матрица', original_title: 'The Matrix', release_date: '1999-03-31' };
  const yearCalls = [];
  const yearSearch = createCatalogService(async (endpoint, params) => {
    yearCalls.push({ endpoint, params });
    return { results: params.query === 'Матрица' && params.primary_release_year === '1999' && endpoint === '/search/movie'
      ? [matrix, { ...matrix, id: 604, release_date: '2000-01-01' }] : [], total_pages: 1, total_results: 2 };
  }, { searchLocal: async (value, mediaType, releaseYear) => {
    if (mediaType === 'tv' || (releaseYear && releaseYear !== '1999')) return [];
    return value.toLocaleLowerCase().includes('матрица') ? [matrix] : [];
  } });
  const byTitleAndYear = await yearSearch.search({ query: 'Матрица 1999' });
  assert.deepEqual(byTitleAndYear.results.map(item => item.id), [603], 'inline year finds and deduplicates matching release');
  assert(yearCalls.some(call => call.endpoint === '/search/movie' && call.params.query === 'Матрица' && call.params.primary_release_year === '1999'));
  assert(yearCalls.some(call => call.endpoint === '/search/tv' && call.params.query === 'Матрица' && call.params.first_air_date_year === '1999'));
  assert.equal(yearCalls.length, 3, 'one literal and two year-filtered TMDB requests at most');
  const sortedCalls = [];
  const sortedSearch = createCatalogService(async (endpoint, params) => {
    sortedCalls.push({ endpoint, params });
    return { results: params.query === 'Матрица' && endpoint === '/search/movie' ? [matrix] : [], total_pages: 1, total_results: 1 };
  });
  assert.deepEqual((await sortedSearch.search({ query: 'Матрица 1999', sort: 'rating' })).results.map(item => item.id), [603]);
  assert(sortedCalls.some(call => call.endpoint === '/search/movie' && call.params.query === 'Матрица' && call.params.primary_release_year === '1999'),
    'global sorting searches TMDB by title and release year too');

  const offlineYear = createCatalogService(async () => { throw new Error('TMDB offline'); }, {
    searchLocal: async (value, _type, releaseYear) => value === 'матрица' && releaseYear === '1999' ? [matrix] : [],
  });
  assert.deepEqual((await offlineYear.search({ query: 'Матрица 1999' })).results.map(item => item.id), [603]);

  for (const [title, release] of [['2012', '2009-11-13'], ['1917', '2019-12-25'], ['Бегущий по лезвию 2049', '2017-10-06'], ['Лето 1999', '2001-01-01']]) {
    const titleCalls = [];
    const numericTitle = createCatalogService(async (endpoint, params) => {
      titleCalls.push({ endpoint, params });
      return { results: [{ id: 800, media_type: 'movie', title, release_date: release }], total_pages: 1, total_results: 1 };
    });
    assert.equal((await numericTitle.search({ query: title })).results[0].title, title);
    assert.deepEqual(titleCalls.map(call => [call.endpoint, call.params.query]), [['/search/multi', title]], `exact numeric title ${title} stays intact`);
  }
  console.log('Smart search ranking, typo, transliteration, people, criteria, dedup and degradation: OK');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
