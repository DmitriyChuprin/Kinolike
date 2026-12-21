const test = require('node:test');
const assert = require('node:assert');
const config = require('../../services/recommendationConfig');

test('движок по умолчанию — v1', () => {
  assert.equal(config.ENGINE, process.env.RECOMMENDATION_ENGINE || 'v1');
});
