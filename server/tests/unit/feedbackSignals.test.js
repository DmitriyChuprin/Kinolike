const test = require('node:test');
const assert = require('node:assert');
const { buildSignalsFromRows, adjustmentFor } = require('../../services/recommendationHistory');
const { movie_data } = require('../../services/personalRecommendations');

const movie = (overrides = {}) => movie_data({
  tmdb_id: overrides.tmdb_id || 1,
  details: {
    id: overrides.tmdb_id || 1,
    release_date: overrides.release_date || '1994-09-23',
    genres: overrides.genres || [],
    belongs_to_collection: overrides.collection,
    credits: { crew: [], cast: [] },
  },
});

const row = (overrides = {}) => ({
  tmdb_id: overrides.tmdb_id || 1,
  media_type: 'movie',
  action: overrides.action || 'not_interested',
  reason: overrides.reason || null,
  created_at: overrides.created_at || new Date(),
  data: overrides.data || {},
});

test('not_now исключает фильм на 14 дней и не создаёт вкусовых штрафов', () => {
  const fresh = buildSignalsFromRows([row({ tmdb_id: 5, action: 'hide', reason: 'not_now', data: { genres: [{ id: 28 }] } })]);
  assert.ok(fresh.blockedIds.has('movie:5'));
  assert.equal(fresh.genres.size, 0);

  const stale = buildSignalsFromRows([row({ tmdb_id: 5, action: 'hide', reason: 'not_now', created_at: new Date(Date.now() - 30 * 864e5) })]);
  assert.equal(stale.blockedIds.has('movie:5'), false);
});

test('already_seen блокирует франшизу, но не трогает вкус', () => {
  const signals = buildSignalsFromRows([
    row({ tmdb_id: 603, action: 'hide', reason: 'already_seen', data: { genres: [{ id: 28 }], belongs_to_collection: { id: 2344 } } }),
  ]);
  assert.ok(signals.blockedIds.has('movie:603'));
  assert.ok(signals.blockedCollections.has('2344'));
  assert.equal(signals.genres.size, 0);
});

test('too_old даёт штраф только десятилетию этого фильма', () => {
  const signals = buildSignalsFromRows([row({ tmdb_id: 1, reason: 'too_old', data: { release_date: '1994-09-23' } })]);
  assert.deepEqual([...signals.decades], [[1990, -1]]);
  const sameDecade = adjustmentFor(movie({ tmdb_id: 9, release_date: '1996-01-01' }), signals);
  const otherDecade = adjustmentFor(movie({ tmdb_id: 10, release_date: '2003-01-01' }), signals);
  assert.ok(sameDecade.adjustment < 0);
  assert.equal(otherDecade.adjustment, 0);
});

test('дизлайк жанра бьёт по жанру, а не по году', () => {
  const signals = buildSignalsFromRows([row({ tmdb_id: 2, reason: 'disliked_genre', data: { genres: [{ id: 27 }] } })]);
  const horror = movie({ tmdb_id: 11, genres: [{ id: 27, name: 'Ужасы' }], release_date: '2015-01-01' });
  const comedy = movie({ tmdb_id: 12, genres: [{ id: 35, name: 'Комедия' }], release_date: '2015-01-01' });
  assert.ok(adjustmentFor(horror, signals).adjustment < 0);
  assert.equal(adjustmentFor(comedy, signals).adjustment, 0);
});

test('кандидат из заблокированной франшизы получает штраф', () => {
  const signals = buildSignalsFromRows([row({ tmdb_id: 603, reason: 'already_seen', data: { belongs_to_collection: { id: 2344 } } })]);
  const sequel = movie({ tmdb_id: 604, release_date: '2003-05-15', collection: { id: 2344, name: 'The Matrix Collection' } });
  assert.ok(adjustmentFor(sequel, signals).adjustment < 0);
});

test('unknown исключает фильм и не даёт вкусовых штрафов', () => {
  const signals = buildSignalsFromRows([row({ tmdb_id: 3, reason: 'unknown', data: { genres: [{ id: 28 }] } })]);
  assert.ok(signals.blockedIds.has('movie:3'));
  assert.equal(signals.genres.size, 0);
  assert.ok(signals.unknownPenalty > 0);
});
