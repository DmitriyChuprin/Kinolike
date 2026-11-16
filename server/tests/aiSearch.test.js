/**
 * Tests for AI Search Service
 * Run: node server/tests/aiSearch.test.js
 */

const {
  validateSearchParams, fallback_parse, keywordRelevance,
  calculate_query_match, calculate_personal_match, calculate_positive_similarity,
  calculate_negative_similarity, calculate_quality_score,
  calculate_mainstream_score, calculate_vote_confidence, calculate_freshness_score,
  rank_candidates, apply_diversity, getPersonalWeight, strictlyMatchesQuery, activeFilters, searchWithAI, searchQueryOnly,
  applyExplicitQueryConstraints,
  boundedQueryCandidates,
  themeSearchTerms,
} = require('../services/aiSearch');
const config = require('../services/recommendationConfig');
const { normalizeRecommendationIntent } = require('../services/recommendationIntent');
const { matchesHardConstraints } = require('../services/recommendationConstraints');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}: ${e.message}`); }
}
function assert(c, m) { if (!c) throw new Error(m || 'Assertion failed'); }
function assertEq(a, b, m) { if (a !== b) throw new Error(`${m || ''}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); }

// ─── validateSearchParams ───────────────────────────────────────────
console.log('\n=== validateSearchParams ===');

test('valid params pass', () => {
  assert(validateSearchParams({ genres: ['35'], excluded_genres: [], keywords: [], excluded_keywords: [], mood: [], similar_to: [] }));
});

test('invalid genre IDs removed', () => {
  const p = { genres: ['35', '999', '878'], excluded_genres: [], keywords: [], excluded_keywords: [], mood: [], similar_to: [] };
  validateSearchParams(p);
  assertEq(p.genres.length, 2);
});

test('similar_to string normalized to array', () => {
  const p = { genres: [], excluded_genres: [], keywords: [], excluded_keywords: [], mood: [], similar_to: 'Interstellar' };
  validateSearchParams(p);
  assert(Array.isArray(p.similar_to));
  assertEq(p.similar_to.length, 1);
});

test('null optional arrays normalized to empty arrays', () => {
  const p = { genres: ['35'], excluded_genres: null, keywords: null, excluded_keywords: null, mood: ['light'], similar_to: null };
  assert(validateSearchParams(p));
  assertEq(p.similar_to.length, 0);
  assertEq(p.keywords.length, 0);
});

test('year swap when from > to', () => {
  const p = { genres: [], excluded_genres: [], keywords: [], excluded_keywords: [], mood: [], similar_to: [], year_from: 2025, year_to: 2020 };
  validateSearchParams(p);
  assertEq(p.year_from, 2020);
  assertEq(p.year_to, 2025);
});

test('invalid request_type corrected', () => {
  const p = { genres: [], excluded_genres: [], keywords: [], excluded_keywords: [], mood: [], similar_to: [], request_type: 'invalid' };
  validateSearchParams(p);
  assertEq(p.request_type, 'recommendation');
});

// ─── fallback_parse ─────────────────────────────────────────────────
console.log('\n=== fallback_parse ===');

test('romantic comedy detected', () => {
  const p = fallback_parse('Посоветуй романтическую комедию');
  assert(p.genres.includes('10749'));
  assert(p.genres.includes('35'));
});

test('thriller without horror', () => {
  const p = fallback_parse('Триллер без ужасов');
  assert(p.genres.includes('53'));
  assert(p.excluded_genres.includes('27'));
});

test('similar to detected', () => {
  const p = fallback_parse('Что-нибудь похожее на Интерстеллар');
  assertEq(p.request_type, 'similar');
  assert(p.similar_to[0].includes('нтерстеллар'));
});

test('year detection', () => {
  const p = fallback_parse('Фильм после 2020 года');
  assert(p.year_from >= 2020);
});

test('mood detection', () => {
  const p = fallback_parse('Что-нибудь лёгкое на вечер');
  assert(p.mood.includes('light'));
});

test('Russian word duration and five-year TV miniseries are parsed', () => {
  const p = fallback_parse('Хочу детективный мини-сериал последних пяти лет примерно на два часа');
  assertEq(p.media_type, 'tv');
  assertEq(p.runtime_max, 135);
  assertEq(p.year_to - p.year_from + 1, 5);
  assert(p.genres.includes('9648'));
});

