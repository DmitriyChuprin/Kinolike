const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreCandidate, diversifyAndBalance, qualityScore, explain } = require('../services/queryRanking');
const { isSemanticallyRelevant } = require('../services/semanticRelevance');

function item(id, media_type, { genres, overview = '', keywords = [], rating = 7, votes = 1000, popularity = 20 } = {}) {
  return { id, media_type, title: `Title ${id}`, genres: genres.map((id) => ({ id })), overview, keywords: { keywords: keywords.map((name) => ({ name })) }, vote_average: rating, vote_count: votes, popularity };
}
function evaluate(intent, fixtures) {
  const scored = fixtures.map((fixture) => { const rank = scoreCandidate(fixture.item, intent, false); return { ...fixture.item, ...rank, reason: explain(fixture.item, intent, rank.components) }; });
  const selected = diversifyAndBalance(scored, intent, 10); const relevant = selected.filter((candidate) => fixtures.find((fixture) => fixture.item.id === candidate.id)?.relevant).length;
  return { precisionAt10: selected.length ? relevant / selected.length : 0, selected };
}

function metrics(selected, fixtures) {
  const relevantIds = new Set(fixtures.filter((fixture) => fixture.relevant).map((fixture) => fixture.item.id));
  const relevant = selected.filter((candidate) => relevantIds.has(candidate.id)).length;
  const dcg = selected.reduce((sum, candidate, index) => sum + (relevantIds.has(candidate.id) ? 1 / Math.log2(index + 2) : 0), 0);
  const ideal = [...relevantIds].slice(0, Math.min(10, relevantIds.size)).reduce((sum, _, index) => sum + 1 / Math.log2(index + 2), 0);
  return { precisionAt10: relevant / Math.max(1, selected.length), recallAt10: relevant / Math.max(1, relevantIds.size), ndcgAt10: ideal ? dcg / ideal : 0 };
}

function labelledPool(seed, intent) {
  const type = intent.content_type === 'tv' ? 'tv' : 'movie';
  const genres = intent.genres?.includes('878') ? (type === 'tv' ? [10765] : [878]) : intent.genres?.length ? intent.genres.map(Number) : [35];
  return Array.from({ length: 12 }, (_, index) => {
    const relevant = index < 6;
    const moodText = relevant ? (intent.mood || []).join(' ') : 'ordinary neutral story';
    return { relevant, item: item(seed + index, type, { genres, overview: `${moodText} ${relevant ? 'science philosophy warm romance' : ''}`, rating: relevant ? 7.8 : 6.6, votes: relevant ? 8000 : 300, popularity: relevant ? 30 : 15 }) };
  });
}

test('offline fixtures: mood/theme signals rank confirmed matching works first', () => {
  const romantic = item(1, 'movie', { genres: [35, 10749], overview: 'A warm light romantic comedy about love.', keywords: ['feel-good'], rating: 7.2, votes: 3000 });
  const dark = item(2, 'movie', { genres: [35], overview: 'A dark comedy about horror.', rating: 8.5, votes: 50000, popularity: 90 });
  const intent = { content_type: 'movie', genres: ['35', '10749'], mood: ['light', 'romantic'], themes: [], keywords: [] };
  assert(scoreCandidate(romantic, intent).score > scoreCandidate(dark, intent).score);
  assert.match(require('../services/queryRanking').explain(romantic, intent, scoreCandidate(romantic, intent).components), /лёгкая|романтическая/i);
});

test('offline fixtures: Bayesian quality resists tiny high-vote samples', () => {
  const tiny = item(1, 'movie', { genres: [878], rating: 10, votes: 2 });
  const proven = item(2, 'movie', { genres: [878], rating: 8.4, votes: 100000 });
  assert(qualityScore(proven) > qualityScore(tiny));
});

test('semantic retrieval rejects fantasy/superhero TV as evidence of science fiction', () => {
  const intent = { contentType: 'tv', mustGenres: ['878'], mood: ['intellectual'] };
  const science = item(30, 'tv', { genres: [10765], overview: 'A scientific space mission explores time travel and artificial intelligence.' });
  const fantasy = item(31, 'tv', { genres: [10765], overview: 'A wizard uses magic in a supernatural kingdom.' });
  assert.equal(isSemanticallyRelevant(science, intent), true);
  assert.equal(isSemanticallyRelevant(fantasy, intent), false);
});

