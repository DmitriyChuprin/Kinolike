const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePerson,
  personCreditCandidates,
} = require('../services/personSearch');
const { matchesHardConstraints } = require('../services/recommendationConstraints');
const { searchQueryOnly } = require('../services/aiSearch');
const tmdbService = require('../services/tmdb');

const people = {
  'Гай Ричи': [{ id: 956, name: 'Guy Ritchie' }],
  'Guy Ritchie': [{ id: 956, name: 'Guy Ritchie' }],
  'Christopher Nolan': [{ id: 525, name: 'Christopher Nolan' }],
  'Leonardo DiCaprio': [{ id: 6193, name: 'Leonardo DiCaprio' }],
  'TV Actor': [{ id: 700, name: 'TV Actor' }],
  'Two Directors': [{ id: 801, name: 'Two Directors' }],
  'Director Two': [{ id: 802, name: 'Director Two' }],
  'Actor One': [{ id: 901, name: 'Actor One' }],
  'Actor Two': [{ id: 902, name: 'Actor Two' }],
  'Nobody': [{ id: 999, name: 'Nobody' }],
  'Alex Kim': [{ id: 1, name: 'Alex Kim' }, { id: 2, name: 'Alex Kim' }],
};

const movieCredits = {
  956: { crew: [{ id: 101, title: 'Lock Stock', job: 'Director' }, { id: 102, title: 'Not a directing role', job: 'Producer' }], cast: [] },
  525: { crew: [{ id: 201, title: 'Inception', job: 'Director' }], cast: [] },
  6193: { crew: [], cast: [{ id: 201, title: 'Inception' }, { id: 202, title: 'The Revenant' }] },
  801: { crew: [{ id: 401, title: 'Shared direction', job: 'Director' }, { id: 402, title: 'Only one', job: 'Director' }], cast: [] },
  802: { crew: [{ id: 401, title: 'Shared direction', job: 'Director' }], cast: [] },
  901: { crew: [], cast: [{ id: 501, title: 'Shared cast' }, { id: 502, title: 'Only actor one' }] },
  902: { crew: [], cast: [{ id: 501, title: 'Shared cast' }] },
  999: { crew: [], cast: [] },
};
const tvCredits = {
  700: { crew: [], cast: [{ id: 301, name: 'Specific Actor Show' }] },
};

function fixtureTmdb({ failSearch = false } = {}) {
  return {
    async searchPeople(name) {
      if (failSearch) throw new Error('TMDB unavailable');
      return { results: people[name] || [] };
    },
    async getPersonDetails(id) {
      if (id === 956) return { id, name: 'Guy Ritchie', also_known_as: ['Гай Ричи'] };
      if (id === 1 || id === 2) return { id, name: 'Alex Kim', also_known_as: ['Alex Kim'] };
      const found = Object.values(people).flat().find((person) => person.id === id);
      return { ...found, also_known_as: [] };
    },
    async getPersonMovieCredits(id) { return movieCredits[id] || { crew: [], cast: [] }; },
    async getPersonTvCredits(id) { return tvCredits[id] || { crew: [], cast: [] }; },
  };
}

test('Guy Ritchie: alias resolves uniquely and producer-only credits are excluded', async () => {
  const tmdb = fixtureTmdb();
  const resolved = await resolvePerson(tmdb, 'Гай Ричи');
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.person.id, 956);
  const found = await personCreditCandidates(tmdb, { directors: ['Гай Ричи'], types: ['movie'] });
  assert.deepEqual(found.candidates.map((item) => item.id), [101]);
});

test('director resolution rejects an exact-name actor when a directing match exists', async () => {
  const tmdb = fixtureTmdb();
  const originalSearch = tmdb.searchPeople;
  const originalDetails = tmdb.getPersonDetails;
  tmdb.searchPeople = async () => ({ results: [
    { id: 6529581, name: 'Guy Ritchie', known_for_department: 'Acting' },
    { id: 956, name: 'Гай Ричи', known_for_department: 'Directing' },
  ] });
  tmdb.getPersonDetails = async (id) => id === 956
    ? { id, name: 'Гай Ричи', also_known_as: ['Guy Ritchie'] }
    : { id, name: 'Guy Ritchie', also_known_as: [] };
  try {
    const resolved = await resolvePerson(tmdb, 'Guy Ritchie', { role: 'director' });
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.person.id, 956);
  } finally { tmdb.searchPeople = originalSearch; tmdb.getPersonDetails = originalDetails; }
});

test('Christopher Nolan: movie director credits are selected', async () => {
  const found = await personCreditCandidates(fixtureTmdb(), { directors: ['Christopher Nolan'], types: ['movie'] });
  assert.deepEqual(found.candidates.map((item) => item.id), [201]);
});

test('Leonardo DiCaprio: actor movie cast credits are selected', async () => {
  const found = await personCreditCandidates(fixtureTmdb(), { actors: ['Leonardo DiCaprio'], types: ['movie'] });
  assert.deepEqual(found.candidates.map((item) => item.id), [201, 202]);
});

