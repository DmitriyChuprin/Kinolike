const test = require('node:test');
const assert = require('node:assert');
const { featureVector, cosine, buildIslands, islandScore } = require('../../services/tasteIslands');
const { movie_data } = require('../../services/personalRecommendations');

const mk = (id, genres, keywords = []) => movie_data({
  tmdb_id: id,
  details: {
    id,
    release_date: '2010-01-01',
    genres: genres.map(genre => ({ id: genre, name: `G${genre}` })),
    keywords: { keywords: keywords.map(keyword => ({ id: keyword, name: `K${keyword}` })) },
  },
});

test('косинус одинаковых векторов равен 1', () => {
  const vector = featureVector(mk(1, [28, 878]));
  assert.ok(Math.abs(cosine(vector, vector) - 1) < 1e-9);
});

test('близнец из любимого острова получает скор выше далёкого фильма', () => {
  const liked = [mk(1, [27], [100]), mk(2, [27], [100]), mk(3, [27], [100]), mk(4, [35, 10749]), mk(5, [35, 10749]), mk(6, [35, 10749])];
  const islands = buildIslands(liked, []);
  const horror = islandScore(mk(10, [27], [100]), islands);
  const faraway = islandScore(mk(11, [36, 10752]), islands);
  assert.ok(horror > faraway, `horror=${horror} faraway=${faraway}`);
});

test('анти-остров снижает скор', () => {
  const liked = [mk(1, [27], [100]), mk(2, [27], [100])];
  const disliked = [mk(3, [27], [100]), mk(4, [27], [100])];
  const withAnti = islandScore(mk(10, [27], [100]), buildIslands(liked, disliked));
  const withoutAnti = islandScore(mk(10, [27], [100]), buildIslands(liked, []));
  assert.ok(withAnti < withoutAnti);
  assert.ok(withAnti >= 0);
});

test('пустая история не ломает построение островов', () => {
  const islands = buildIslands([], []);
  assert.deepEqual(islands, { positive: [], negative: [] });
  assert.equal(islandScore(mk(1, [28]), islands), 0);
});
