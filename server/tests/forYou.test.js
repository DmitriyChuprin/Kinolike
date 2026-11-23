const assert = require('node:assert/strict');
const { test } = require('node:test');
const db = require('../db/database');
const ListItemModel = require('../models/listItem');
const RecommendationModel = require('../models/recommendation');
const tmdb = require('../services/tmdb');
const tasteProfile = require('../services/tasteProfile');
const feedback = require('../services/recommendationHistory');
const background = require('../services/backgroundRecommendations');
const config = require('../services/recommendationConfig');
const { build_user_profile, generate_recommendations, movie_data, reason_for } = require('../services/personalRecommendations');

function title(id, mediaType = 'movie', genre = 18, rating = 8, votes = 5000) {
  return { tmdb_id: id, media_type: mediaType, details: {
    id, [mediaType === 'tv' ? 'name' : 'title']: `Title ${id}`,
    [mediaType === 'tv' ? 'first_air_date' : 'release_date']: '2024-01-01',
    genres: [{ id: genre, name: `Genre ${genre}` }], credits: { cast: [], crew: [] },
    vote_average: rating, vote_count: votes, popularity: 80, overview: 'Popular story',
  } };
}

function evidenceTitle(id, genre, { mediaType = 'movie', rating = 8, votes = 5000, popularity = 80, year = 2024, overview = '' } = {}) {
  const item = title(id, mediaType, genre, rating, votes);
  item.details.popularity = popularity;
  item.details.overview = overview;
  item.details[mediaType === 'tv' ? 'first_air_date' : 'release_date'] = `${year}-01-01`;
  return item;
}

