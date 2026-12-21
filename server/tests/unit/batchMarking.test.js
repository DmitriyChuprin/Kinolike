const test = require('node:test');
const assert = require('node:assert');
const { generate_recommendations } = require('../../services/personalRecommendations');

const film = (id, rating, extra = {}) => ({
  tmdb_id: id,
  media_type: 'movie',
  rating,
  source: extra.source || 'user',
  details: {
    id,
    title: `Film ${id}`,
    release_date: extra.release_date || '2010-01-01',
    genres: extra.genres || [{ id: 28, name: 'боевик' }],
    credits: { crew: [], cast: [] },
    vote_average: 7.5,
    vote_count: 5000,
  },
});

test('batch-отметки не попадают в профиль вкуса и не выводятся в ленту', () => {
  const rated = [film(1, 9, { genres: [{ id: 35, name: 'комедия' }] }), film(2, 8, { genres: [{ id: 35, name: 'комедия' }] })];
  const batch = [
    film(50, 10, { source: 'batch', genres: [{ id: 27, name: 'ужасы' }] }),
    film(51, 10, { source: 'batch', genres: [{ id: 27, name: 'ужасы' }] }),
  ];
  const candidates = [film(100, null), film(50, null)];

  const withBatch = generate_recommendations({
    watched: [...rated, ...batch],
    candidates,
    context: { profileWatched: rated },
  });
  const clean = generate_recommendations({ watched: rated, candidates });

  assert.equal(withBatch.profile.ratedMovies.length, clean.profile.ratedMovies.length);
  assert.deepEqual([...withBatch.profile.features.genres], [...clean.profile.features.genres]);
  assert.equal(withBatch.profile.features.genres.has('27'), false);
  assert.equal(withBatch.recommendations.some(item => item.tmdb_id === 50), false);
});

test('batch-отметка исключает фильм из выдачи', () => {
  const rated = [film(1, 9)];
  const candidates = [film(100, null), film(101, null)];
  const result = generate_recommendations({
    watched: [...rated, film(100, null, { source: 'batch' })],
    candidates,
    context: { profileWatched: rated },
  });
  assert.deepEqual(result.recommendations.map(item => item.tmdb_id), [101]);
});