test('relative year parsing uses the supplied calendar date across a year boundary', () => {
  const beforeNewYear = fallback_parse('Российские детективные сериалы последних пяти лет', { now: new Date('2026-12-31T23:59:59Z') });
  const afterNewYear = fallback_parse('Российские детективные сериалы последних пяти лет', { now: new Date('2027-01-01T00:00:00Z') });
  assertEq(beforeNewYear.year_from, 2022); assertEq(beforeNewYear.year_to, 2026);
  assertEq(afterNewYear.year_from, 2023); assertEq(afterNewYear.year_to, 2027);
});

test('LLM post-validation gives explicit type, years, genres and exclusions priority', () => {
  const raw = {
    contentType: 'both', mustGenres: [], excludeGenres: [], mood: ['light'],
    yearFrom: 2018, yearTo: 2023, excludeHorror: false,
  };
  const result = applyExplicitQueryConstraints(
    'Российские детективные сериалы последних пяти лет без ужасов', raw,
    { now: new Date('2026-11-12T00:00:00Z') },
  );
  assertEq(result.contentType, 'tv');
  assertEq(result.yearFrom, 2022); assertEq(result.yearTo, 2026);
  assert(result.mustGenres.includes('9648'));
  assert(result.excludeGenres.includes('27')); assert(result.excludeHorror);
  assertEq(result.country, 'RU'); assertEq(result.language, null);
  assert(result.mood.includes('light'), 'non-contradictory LLM fields must remain intact');
});

test('LLM post-validation resolves movie, TV and mixed explicit type phrases', () => {
  const malformed = { contentType: 'both', mustGenres: [], excludeGenres: [] };
  assertEq(applyExplicitQueryConstraints('Лучшие фильмы 2025 года', { ...malformed }).contentType, 'movie');
  assertEq(applyExplicitQueryConstraints('Сериалы без ужасов', { ...malformed }).contentType, 'tv');
  assertEq(applyExplicitQueryConstraints('Фильмы и сериалы без ужасов', { ...malformed }).contentType, 'both');
});

test('scientific-fiction phrase is an explicit Sci-Fi constraint in fallback and post-validation', () => {
  assert(fallback_parse('Умная научная фантастика').genres.includes('878'));
  const result = applyExplicitQueryConstraints('Умная научная фантастика', { contentType: 'both', mustGenres: [], excludeGenres: [] });
  assert(result.mustGenres.includes('878'));
});

test('family viewing is mapped to the family genre', () => {
  assert(fallback_parse('Что посмотреть с семьёй?').genres.includes('10751'));
});

// ─── Strict query-only constraints ──────────────────────────────────
console.log('\n=== query-only strict filters ===');

const queryMovie = ({ genres = [35, 10749], year = 2022, crew = [], cast = [], overview = 'Light romantic story' } = {}) => ({
  id: 1, media_type: 'movie', release_date: `${year}-01-01`, genres: genres.map(id => ({ id })), overview,
  credits: { crew, cast }, keywords: { keywords: [] },
});

test('light romantic comedy excludes animation', () => {
  const params = { genres: ['35', '10749'], excluded_genres: ['16'], excluded_keywords: [] };
  assert(strictlyMatchesQuery(queryMovie(), 'movie', params, [], []));
  assert(!strictlyMatchesQuery(queryMovie({ genres: [16, 35, 10749] }), 'movie', params, [], []));
});

test('Guy Ritchie requires a confirmed Director credit', () => {
  const params = { genres: [], excluded_genres: [], excluded_keywords: [] };
  const guy = [{ id: 956, name: 'Guy Ritchie' }];
  assert(strictlyMatchesQuery(queryMovie({ crew: [{ id: 956, job: 'Director' }] }), 'movie', params, guy, []));
  assert(!strictlyMatchesQuery(queryMovie({ crew: [{ id: 956, job: 'Writer' }] }), 'movie', params, guy, []));
});

test('Brad Pitt requires a cast credit', () => {
  const params = { genres: [], excluded_genres: [], excluded_keywords: [] };
  const brad = [{ id: 287, name: 'Brad Pitt' }];
  assert(strictlyMatchesQuery(queryMovie({ cast: [{ id: 287 }] }), 'movie', params, [], brad));
  assert(!strictlyMatchesQuery(queryMovie(), 'movie', params, [], brad));
});

