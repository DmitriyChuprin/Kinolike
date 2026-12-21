const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../../services/recommendationConfig');
const { apply_diversity } = require('../../services/personalRecommendations');

// Синтетический кандидат с заданными жанром, режиссёром и коллекцией.
function scoredItem(index, { genre, director, collection }) {
  return {
    score: 100 - index,
    candidate: {
      movie_id: index,
      title: `Фильм ${index}`,
      genres: new Set([genre]),
      directors: new Set([director]),
      collections: new Set(collection ? [collection] : []),
    },
  };
}

test('apply_diversity ограничивает число тайтлов одной коллекции', () => {
  const list = [];
  // Первые 10 проходят порог разнообразия до его включения — у них разные коллекции.
  for (let i = 0; i < 10; i += 1) {
    list.push(scoredItem(i, { genre: `genre-${i}`, director: `director-${i}`, collection: `collection-${i}` }));
  }
  // Дальше — 20 кандидатов одной франшизы с общим жанром и режиссёром.
  for (let i = 10; i < 30; i += 1) {
    list.push(scoredItem(i, { genre: 'common-genre', director: 'common-director', collection: 'franchise' }));
  }

  const selected = apply_diversity(list, 20);
  const franchiseCount = selected.filter(item => item.candidate.collections.has('franchise')).length;

  assert.ok(franchiseCount <= config.DIVERSITY.maxPerCollection);
});

test('apply_diversity без общей коллекции не режет выдачу', () => {
  const list = [];
  for (let i = 0; i < 30; i += 1) {
    list.push(scoredItem(i, { genre: `genre-${i}`, director: `director-${i}`, collection: null }));
  }

  const selected = apply_diversity(list, 20);

  assert.equal(selected.length, 20);
});
