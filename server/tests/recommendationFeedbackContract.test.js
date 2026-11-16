const assert = require('node:assert/strict');
const test = require('node:test');
const jwt = require('jsonwebtoken');
const db = require('../db/database');
const ListItemModel = require('../models/listItem');
const RecommendationModel = require('../models/recommendation');
const tasteProfile = require('../services/tasteProfile');
const history = require('../services/recommendationHistory');
const router = require('../routes/recommendations');

test('feedback API accepts quality labels and legacy actions with the same authorization contract', async () => {
  const originals = {
    query: db.query,
    findByTmdb: ListItemModel.findByTmdb,
    create: ListItemModel.create,
    clearCache: RecommendationModel.clearCache,
    invalidate: tasteProfile.invalidate,
  };
  const saved = [];
  let listWrites = 0;
  let cacheClears = 0;
  let tasteInvalidations = 0;
  let eventUpdates = 0;
  db.query = async (sql, params) => {
    if (sql.includes('SELECT token_version FROM users')) return { rows: [7, 8].includes(Number(params[0])) ? [{ token_version: 0 }] : [] };
    if (sql.includes('SELECT 1 FROM recommendation_events')) return { rowCount: Number(params[0]) === 701 && Number(params[1]) === 7 ? 1 : 0, rows: [] };
    if (sql.includes('INSERT INTO recommendation_feedback')) {
      const row = { id: saved.length + 1, user_id: params[0], tmdb_id: params[1], media_type: params[2], recommendation_id: params[3], action: params[4], reason: params[5] };
      saved.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.includes('UPDATE recommendation_events')) { eventUpdates += 1; return { rows: [] }; }
    throw new Error(`Unexpected query: ${sql}`);
  };
  ListItemModel.findByTmdb = async () => null;
  ListItemModel.create = async () => { listWrites += 1; };
  RecommendationModel.clearCache = async () => { cacheClears += 1; };
  tasteProfile.invalidate = async () => { tasteInvalidations += 1; };

  const auth = router.stack.find(layer => !layer.route).handle;
  const feedbackRoute = router.stack.find(layer => layer.route?.path === '/feedback' && layer.route.methods.post);
  assert.ok(feedbackRoute);
  const handler = feedbackRoute.route.stack[0].handle;
  const token = id => jwt.sign({ id, token_version: 0 }, 'dev_secret');
  const send = (body, bearer = token(7)) => new Promise((resolve, reject) => {
    const req = { headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body };
    let status = 200;
    const res = {
      append() { return this; },
      status(code) { status = code; return this; },
      json(payload) { resolve({ status, body: payload }); return this; },
    };
    Promise.resolve(auth(req, res, () => Promise.resolve(handler(req, res)).catch(reject))).catch(reject);
  });
  const movie = { tmdb_id: 550, media_type: 'movie', recommendation_id: 701 };

  try {
    assert.equal((await send({ ...movie, action: 'relevant' }, null)).status, 401, 'authentication is required');
    assert.equal((await send({ ...movie, action: 'relevant' }, token(8))).status, 400, 'another user cannot claim the recommendation');
    assert.equal((await send({ ...movie, action: 'invalid' })).status, 400, 'unknown action is rejected');
    assert.equal((await send({ ...movie, media_type: 'invalid', action: 'relevant' })).status, 400, 'media type is validated');
    assert.equal(saved.length, 0, 'invalid requests cannot be persisted');

    for (const action of ['relevant', 'irrelevant', 'relevant']) {
      const result = await send({ ...movie, action });
      assert.equal(result.status, 201);
      assert.equal(result.body.feedback.action, action);
    }
    assert.deepEqual(saved.map(row => row.action), ['relevant', 'irrelevant', 'relevant'], 'repeated assessment is stored as history');
    assert.ok(saved.every(row => row.user_id === 7 && row.recommendation_id === 701));
    assert.equal(listWrites, 0, 'quality labels never change the watchlist');
    assert.equal(cacheClears, 0, 'quality labels never change ranking or cache');
    assert.equal(tasteInvalidations, 0);
    assert.equal(eventUpdates, 0);

    assert.equal((await send({ tmdb_id: 551, media_type: 'tv', action: 'open' })).status, 201, 'legacy action without recommendation_id remains supported');
    assert.equal(eventUpdates, 1);
    assert.equal((await send({ ...movie, action: 'want_to_watch' })).status, 201, 'legacy list feedback remains supported');
    assert.equal(listWrites, 1);
    assert.equal(cacheClears, 1);
    assert.equal(tasteInvalidations, 1);

    db.query = async (sql, params) => {
      if (sql.includes('FROM recommendation_feedback rf')) return { rows: saved.map(row => ({ ...row, data: {} })).concat({ tmdb_id: 552, media_type: 'movie', action: 'not_interested', reason: 'too_old', data: {} }) };
      return originals.query(sql, params);
    };
    const signals = await history.getFeedbackSignals(7);
    assert.deepEqual([...signals.blockedIds], ['movie:552'], 'quality labels must not affect taste signals');
  } finally {
    db.query = originals.query;
    ListItemModel.findByTmdb = originals.findByTmdb;
    ListItemModel.create = originals.create;
    RecommendationModel.clearCache = originals.clearCache;
    tasteProfile.invalidate = originals.invalidate;
  }
});