test('sci-fi series after 2020 cannot return a movie or an older show', () => {
  const params = { genres: ['878'], excluded_genres: [], excluded_keywords: [], year_from: 2021 };
  const show = { ...queryMovie({ genres: [10765], year: 2021 }), media_type: 'tv', first_air_date: '2021-01-01' };
  assert(strictlyMatchesQuery(show, 'tv', params, [], []));
  assert(!strictlyMatchesQuery({ ...show, media_type: 'movie' }, 'movie', params, [], []));
  assert(!strictlyMatchesQuery({ ...show, first_air_date: '2020-01-01' }, 'tv', params, [], []));

  assert(!strictlyMatchesQuery(queryMovie(), 'movie', { ...params, content_type: 'tv' }, [], []), 'similar candidates must still obey a requested TV type');
  assert(!strictlyMatchesQuery(queryMovie({ runtime: 140 }), 'movie', { ...params, runtime_max: 120 }, [], []), 'runtime maximum must be enforced after TMDB detail lookup');
});

test('black-comedy keyword is excluded and filters are shown', () => {
  const params = { genres: ['35'], excluded_genres: [], excluded_keywords: ['black comedy'] };
  assert(!strictlyMatchesQuery(queryMovie({ overview: 'A black comedy about crime' }), 'movie', params, [], []));
  assert(activeFilters({ genres: ['35'], excluded_genres: ['16'] }).includes('Без Анимация'));
});

test('requested examples are parsed without inventing titles', () => {
  const richie = fallback_parse('Фильмы Гая Ричи');
  const pitt = fallback_parse('Фильмы с Брэдом Питтом');
  const sciFi = fallback_parse('Фантастические сериалы после 2020 года');
  const detective = fallback_parse('Посоветуй хороший детективный сериал');
  const romanticComedy = fallback_parse('Лёгкая романтическая комедия');
  const blackHumour = fallback_parse('Комедии без чёрного юмора');
  const gentlemen = fallback_parse('Фильмы похожие на Джентльменов');
  assert(richie.directors.includes('Guy Ritchie'));
  assert(pitt.actors.includes('Brad Pitt'));
  assertEq(sciFi.content_type, 'tv');
  assert(sciFi.genres.includes('878') && sciFi.year_from >= 2020);
  assertEq(detective.content_type, 'tv');
  assert(detective.genres.includes('9648'));
  assertEq(romanticComedy.content_type, 'both');
  assert(romanticComedy.genres.includes('35') && romanticComedy.genres.includes('10749'));
  assert(blackHumour.genres.includes('35') && blackHumour.excluded_keywords.includes('black comedy'));
  assertEq(gentlemen.request_type, 'similar');
  assert(gentlemen.similar_to[0].includes('джентльмен'));
});

test('AI подборка pipeline has no personal-history input', () => {
  assert(!searchQueryOnly.toString().includes('build_user_profile_data'));
  assert(searchWithAI.toString().includes('searchQueryOnly'));
});

// ─── Versioned intent and hard constraints ──────────────────────────
console.log('\n=== versioned recommendation intent ===');

test('exact 2025 movie request remains an exact year', () => {
  const p = fallback_parse('Лучшие фильмы 2025 года');
  assertEq(p.content_type, 'movie');
  assertEq(p.year_from, 2025);
  assertEq(p.year_to, 2025);
});

test('seven audited requests have explicit, deterministic intent constraints', () => {
  const currentYear = new Date().getUTCFullYear();
  const romantic = fallback_parse('Лёгкая романтическая комедия');
  const richie = fallback_parse('Фильмы Гая Ричи');
  const sciFi = fallback_parse('Хороший фантастический сериал');
  const russian = fallback_parse('Российские детективные сериалы последних пяти лет');
  const similar = fallback_parse('Что-нибудь похожее на Интерстеллар');
  const best2025 = fallback_parse('Лучшие фильмы 2025 года');
  const safeTv = fallback_parse('Сериалы без ужасов и насилия');
  assert(romantic.genres.includes('35') && romantic.genres.includes('10749') && romantic.mood.includes('light'));
  assert(!romantic.excludeAnimation, 'animation is not excluded without an explicit request');
  assertEq(richie.content_type, 'movie'); assert(richie.directors.includes('Guy Ritchie'));
  assertEq(sciFi.content_type, 'tv'); assert(sciFi.genres.includes('878'));
  assertEq(russian.content_type, 'tv'); assertEq(russian.country, 'RU'); assertEq(russian.language, null);
  assertEq(russian.year_from, currentYear - 4); assertEq(russian.year_to, currentYear);
  assertEq(similar.request_type, 'similar'); assert(similar.similar_to[0].includes('нтерстеллар'));
  assertEq(best2025.year_from, 2025); assertEq(best2025.year_to, 2025);
  assertEq(safeTv.content_type, 'tv'); assert(safeTv.excluded_genres.includes('27')); assert(safeTv.excludeViolence);
});

