const assert = require('node:assert/strict');
const { test } = require('node:test');
const db = require('../db/database');
const ListItemModel = require('../models/listItem');
const RecommendationModel = require('../models/recommendation');
const tmdb = require('../services/tmdb');
const tasteProfile = require('../services/tasteProfile');
const feedback = require('../services/recommendationHistory');
const background = require('../services/backgroundRecommendations');
const { generate_recommendations } = require('../services/personalRecommendations');

function title(id, mediaType = 'movie', genre = 18, rating = 8, votes = 5000) {
  return { tmdb_id: id, media_type: mediaType, details: {
    id, [mediaType === 'tv' ? 'name' : 'title']: `Title ${id}`,
    [mediaType === 'tv' ? 'first_air_date' : 'release_date']: '2024-01-01',
    genres: [{ id: genre, name: `Genre ${genre}` }], credits: { cast: [], crew: [] },
    vote_average: rating, vote_count: votes, popularity: 80, overview: 'Popular story',
  } };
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
  assert.ok(result.recommendations.every(item => /высокими оценками/.test(item.reason)));
  assert.equal(result.profile.isSufficient, false);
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
    assert.deepEqual(queries.slice(0, 2).map(item => item.params), [[7], [8]]);
    assert.match(queries[0].sql, /r\.expires_at > NOW\(\)/);
    assert.match(queries[0].sql, /phantom_watch_positions/);
    assert.match(queries[0].sql, /jellyfin_watch_positions/);
    await RecommendationModel.save(7, [{ tmdb_id: 11, media_type: 'movie', reason: 'test', score: 80 }, { tmdb_id: 11, media_type: 'movie', reason: 'duplicate', score: 70 }, { tmdb_id: 11, media_type: 'tv', reason: 'show', score: 79 }], 6);
    const inserts = queries.filter(item => item.sql.includes('INSERT INTO recommendations'));
    assert.equal(inserts.length, 2);
    assert.ok(inserts.every(item => item.params[0] === 7 && item.params.at(-1) === 6));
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
