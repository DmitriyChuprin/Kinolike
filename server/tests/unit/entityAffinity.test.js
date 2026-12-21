const test = require('node:test');
const assert = require('node:assert');
const { buildEntityAffinity, entityKeysOf, affinityScore } = require('../../services/entityAffinity');
const { movie_data } = require('../../services/personalRecommendations');

const mk = (id, rating, collectionId, year = '2000-01-01') => movie_data({
  tmdb_id: id,
  rating,
  details: {
    id,
    release_date: year,
    belongs_to_collection: collectionId ? { id: collectionId, name: `C${collectionId}` } : undefined,
    genres: [{ id: 28, name: 'Action' }],
    credits: { crew: [{ id: 1, name: 'Director', job: 'Director' }], cast: [{ id: 2, name: 'Actor' }] },
  },
});

test('entityKeysOf перечисляет жанр, франшизу, студию, человека и десятилетие', () => {
  const keys = entityKeysOf(mk(1, 9, 7, '1999-03-31'));
  assert.ok(keys.includes('genre:28'));
  assert.ok(keys.includes('collection:7'));
  assert.ok(keys.includes('director:1'));
  assert.ok(keys.includes('actor:2'));
  assert.ok(keys.includes('decade:1990'));
});

test('инерция не даёт одной оценки утопить франшизу', () => {
  const rated = [mk(100, 9, 7), mk(101, 9, 7), mk(102, 9, 7), mk(200, 3, 7)];
  const affinity = buildEntityAffinity(rated, { baseline: 8 });
  assert.ok(Math.abs(affinity.get('collection:7')) < 0.4);
});

test('репутация сущности — по всем её фильмам', () => {
  const rated = [mk(1, 10, null), mk(2, 6, null)];
  const affinity = buildEntityAffinity(rated, { baseline: 8 });
  assert.ok(Math.abs(affinity.get('genre:28')) < 1e-9);
});

test('affinityScore возвращает null, если истории по сущностям нет', () => {
  const rated = [mk(1, 9, 7)];
  const affinity = buildEntityAffinity(rated, { baseline: 8 });
  const stranger = movie_data({ tmdb_id: 5, details: { id: 5, genres: [{ id: 99, name: 'X' }], release_date: '2010-01-01' } });
  assert.equal(affinityScore(stranger, affinity), null);
  assert.ok(affinityScore(mk(6, 9, 7), affinity) > 0);
});