test('a specific actor can be searched in TV credits only', async () => {
  const found = await personCreditCandidates(fixtureTmdb(), { actors: ['TV Actor'], types: ['tv'] });
  assert.deepEqual(found.candidates.map((item) => `${item.media_type}:${item.id}`), ['tv:301']);
});

test('ambiguous person names do not select the first TMDB result', async () => {
  const resolved = await resolvePerson(fixtureTmdb(), 'Alex Kim');
  assert.equal(resolved.status, 'ambiguous');
  assert.equal(resolved.candidates.length, 2);
});

test('multiple directors require the joint directing credit by default', async () => {
  const found = await personCreditCandidates(fixtureTmdb(), { directors: ['Two Directors', 'Director Two'], types: ['movie'] });
  assert.deepEqual(found.candidates.map((item) => item.id), [401]);
});

test('multiple actors require joint participation unless any is explicit', async () => {
  const all = await personCreditCandidates(fixtureTmdb(), { actors: ['Actor One', 'Actor Two'], types: ['movie'] });
  const any = await personCreditCandidates(fixtureTmdb(), { actors: ['Actor One', 'Actor Two'], types: ['movie'], personMatch: 'any' });
  assert.deepEqual(all.candidates.map((item) => item.id), [501]);
  assert.deepEqual(any.candidates.map((item) => item.id).sort(), [501, 502]);
});

test('empty filmography yields no generic fallback candidates', async () => {
  const found = await personCreditCandidates(fixtureTmdb(), { actors: ['Nobody'], types: ['movie'] });
  assert.deepEqual(found.candidates, []);
  assert.deepEqual(found.failed, []);
});

test('TMDB person-search errors are returned as errors, not substitutions', async () => {
  const found = await personCreditCandidates(fixtureTmdb({ failSearch: true }), { directors: ['Christopher Nolan'], types: ['movie'] });
  assert.equal(found.failed[0].status, 'error');
  assert.deepEqual(found.candidates, []);
});

test('director credits combined with genre and exact year retain only hard-constraint matches', async () => {
  const found = await personCreditCandidates(fixtureTmdb(), { directors: ['Christopher Nolan'], types: ['movie'] });
  const nolan = [{ id: 525, name: 'Christopher Nolan' }];
  const matching = {
    id: found.candidates[0].id, media_type: 'movie', release_date: '2010-01-01', original_language: 'en',
    genres: [{ id: 878 }], production_countries: [{ iso_3166_1: 'US' }],
    credits: { crew: [{ id: 525, job: 'Director' }], cast: [] },
  };
  assert(matchesHardConstraints(matching, 'movie', { contentType: 'movie', mustGenres: ['878'], yearFrom: 2010, yearTo: 2010 }, nolan, []));
  assert(!matchesHardConstraints({ ...matching, release_date: '2011-01-01' }, 'movie', { contentType: 'movie', mustGenres: ['878'], yearFrom: 2010, yearTo: 2010 }, nolan, []));
});

test('a TV comedy does not satisfy an unmappable movie Romance hard constraint', () => {
  const tvComedy = {
    id: 1, media_type: 'tv', first_air_date: '2025-01-01', original_language: 'en',
    genres: [{ id: 35 }], production_countries: [], credits: { crew: [], cast: [] },
  };
  assert.equal(matchesHardConstraints(tvComedy, 'tv', { contentType: 'both', mustGenres: ['35', '10749'] }), false);
});

test('query pipeline uses confirmed person credits instead of Discover and keeps hard constraints', async () => {
  const fixture = fixtureTmdb();
  const originals = {
    searchPeople: tmdbService.searchPeople,
    getPersonDetails: tmdbService.getPersonDetails,
    getPersonMovieCredits: tmdbService.getPersonMovieCredits,
    getPersonTvCredits: tmdbService.getPersonTvCredits,
    getMovieDetails: tmdbService.getMovieDetails,
    getTvDetails: tmdbService.getTvDetails,
    discoverMovies: tmdbService.discoverMovies,
  };
  Object.assign(tmdbService, fixture, {
    async getMovieDetails(id) {
      assert.equal(id, 101);
      return {
        id, title: 'Lock Stock', release_date: '2025-01-01', media_type: 'movie', original_language: 'en',
        genres: [{ id: 35 }], production_countries: [{ iso_3166_1: 'GB' }],
        credits: { crew: [{ id: 956, job: 'Director' }], cast: [] }, keywords: { keywords: [] },
        vote_average: 7.5, vote_count: 1000, popularity: 20,
      };
    },
    async getTvDetails() { throw new Error('TV details must not be requested for movie intent'); },
    async discoverMovies() { throw new Error('Discover must not replace person credits'); },
  });
  try {
    const result = await searchQueryOnly('Фильмы Гая Ричи', { filters: { year_from: 2025, year_to: 2025, genres: ['35'] } });
    assert.equal(result.recommendations.length, 1);
    assert.equal(result.recommendations[0].tmdb_id, 101);
    assert.equal(result.recommendations[0].media_type, 'movie');
  } finally {
    Object.assign(tmdbService, originals);
  }
});