test('invalid AI-shaped JSON is rejected without inventing an intent', () => {
  assertEq(normalizeRecommendationIntent({ contentType: 'not-a-type', mustGenres: '35' }), null);
  assertEq(normalizeRecommendationIntent('{ definitely not JSON }'), null);
});

test('hard constraints fail closed when required metadata is missing', () => {
  const intent = { contentType: 'movie', country: 'RU', language: 'ru', directors: ['Guy Ritchie'] };
  const director = [{ id: 956, name: 'Guy Ritchie' }];
  const noMetadata = queryMovie({ crew: [{ id: 956, job: 'Director' }] });
  assert(!matchesHardConstraints(noMetadata, 'movie', intent, director, []));
  const complete = { ...noMetadata, original_language: 'ru', production_countries: [{ iso_3166_1: 'RU' }] };
  assert(matchesHardConstraints(complete, 'movie', intent, director, []));
});

test('incompatible content and genre constraints return no matching candidate', () => {
  const intent = { contentType: 'tv', mustGenres: ['878'], excludeGenres: ['10765'] };
  const tv = { ...queryMovie({ genres: [10765] }), media_type: 'tv', first_air_date: '2024-01-01' };
  assert(!matchesHardConstraints(tv, 'tv', intent));
});

test('explicit animation exclusion is enforced, but implicit exclusion is not', () => {
  const animation = queryMovie({ genres: [16, 35, 10749] });
  assert(matchesHardConstraints(animation, 'movie', fallback_parse('Лёгкая романтическая комедия')));
  assert(!matchesHardConstraints(animation, 'movie', fallback_parse('Лёгкая романтическая комедия без анимации')));
});

test('excluded genres and exact years are verified after TMDB detail loading', () => {
  const intent = fallback_parse('Фильмы 2025 года без ужасов');
  assert(matchesHardConstraints(queryMovie({ genres: [35], year: 2025 }), 'movie', intent));
  assert(!matchesHardConstraints(queryMovie({ genres: [27, 35], year: 2025 }), 'movie', intent));
  assert(!matchesHardConstraints(queryMovie({ genres: [35], year: 2024 }), 'movie', intent));
});

test('semantic query terms survive LLM post-validation and do not turn a country into a language filter', () => {
  const params = applyExplicitQueryConstraints('Российские комедийные сериалы последних лет', {
    contentType: 'both', mustGenres: [], excludeGenres: [], country: 'RU', language: 'ru', mood: [], themes: [],
  }, { now: new Date('2026-11-13T00:00:00Z') });
  assertEq(params.contentType, 'tv');
  assert(params.mustGenres.includes('35'));
  assertEq(params.country, 'RU');
  assertEq(params.language, null);
});

test('vague recent-years wording remains a recency preference instead of an invented hard calendar range', () => {
  const params = applyExplicitQueryConstraints('Российские комедийные сериалы последних лет', {
    contentType: 'tv', mustGenres: ['35'], excludeGenres: [], country: 'RU', yearFrom: 2020, yearTo: null,
  });
  assertEq(params.yearFrom, null); assertEq(params.yearTo, null);
  assertEq(params.prefer_recent, true);
});

test('explicit space, time-travel and intellectual-humour requests produce deterministic themes', () => {
  const space = fallback_parse('Научная фантастика о космосе');
  const timeTravel = fallback_parse('Атмосферные фильмы о путешествиях во времени');
  const humour = fallback_parse('Фильмы с интеллектуальным юмором');
  assert(space.themes.includes('space'));
  assert(timeTravel.themes.includes('time_travel'));
  assert(humour.themes.includes('intellectual_humor'));
  assert(humour.genres.includes('35'));
});

test('light romantic comedy has a targeted semantic marker without globally excluding animation', () => {
  const romantic = fallback_parse('Лёгкие романтические комедии');
  assert(romantic.themes.includes('romantic_comedy'));
  assertEq(romantic.excludeAnimation, false);
});

test('mixed retrieval keeps independent movie and TV hydration budgets', () => {
  const items = [
    ...Array.from({ length: 30 }, (_, id) => ({ id, media_type: 'movie' })),
    ...Array.from({ length: 30 }, (_, id) => ({ id: id + 100, media_type: 'tv' })),
  ];
  const selected = boundedQueryCandidates(items, { content_type: 'both' }, false);
  assertEq(selected.filter((item) => item.media_type === 'movie').length, 18);
  assertEq(selected.filter((item) => item.media_type === 'tv').length, 18);
});