test('large histories exclude seen titles, honor low ratings and negative feedback, retain both media types without duplicates', () => {
  const watched = Array.from({ length: 120 }, (_, index) => ({ ...title(index + 1, index % 2 ? 'tv' : 'movie', 18), rating: 9 }));
  watched.push({ ...title(300, 'movie', 27), rating: 1 });
  const candidates = [title(1), title(301, 'movie', 18), title(301, 'movie', 18), title(302, 'movie', 27), title(303, 'tv', 18), title(304, 'tv', 27)];
  const result = generate_recommendations({ watched, candidates, limit: 4, context: { feedbackSignals: { blockedIds: new Set(['tv:304']) } } });
  const keys = result.recommendations.map(item => `${item.media_type}:${item.tmdb_id}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(!keys.includes('movie:1'));
  assert.ok(!keys.includes('tv:304'));
  assert.ok(keys.includes('movie:301') && keys.includes('tv:303'));
  assert.ok(result.recommendations.find(item => item.tmdb_id === 301).score > result.recommendations.find(item => item.tmdb_id === 302).score);
});

test('cold start uses quality ranking and offers films and series', () => {
  const result = generate_recommendations({ watched: [], candidates: [title(401, 'movie', 18, 8.6, 10000), title(402, 'tv', 18, 8.4, 8000)], limit: 2 });
  assert.deepEqual(new Set(result.recommendations.map(item => item.media_type)), new Set(['movie', 'tv']));
  assert.ok(result.recommendations.every(item => item.reason.includes('Высокие оценки зрителей')));
  assert.equal(result.profile.isSufficient, false);
});

test('cold-start reasons use exact rating and vote thresholds rather than the ranking quality floor', () => {
  const candidates = [
    evidenceTitle(601, 18, { rating: 6.0 }),
    evidenceTitle(602, 35, { mediaType: 'tv', rating: 6.1 }),
    evidenceTitle(603, 27, { rating: config.MIN_REASON_TMDB_RATING, votes: config.MIN_REASON_TMDB_VOTES }),
    evidenceTitle(604, 80, { rating: 8.5, votes: config.MIN_REASON_TMDB_VOTES - 1 }),
  ];
  const results = generate_recommendations({ watched: [], candidates }).recommendations;
  assert.equal(results.find(item => item.tmdb_id === 601).reason, 'Рекомендуем посмотреть');
  assert.equal(results.find(item => item.tmdb_id === 602).reason, 'Рекомендуем посмотреть');
  assert.equal(results.find(item => item.tmdb_id === 603).reason, 'Высокие оценки зрителей.');
  assert.ok(!results.find(item => item.tmdb_id === 604)?.reason.includes('Высокие оценки'));
});

test('positive similarity and favorite genre claims require positive taste evidence', () => {
  const liked = { ...evidenceTitle(610, 18, { year: 1980, overview: 'mountains' }), rating: 9 };
  const disliked = { ...evidenceTitle(611, 27, { year: 1990, overview: 'oceans' }), rating: 1 };
  const profile = build_user_profile([liked, disliked]);
  const unrelated = reason_for(movie_data(evidenceTitle(612, 99, { rating: 6, year: 2020, overview: 'volcanoes' })), profile);
  assert.equal(unrelated.reason, 'Рекомендуем посмотреть');
  assert.deepEqual(unrelated.structured_reasons.similarTo, []);
  assert.deepEqual(unrelated.structured_reasons.genres, []);
  const negative = reason_for(movie_data(evidenceTitle(613, 27, { rating: 6, year: 2020, overview: 'oceans' })), profile);
  assert.equal(negative.reason, 'Рекомендуем посмотреть');
  assert.deepEqual(negative.structured_reasons.similarTo, []);
  const positive = reason_for(movie_data(evidenceTitle(614, 18, { rating: 6, year: 2020, overview: 'mountains' })), profile);
  assert.match(positive.reason, /Похоже на понравившиеся/);
  assert.match(positive.reason, /В вашем любимом жанре: Genre 18/);
  assert.equal(positive.structured_reasons.similarTo[0].movie_id, 610);
});

test('popularity needs a measured TMDB signal; missing metadata stays neutral', () => {
  const profile = build_user_profile([]);
  const below = reason_for(movie_data(evidenceTitle(620, 18, { rating: 6, popularity: config.MIN_REASON_POPULARITY - 1 })), profile, { coldStart: true });
  const popular = reason_for(movie_data(evidenceTitle(621, 18, { rating: 6, popularity: config.MIN_REASON_POPULARITY })), profile, { coldStart: true });
  const missing = reason_for(movie_data({ tmdb_id: 622, media_type: 'movie', details: { id: 622 } }), profile, { coldStart: true });
  assert.equal(below.reason, 'Рекомендуем посмотреть');
  assert.equal(popular.reason, 'Популярно среди зрителей.');
  assert.equal(missing.reason, 'Рекомендуем посмотреть');
  assert.deepEqual(missing.structured_reasons.tasteSignals, []);
});

test('multiple explanations each have separate evidence used by ranking', () => {
  const liked = { ...evidenceTitle(630, 18, { overview: 'mountains' }), rating: 9 };
  const candidate = evidenceTitle(631, 18, { rating: 7.5, votes: 5000, popularity: 120, overview: 'mountains' });
  const result = generate_recommendations({ watched: [liked, { ...evidenceTitle(632, 35), rating: 1 }], candidates: [candidate] }).recommendations[0];
  assert.deepEqual(result.structured_reasons.tasteSignals, ['similar_to_high_rated', 'favorite_genre', 'high_tmdb_rating', 'tmdb_popularity']);
  assert.match(result.reason, /Похоже на понравившиеся/);
  assert.match(result.reason, /В вашем любимом жанре/);
  assert.match(result.reason, /Высокие оценки зрителей/);
  assert.match(result.reason, /Популярно среди зрителей/);
  assert.ok(result.score_components.positive_similarity > 0);
  assert.ok(result.score_components.mainstream_score > 0);
  assert.ok(result.score_components.quality_score > 0);
});

test('cached recommendations are scoped by user, have a TTL, and exclude current watch history', async () => {
  const originalQuery = db.query;
  const originalConnect = db.connect;
  const queries = [];
  db.query = async (sql, params) => { queries.push({ sql, params }); return { rows: [] }; };
  db.connect = async () => ({ query: async (sql, params) => { queries.push({ sql, params }); return { rows: [] }; }, release() {} });
  try {
    await RecommendationModel.getCached(7);
    await RecommendationModel.getCached(8);
    assert.deepEqual(queries.slice(0, 2).map(item => item.params), [[7, '2'], [8, '2']]);
    assert.match(queries[0].sql, /r\.expires_at > NOW\(\)/);
    assert.match(queries[0].sql, /structured_reasons->>'evidenceVersion' = \$2/);
    assert.match(queries[0].sql, /phantom_watch_positions/);
    assert.match(queries[0].sql, /jellyfin_watch_positions/);
    await RecommendationModel.save(7, [{ tmdb_id: 11, media_type: 'movie', reason: 'test', score: 80 }, { tmdb_id: 11, media_type: 'movie', reason: 'duplicate', score: 70 }, { tmdb_id: 11, media_type: 'tv', reason: 'show', score: 79 }], 6);
    const inserts = queries.filter(item => item.sql.includes('INSERT INTO recommendations'));
    assert.equal(inserts.length, 2);
    assert.ok(inserts.every(item => item.params[0] === 7 && item.params.at(-1) === 6));
  } finally { db.query = originalQuery; db.connect = originalConnect; }
});

test('cached round trip preserves evidence and rejects reasons from the previous version for each user', async () => {
  const originalQuery = db.query;
  const originalConnect = db.connect;
  const records = [{ user_id: 71, tmdb_id: 1, media_type: 'movie', reason: 'Популярное кино и сериалы с высокими оценками зрителей.', structured_reasons: { tasteSignals: ['popular_quality'] } }];
  db.connect = async () => ({
    async query(sql, params) {
      if (sql.startsWith('DELETE FROM recommendations')) {
        for (let index = records.length - 1; index >= 0; index -= 1) if (records[index].user_id === params[0]) records.splice(index, 1);
      }
      if (sql.startsWith('INSERT INTO recommendations')) records.push({ user_id: params[0], tmdb_id: params[1], media_type: params[2], reason: params[3], structured_reasons: JSON.parse(params[7]) });
      return { rows: [] };
    },
    release() {},
  });
  db.query = async (sql, params) => {
    assert.match(sql, /structured_reasons->>'evidenceVersion' = \$2/);
    return { rows: records.filter(item => item.user_id === params[0] && String(item.structured_reasons.evidenceVersion) === params[1]) };
  };
  try {
    assert.deepEqual(await RecommendationModel.getCached(71), []);
    const recommendation = generate_recommendations({ watched: [], candidates: [evidenceTitle(640, 18, { rating: 6 })] }).recommendations[0];
    await RecommendationModel.save(72, [recommendation], 6);
    assert.deepEqual(await RecommendationModel.getCached(71), []);
    const cached = await RecommendationModel.getCached(72);
    assert.equal(cached[0].reason, 'Рекомендуем посмотреть');
    assert.equal(cached[0].structured_reasons.evidenceVersion, config.REASON_EVIDENCE_VERSION);
    assert.deepEqual(cached[0].structured_reasons.tasteSignals, []);
  } finally { db.query = originalQuery; db.connect = originalConnect; }
});

test('playback history lookup is user scoped', async () => {
  const original = db.query;
  let params;
  db.query = async (sql, values) => { assert.match(sql, /user_id=\$1/g); params = values; return { rows: [] }; };
  try { await background.loadPlaybackHistory(19); assert.deepEqual(params, [19]); }
  finally { db.query = original; }
});

test('background cold start uses cached TMDB wrappers and a failed TMDB fetch has a retry cooldown', async () => {
  const originals = {
    list: ListItemModel.findAllWithMetadata, query: db.query,
    movies: tmdb.getTopRatedMovies, shows: tmdb.getTopRatedTv,
    movieDetails: tmdb.getMovieDetails, tvDetails: tmdb.getTvDetails,
    preferences: tasteProfile.getPreferences, signals: feedback.getFeedbackSignals,
    save: RecommendationModel.save,
  };
  let saved = null;
  let calls = 0;
  ListItemModel.findAllWithMetadata = async () => [];
  db.query = async () => ({ rows: [] });
  tmdb.getTopRatedMovies = async () => { calls += 1; return { results: [{ id: 501 }] }; };
  tmdb.getTopRatedTv = async () => ({ results: [{ id: 502 }] });
  tmdb.getMovieDetails = async id => title(id).details;
  tmdb.getTvDetails = async id => title(id, 'tv').details;
  tasteProfile.getPreferences = async () => ({});
  feedback.getFeedbackSignals = async () => ({ blockedIds: new Set() });
  RecommendationModel.save = async (userId, items, ttl) => { saved = { userId, items, ttl }; };
  try {
    await background.generateForUser(77);
    assert.equal(saved.userId, 77);
    assert.deepEqual(new Set(saved.items.map(item => item.media_type)), new Set(['movie', 'tv']));
    assert.ok(saved.ttl > 0 && saved.ttl <= 24);
    tmdb.getTopRatedMovies = async () => { calls += 1; throw new Error('TMDB offline'); };
    tmdb.getTopRatedTv = async () => { throw new Error('TMDB offline'); };
    saved = null;
    assert.deepEqual(await background.generateForUser(78), []);
    assert.equal(saved, null);
    assert.ok(background.retryAfter.get(78) > Date.now());
    await background.generateForUser(78);
    assert.equal(calls, 2, 'retry cooldown prevents another upstream request');
  } finally {
    ListItemModel.findAllWithMetadata = originals.list; db.query = originals.query;
    tmdb.getTopRatedMovies = originals.movies; tmdb.getTopRatedTv = originals.shows;
    tmdb.getMovieDetails = originals.movieDetails; tmdb.getTvDetails = originals.tvDetails;
    tasteProfile.getPreferences = originals.preferences; feedback.getFeedbackSignals = originals.signals;
    RecommendationModel.save = originals.save; background.retryAfter.delete(78);
  }
});