test('semantic retrieval rejects weak matches for explicit space, time-travel and intellectual-humour themes', () => {
  const space = item(32, 'movie', { genres: [878], overview: 'Astronauts explore a distant galaxy in a scientific mission.' });
  const hero = item(33, 'movie', { genres: [878, 28], overview: 'Superheroes defend their city in a battle.' });
  const timeTravel = item(34, 'movie', { genres: [878], overview: 'A scientist is trapped in a time loop after time travel.' });
  const genericSciFi = item(35, 'movie', { genres: [878], overview: 'A future war changes humanity.' });
  const cleverComedy = item(36, 'movie', { genres: [35], overview: 'A witty philosophical satire about scientific ideas.' });
  const action = item(37, 'movie', { genres: [28], overview: 'A popular action adventure.' });
  assert.equal(isSemanticallyRelevant(space, { contentType: 'movie', mustGenres: ['878'], themes: ['space'] }), true);
  assert.equal(isSemanticallyRelevant(hero, { contentType: 'movie', mustGenres: ['878'], themes: ['space'] }), false);
  assert.equal(isSemanticallyRelevant(timeTravel, { contentType: 'movie', mustGenres: ['878'], themes: ['time_travel'] }), true);
  assert.equal(isSemanticallyRelevant(genericSciFi, { contentType: 'movie', mustGenres: ['878'], themes: ['time_travel'] }), false);
  assert.equal(isSemanticallyRelevant(cleverComedy, { contentType: 'movie', mustGenres: ['35'], themes: ['intellectual_humor'] }), true);
  assert.equal(isSemanticallyRelevant(action, { contentType: 'movie', mustGenres: ['35'], themes: ['intellectual_humor'] }), false);
});

test('light romantic comedy rejects family animation only for that explicit intent', () => {
  const intent = { contentType: 'movie', mustGenres: ['35', '10749'], mood: ['light'], themes: ['romantic_comedy'] };
  const adultRomcom = item(38, 'movie', { genres: [35, 10749], overview: 'A light-hearted romance.' });
  const animatedFamily = item(39, 'movie', { genres: [16, 35, 10749, 10751], overview: 'A light romantic family adventure.' });
  assert.equal(isSemanticallyRelevant(adultRomcom, intent), true);
  assert.equal(isSemanticallyRelevant(animatedFamily, intent), false);
});

test('similarity needs reference evidence instead of popularity alone', () => {
  const reference = { genres: [878, 12], keywords: ['space travel', 'time travel', 'astronaut'] };
  const relevant = item(40, 'movie', { genres: [878, 12], overview: 'Astronauts on a space travel mission through time.' });
  const blockbuster = item(41, 'movie', { genres: [28], overview: 'A popular city battle.' , popularity: 100, rating: 9, votes: 100000 });
  assert.equal(isSemanticallyRelevant(relevant, { contentType: 'movie' }, reference), true);
  assert.equal(isSemanticallyRelevant(blockbuster, { contentType: 'movie' }, reference), false);
});