test('query expansion uses parsed themes, stays bounded and preserves Russian/English coverage', () => {
  const terms = themeSearchTerms({ themes: ['space', 'time_travel', 'twist'], mood: [] }, 'Научная фантастика о космосе и путешествиях во времени');
  assert(terms.length <= 3);
  assert(terms.some((term) => /космос|space/i.test(term)));
  assert(terms.some((term) => /времени|time travel/i.test(term)));
});

test('query expansion does not broaden plain genre requests into unrelated search terms', () => {
  assertEq(themeSearchTerms({ themes: [], mood: ['light'] }, 'лёгкая комедия').length, 0);
});

// ─── keywordRelevance ───────────────────────────────────────────────
console.log('\n=== keywordRelevance ===');

test('zero keywords returns 0', () => assertEq(keywordRelevance(['a'], [], []), 0));
test('all match returns 1', () => assertEq(keywordRelevance(['space', 'travel'], ['space', 'travel'], []), 1));
test('partial match returns fraction', () => assertEq(keywordRelevance(['space'], ['space', 'travel'], []), 0.5));
test('excluded keyword returns negative', () => assert(keywordRelevance(['horror'], ['movie'], ['horror']) < 0));

// ─── Scoring Components ─────────────────────────────────────────────
console.log('\n=== Scoring Components ===');

test('calculate_query_match: genre overlap', () => {
  const c = { data: { genres: [{ id: 35 }, { id: 18 }] }, keywordOverlap: 0, genre_ids: [35, 18] };
  assert(calculate_query_match(c, { genres: ['35'], keywords: [] }, null) > 0);
});

test('calculate_quality_score: high rating', () => {
  const c = { data: { vote_average: 8.5, vote_count: 1000 } };
  assert(calculate_quality_score(c) > 50);
});

test('calculate_quality_score: low rating', () => {
  const c = { data: { vote_average: 3.0, vote_count: 10 } };
  assert(calculate_quality_score(c) < 30);
});

test('calculate_personal_match: no profile returns 0', () => {
  assertEq(calculate_personal_match({ data: {}, tmdb_id: 1, media_type: 'movie', title: 'x' }, null), 0);
});

test('calculate_positive_similarity: no profile returns 0', () => {
  assertEq(calculate_positive_similarity({ data: {}, tmdb_id: 1, media_type: 'movie', title: 'x' }, null), 0);
});

// ─── Adaptive Weights ───────────────────────────────────────────────
console.log('\n=== Adaptive Weights ===');

test('few ratings → low personal weight', () => {
  assert(getPersonalWeight(2) <= 0.05);
});

test('many ratings → high personal weight', () => {
  assert(getPersonalWeight(50) >= 0.30);
});

test('medium ratings → medium weight', () => {
  const w = getPersonalWeight(15);
  assert(w >= 0.20 && w <= 0.40);
});

// ─── apply_diversity ────────────────────────────────────────────────
console.log('\n=== apply_diversity ===');

test('limits results per genre', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({
    score: 90 - i,
    candidate: { data: { genres: [{ id: 35 }] }, tmdb_id: i },
  }));
  assert(apply_diversity(items, 5).length <= 5);
});

test('mixed genres pass through', () => {
  const items = [
    { score: 90, candidate: { data: { genres: [{ id: 35 }] }, tmdb_id: 1 } },
    { score: 85, candidate: { data: { genres: [{ id: 28 }] }, tmdb_id: 2 } },
    { score: 80, candidate: { data: { genres: [{ id: 18 }] }, tmdb_id: 3 } },
  ];
  assertEq(apply_diversity(items, 10).length, 3);
});

// ─── Config Weights ─────────────────────────────────────────────────
console.log('\n=== Config Weights ===');

test('AI_SEARCH_WEIGHTS exist', () => {
  assert(config.AI_SEARCH_WEIGHTS);
  assert(typeof config.AI_SEARCH_WEIGHTS.query_match === 'number');
  assert(typeof config.AI_SEARCH_WEIGHTS.personal_match === 'number');
});

test('AI_SEARCH_ADAPTIVE exist', () => {
  assert(config.AI_SEARCH_ADAPTIVE);
  assert(config.AI_SEARCH_ADAPTIVE.personal_match_high > config.AI_SEARCH_ADAPTIVE.personal_match_min);
});

