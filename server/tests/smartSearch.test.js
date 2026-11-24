const assert = require('node:assert/strict');
const { createCatalogService } = require('../services/catalog');
const { normalize, queryVariants, rankResults } = require('../services/searchRanking');

async function run() {
  assert.equal(normalize('  Ёжик: В ТУМАНЕ! '), 'ежик в тумане');
  assert.ok(queryVariants('brat').includes('брат'));
  assert.ok(queryVariants('bynt') .includes('инте'));
  assert.ok(queryVariants('интерстеллар').includes('interstellar'));

  const ranked = rankResults([
    { id: 2, media_type: 'movie', title: 'Братство', popularity: 200 },
    { id: 1, media_type: 'movie', title: 'Брат', popularity: 1 },
    { id: 1, media_type: 'movie', title: 'Брат', popularity: 1 },
    { id: 1, media_type: 'tv', name: 'Брат', popularity: 1 },
  ], 'Брат');
  assert.deepEqual(ranked.map(item => `${item.media_type}:${item.id}`), ['movie:1', 'tv:1', 'movie:2']);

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
  await assert.rejects(createCatalogService(async () => { throw new Error('TMDB offline'); }).search({ query: 'unknown' }), /TMDB offline/);
  console.log('Smart search ranking, typo, transliteration, people, criteria, dedup and degradation: OK');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