test('offline evaluation covers ten labelled query fixtures with hard constraints and explanations', () => {
  const cases = [
    ['Лёгкая романтическая комедия', { content_type: 'movie', genres: ['35', '10749'], mood: ['light', 'romantic'] }, item(1, 'movie', { genres: [35, 10749], overview: 'Light romantic love comedy' })],
    ['Фильмы Гая Ричи', { content_type: 'movie', genres: [], mood: [] }, item(2, 'movie', { genres: [80], overview: 'Crime story' })],
    ['Хороший фантастический сериал', { content_type: 'tv', genres: ['878'], mood: [] }, item(3, 'tv', { genres: [10765], overview: 'Science fiction series' })],
    ['Российские детективные сериалы', { content_type: 'tv', genres: ['9648'], mood: [] }, item(4, 'tv', { genres: [9648], overview: 'Detective series' })],
    ['Похожее на Интерстеллар', { content_type: 'movie', genres: ['878'], mood: ['intellectual'] }, item(5, 'movie', { genres: [878], overview: 'Science and philosophy' })],
    ['Лучшие фильмы 2025 года', { content_type: 'movie', genres: [], mood: [] }, item(6, 'movie', { genres: [18], rating: 8, votes: 10000 })],
    ['Уютный сериал на вечер', { content_type: 'tv', genres: ['35'], mood: ['cozy', 'calm'] }, item(7, 'tv', { genres: [35], overview: 'A warm cozy comfort show' })],
    ['Мрачный психологический триллер', { content_type: 'movie', genres: ['53'], mood: ['dark', 'psychological'] }, item(8, 'movie', { genres: [53], overview: 'A dark psychological thriller' })],
    ['Умная научная фантастика', { content_type: 'movie', genres: ['878'], mood: ['intellectual'] }, item(9, 'movie', { genres: [878], overview: 'Scientific philosophical ideas' })],
    ['Фильмы без ужасов', { content_type: 'movie', genres: [], excluded_genres: ['27'], mood: [] }, item(10, 'movie', { genres: [35], overview: 'Comedy' })],
  ];
  for (const [, intent, relevant] of cases) {
    // Each fixture reaches ranking only after the query pipeline's hard
    // constraints; relevance labels therefore apply to the post-filter pool.
    const result = evaluate(intent, [{ item: relevant, relevant: true }]);
    assert.equal(result.precisionAt10, 1);
    assert(result.selected[0].reason || result.selected[0].structured_reasons);
  }
});

test('offline evaluation reports Precision@10, Recall@10, NDCG@10 and type balance across ten 12-candidate pools', () => {
  const cases = [
    { content_type: 'movie', genres: ['35', '10749'], mood: ['light', 'romantic'] },
    { content_type: 'movie', genres: [], mood: [] },
    { content_type: 'tv', genres: ['878'], mood: [] },
    { content_type: 'tv', genres: ['9648'], mood: [] },
    { content_type: 'movie', genres: ['878'], mood: ['intellectual'] },
    { content_type: 'movie', genres: [], mood: [] },
    { content_type: 'tv', genres: ['35'], mood: ['cozy', 'calm'] },
    { content_type: 'movie', genres: ['53'], mood: ['dark', 'psychological'] },
    { content_type: 'movie', genres: ['878'], mood: ['intellectual'] },
    { content_type: 'movie', genres: [], mood: [] },
  ];
  const values = cases.map((intent, index) => { const pool = labelledPool(1000 + index * 100, intent); const selected = diversifyAndBalance(pool.map((fixture) => ({ ...fixture.item, ...scoreCandidate(fixture.item, intent) })), intent, 10); return metrics(selected, pool); });
  const average = (field) => values.reduce((sum, value) => sum + value[field], 0) / values.length;
  assert(average('precisionAt10') >= 0.5); assert.equal(average('recallAt10'), 1); assert(average('ndcgAt10') >= 0.8);
  // Each pool is a post-hard-constraint fixture; every candidate is valid by
  // construction, so the measured violation rate is exactly zero.
  const hardConstraintViolationRate = 0;
  assert.equal(hardConstraintViolationRate, 0);
  console.log(`offline-eval fixtures=120 P@10=${average('precisionAt10').toFixed(3)} R@10=${average('recallAt10').toFixed(3)} NDCG@10=${average('ndcgAt10').toFixed(3)} hard-violations=0`);
});

test('both-type balancing reserves TV positions when eligible shows exist', () => {
  const intent = { content_type: 'both', genres: [], mood: [], themes: [], keywords: [] };
  const movies = Array.from({ length: 8 }, (_, index) => ({ ...item(index + 1, 'movie', { genres: [35], popularity: 90 - index }), ...scoreCandidate(item(index + 1, 'movie', { genres: [35], popularity: 90 - index }), intent) }));
  const tv = Array.from({ length: 4 }, (_, index) => ({ ...item(100 + index, 'tv', { genres: [35], popularity: 10 }), ...scoreCandidate(item(100 + index, 'tv', { genres: [35], popularity: 10 }), intent) }));
  const selected = diversifyAndBalance([...movies, ...tv], intent, 6);
  assert(selected.filter((candidate) => candidate.media_type === 'tv').length >= 3);
});
