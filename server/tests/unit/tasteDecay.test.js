const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../../services/recommendationConfig');
const { tasteDecayFactor } = require('../../services/personalRecommendations');

const NOW = new Date('2026-12-21T12:00:00Z').getTime();
const daysAgo = days => new Date(NOW - days * 86400000);

// Временно задаёт период полураспада и возвращает исходное значение после теста.
function withHalfLife(days, fn) {
  const original = config.TASTE_DECAY_HALF_LIFE_DAYS;
  config.TASTE_DECAY_HALF_LIFE_DAYS = days;
  try {
    return fn();
  } finally {
    config.TASTE_DECAY_HALF_LIFE_DAYS = original;
  }
}

test('при выключенном распаде множитель равен 1', () => {
  withHalfLife(0, () => {
    assert.equal(tasteDecayFactor(daysAgo(365), NOW), 1);
  });
});

test('на периоде полураспада множитель равен 0.5', () => {
  withHalfLife(30, () => {
    assert.ok(Math.abs(tasteDecayFactor(daysAgo(30), NOW) - 0.5) < 1e-9);
  });
});

test('очень старая оценка упирается в минимум 0.25', () => {
  withHalfLife(10, () => {
    assert.equal(tasteDecayFactor(daysAgo(3650), NOW), 0.25);
  });
});

test('дата в будущем или null даёт множитель 1', () => {
  withHalfLife(30, () => {
    assert.equal(tasteDecayFactor(daysAgo(-5), NOW), 1);
    assert.equal(tasteDecayFactor(null, NOW), 1);
  });
});
