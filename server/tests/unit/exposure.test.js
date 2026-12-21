const test = require('node:test');
const assert = require('node:assert/strict');
const { buildExposureIndex, exposurePenalty, pickExplorationSlots, keyOf } = require('../../services/recommendationExposure');
const config = require('../../services/recommendationConfig');

const NOW = new Date('2026-12-21T12:00:00Z').getTime();
const daysAgo = days => new Date(NOW - days * 86400000);

test('buildExposureIndex считает показы и отмечает открытие', () => {
  const index = buildExposureIndex([
    { tmdb_id: 1, media_type: 'movie', shown_at: daysAgo(1), opened_at: null },
    { tmdb_id: 1, media_type: 'movie', shown_at: daysAgo(2), opened_at: null },
    { tmdb_id: 2, media_type: 'tv', shown_at: daysAgo(1), opened_at: daysAgo(1) },
  ]);
  assert.equal(index.get('movie:1').shows, 2);
  assert.equal(index.get('movie:1').opened, false);
  assert.equal(index.get('tv:2').opened, true);
  assert.equal(keyOf({ movie_id: 1, media_type: 'movie' }), 'movie:1');
});

test('свежий показ без открытия даёт штраф, открытый тайтл — нет', () => {
  const index = buildExposureIndex([
    { tmdb_id: 1, media_type: 'movie', shown_at: daysAgo(1), opened_at: null },
    { tmdb_id: 2, media_type: 'movie', shown_at: daysAgo(1), opened_at: daysAgo(1) },
  ]);
  assert.equal(exposurePenalty({ movie_id: 1, media_type: 'movie' }, index, NOW).penalty, config.EXPOSURE.RECENT_PENALTY);
  assert.equal(exposurePenalty({ movie_id: 2, media_type: 'movie' }, index, NOW).penalty, 0);
  assert.equal(exposurePenalty({ movie_id: 3, media_type: 'movie' }, index, NOW).penalty, 0);
});

test('повторные показы усиливают штраф и упираются в предел', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ tmdb_id: 9, media_type: 'movie', shown_at: daysAgo(i + 1), opened_at: null }));
  const index = buildExposureIndex(rows);
  const result = exposurePenalty({ movie_id: 9, media_type: 'movie' }, index, NOW);
  const expected = Math.max(config.EXPOSURE.RECENT_PENALTY + config.EXPOSURE.REPEAT_PENALTY, config.EXPOSURE.PENALTY_CAP);
  assert.equal(result.penalty, expected);
  assert.equal(result.signals.shows, 5);
  assert.equal(result.signals.daysSinceLastShow, 1);
});

test('повторный показ без свежести штрафуется только за количество', () => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ tmdb_id: 11, media_type: 'movie', shown_at: daysAgo(config.EXPOSURE.RECENT_DAYS + 5 + i), opened_at: null }));
  const index = buildExposureIndex(rows);
  const result = exposurePenalty({ movie_id: 11, media_type: 'movie' }, index, NOW);
  assert.equal(result.penalty, Math.max(config.EXPOSURE.REPEAT_PENALTY, config.EXPOSURE.PENALTY_CAP));
  assert.equal(result.signals.shows, 3);
});

test('показ давнее окна свежести не штрафуется', () => {
  const index = buildExposureIndex([{ tmdb_id: 4, media_type: 'movie', shown_at: daysAgo(config.EXPOSURE.RECENT_DAYS + 3), opened_at: null }]);
  assert.equal(exposurePenalty({ movie_id: 4, media_type: 'movie' }, index, NOW).penalty, 0);
});

test('слоты исследования детерминированы внутри окна и меняются между окнами', () => {
  const scored = Array.from({ length: 120 }, (_, i) => ({ score: 100 - i, candidate: { movie_id: i + 1, media_type: 'movie' } }));
  const first = pickExplorationSlots(scored, { count: 2, minRank: 21, maxRank: 80, seed: 7 }).map(item => item.candidate.movie_id);
  const same = pickExplorationSlots(scored, { count: 2, minRank: 21, maxRank: 80, seed: 7 }).map(item => item.candidate.movie_id);
  const next = pickExplorationSlots(scored, { count: 2, minRank: 21, maxRank: 80, seed: 8 }).map(item => item.candidate.movie_id);
  assert.deepEqual(first, same);
  assert.notDeepEqual(first, next);
  assert.equal(new Set(first).size, 2);
});

test('слоты исследования не выходят за границы хвоста и не дублируют выбранное', () => {
  const scored = Array.from({ length: 60 }, (_, i) => ({ score: 100 - i, candidate: { movie_id: i + 1, media_type: 'movie' } }));
  const picked = pickExplorationSlots(scored, { count: 3, minRank: 21, maxRank: 40, seed: 3 }).map(item => item.candidate.movie_id);
  for (const id of picked) assert.ok(id >= 21 && id <= 40, `ранг вне хвоста: ${id}`);
  const taken = new Set([`movie:${picked[0]}`]);
  const again = pickExplorationSlots(scored, { count: 3, minRank: 21, maxRank: 40, seed: 3, taken }).map(item => item.candidate.movie_id);
  assert.ok(!again.includes(picked[0]));
  assert.equal(pickExplorationSlots(scored, { count: 0 }).length, 0);
});
