const assert = require('assert');
const db = require('../db/database');
const history = require('../services/recommendationHistory');

async function run() {
  const originalQuery = db.query;
  const calls = [];

  db.query = async (query, params) => {
    calls.push({ query, params });
    if (query.includes('INSERT INTO recommendation_feedback')) {
      return { rows: [{ id: 1, action: params[4], tmdb_id: params[1], media_type: params[2] }] };
    }
    if (query.includes('FROM recommendation_feedback rf')) {
      return {
        rows: [
          { tmdb_id: 10, media_type: 'movie', action: 'relevant', reason: null, metadata: {}, data: {} },
          { tmdb_id: 11, media_type: 'tv', action: 'irrelevant', reason: null, metadata: {}, data: {} },
          { tmdb_id: 12, media_type: 'movie', action: 'hide', reason: 'too_old', metadata: {}, data: {} },
        ],
      };
    }
    throw new Error(`Unexpected query: ${query}`);
  };

  try {
    const saved = await history.feedback(7, { tmdb_id: 10, media_type: 'movie', action: 'relevant' });
    assert.strictEqual(saved.action, 'relevant');
    assert.strictEqual(calls[0].params[4], 'relevant', 'quality label is stored as feedback, not a rating');

    const signals = await history.getFeedbackSignals(7);
    assert.deepStrictEqual([...signals.blockedIds], ['movie:12'], 'quality labels must not change personalised exclusions');
    assert.strictEqual(signals.oldPenalty, 2, 'only the existing negative feedback signal is applied');
  } finally {
    db.query = originalQuery;
  }
}

run().then(() => console.log('Recommendation quality feedback: OK')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
