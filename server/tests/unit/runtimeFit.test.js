const test = require('node:test');
const assert = require('node:assert/strict');
const { runtimeFitScore, build_user_profile } = require('../../services/personalRecommendations');

test('runtimeFitScore: плато в пределах ±15 минут', () => {
  assert.equal(runtimeFitScore(100, 100), 100);
  assert.equal(runtimeFitScore(115, 100), 100);
});

test('runtimeFitScore: ноль при разнице ≥ 90 минут', () => {
  assert.equal(runtimeFitScore(190, 100), 0);
  assert.equal(runtimeFitScore(300, 100), 0);
});

test('runtimeFitScore: null при отсутствии предпочтения или длительности', () => {
  assert.equal(runtimeFitScore(100, null), null);
  assert.equal(runtimeFitScore(0, 100), null);
});

test('build_user_profile: runtimePreference учитывает только оценки ≥ 7', () => {
  const watched = [
    { tmdb_id: 1, media_type: 'movie', rating: 9, runtime: 90 },
    { tmdb_id: 2, media_type: 'movie', rating: 8, runtime: 110 },
    { tmdb_id: 3, media_type: 'movie', rating: 7, runtime: 100 },
    { tmdb_id: 4, media_type: 'movie', rating: 3, runtime: 200 },
  ];

  const profile = build_user_profile(watched);

  assert.deepEqual(profile.runtimePreference, { preferred: 100, sampleSize: 3 });
});