test('AI_RERANK constants exist', () => {
  assert(config.AI_RERANK_TOP_N > 0);
  assert(config.AI_RERANK_FINAL_N > 0);
});

// ─── Mainstream/era-aware ranking ──────────────────────────────────
console.log('\n=== Mainstream and era-aware ranking ===');

test('fallback parser detects mainstream context', () => {
  const p = fallback_parse('Посоветуй что-нибудь популярное посмотреть вечером');
  assert(p.prefer_mainstream === true);
  assert(p.prefer_hidden_gems === false);
});

test('fallback parser relaxes mainstream for hidden gems and classics', () => {
  const hidden = fallback_parse('Посоветуй малоизвестную хорошую фантастику');
  const classic = fallback_parse('Посоветуй классический фильм 70-х');
  assert(hidden.prefer_hidden_gems === true);
  assert(hidden.prefer_mainstream === false);
  assert(classic.prefer_classics === true);
  assert(classic.year_from === 1970);
  assert(classic.year_to === 1979);
});

test('vote confidence grows logarithmically', () => {
  const candidate = votes => ({ data: { vote_average: 7.5, vote_count: votes, popularity: 20 } });
  const low = calculate_vote_confidence(candidate(50));
  const acceptable = calculate_vote_confidence(candidate(500));
  const high = calculate_vote_confidence(candidate(5000));
  assert(low < acceptable && acceptable < high);
  assert(high - acceptable < acceptable - low || high - acceptable < 25, 'confidence should have diminishing returns');
});

test('popular modern title beats highly rated obscure old title', () => {
  const makeCandidate = (id, year, rating, votes, popularity) => ({
    tmdb_id: id, media_type: 'movie', title: `Movie ${id}`, genre_ids: [35],
    data: {
      id, title: `Movie ${id}`, genres: [{ id: 35, name: 'Comedy' }],
      overview: 'A complete movie overview for ranking tests.',
      keywords: { keywords: [{ id: 1, name: 'evening' }] },
      release_date: `${year}-01-01`, vote_average: rating, vote_count: votes, popularity,
      credits: { crew: [], cast: [] },
    },
  });
  const old = makeCandidate(401, 1973, 8.1, 70, 5);
  const modern = makeCandidate(402, 2018, 7.7, 15000, 80);
  assert(calculate_mainstream_score(modern) > calculate_mainstream_score(old));
  const params = { genres: ['35'], keywords: [], prefer_mainstream: true, prefer_hidden_gems: false, prefer_classics: false, prefer_recent: false };
  const userProfile = { ratedCount: 0, profile: { isSufficient: false } };
  const ranked = rank_candidates([old, modern], params, userProfile, null);
  assert(ranked[0].candidate.tmdb_id === 402);
  assert(ranked[0].components.vote_confidence > ranked[1].components.vote_confidence);
});

test('standard composition limits niche titles', () => {
  const makeCandidate = (id, mainstream) => ({
    tmdb_id: id, media_type: 'movie', title: `Movie ${id}`, genre_ids: [id],
    data: {
      id, title: `Movie ${id}`, genres: [{ id, name: `Genre ${id}` }],
      overview: 'A complete movie overview for composition tests.',
      keywords: { keywords: [{ id: 1, name: 'test' }] }, release_date: '2018-01-01',
      vote_average: mainstream ? 7.8 : 6.2, vote_count: mainstream ? 15000 : 300,
      popularity: mainstream ? 80 : 1, credits: { crew: [], cast: [] },
    },
  });
  const params = { genres: [], keywords: [], prefer_mainstream: true, prefer_hidden_gems: false, prefer_classics: false, prefer_recent: false };
  const userProfile = { ratedCount: 0, profile: { isSufficient: false } };
  const ranked = rank_candidates([
    ...Array.from({ length: 8 }, (_, i) => makeCandidate(500 + i, true)),
    ...Array.from({ length: 4 }, (_, i) => makeCandidate(600 + i, false)),
  ], params, userProfile, null);
  const selected = apply_diversity(ranked, 10, params);
  const niche = selected.filter(item => item.components.mainstream_score < config.MAINSTREAM_SCORE_MIN);
  assert(niche.length <= 2, `too many niche titles in standard top 10: ${niche.length}`);
  assert(selected.length >= 8, 'composition pass should keep a useful result set');
});

// ─── Summary ────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
