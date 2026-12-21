const test = require('node:test');
const assert = require('node:assert/strict');
const { keywordStems, matchesKeyword } = require('../../services/keywordStems');
const { diversifyAndBalance } = require('../../services/queryRanking');

test('keywordStems отсекает окончания и служебные слова', () => {
  assert.deepEqual(keywordStems(['врачи', 'медицина']), ['врач', 'медицин']);
  assert.deepEqual(keywordStems(['сериал', 'про', 'врачей']), ['враче']);
  assert.deepEqual(keywordStems([]), []);
});

test('matchesKeyword находит слово в другой форме', () => {
  const text = 'сериал рассказывает о команде врачей, которые ставят диагноз';
  assert.equal(matchesKeyword(text, 'врачи'), true);
  assert.equal(matchesKeyword(text, 'медицина'), false);
  assert.equal(matchesKeyword(text, ''), false);
});

test('diversifyAndBalance возвращает выдачу по убыванию score при квоте по типу', () => {
  const items = [
    { media_type: 'movie', score: 60, genres: [{ id: 1 }] },
    { media_type: 'tv', score: 80, genres: [{ id: 2 }] },
    { media_type: 'movie', score: 70, genres: [{ id: 3 }] },
    { media_type: 'tv', score: 50, genres: [{ id: 4 }] },
  ];
  const result = diversifyAndBalance(items, { content_type: 'both' }, 4);
  assert.deepEqual(result.map((item) => item.score), [80, 70, 60, 50]);
});
