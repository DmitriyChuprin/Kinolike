const assert = require('node:assert/strict');
const test = require('node:test');
const db = require('../db/database');
const premieres = require('../services/premieres');

test('premiere route filters watched titles per user after shared cache and rejects unknown sections', async () => {
  const original = premieres.getPremiereSection;
  const originalQuery = db.query;
  premieres.getPremiereSection = async () => ({ items: [
    { id: 1, media_type: 'movie', title: 'Фильм' },
    { id: 1, media_type: 'tv', name: 'Сериал' },
    { id: 2, media_type: 'movie', title: 'Другой фильм' },
  ] });
  db.query = async (sql, params) => {
    assert.match(sql, /user_id = \$1/);
    return { rows: params[0] === 1 ? [{ tmdb_id: 1, media_type: 'movie' }]
      : [{ tmdb_id: 2, media_type: 'movie' }] };
  };
  const path = require.resolve('../routes/home');
  delete require.cache[path];
  try {
    const router = require('../routes/home');
    const handler = router.stack.find(layer => layer.route?.path === '/premieres/:section').route.stack.at(-1).handle;
    const invoke = (section, user) => new Promise(resolve => {
      let status = 200;
      const res = { status(code) { status = code; return this; }, json(body) { resolve({ status, body }); }, setHeader() {} };
      void handler({ params: { section }, user }, res);
    });
    const alice = await invoke('movies', { id: 1 });
    const bob = await invoke('movies', { id: 2 });
    const guest = await invoke('movies', null);
    assert.deepEqual(alice.body.items.map(item => `${item.media_type}:${item.id}`), ['tv:1', 'movie:2']);
    assert.deepEqual(bob.body.items.map(item => `${item.media_type}:${item.id}`), ['movie:1', 'tv:1']);
    assert.equal(guest.body.items.length, 3);
    assert.equal((await invoke('invalid', null)).status, 400);
  } finally {
    db.query = originalQuery;
    premieres.getPremiereSection = original;
    delete require.cache[path];
  }
});

test('watched filtering happens before the 24-card response limit', async () => {
  const original = premieres.getPremiereSection;
  const originalQuery = db.query;
  premieres.getPremiereSection = async () => ({ items: Array.from({ length: 30 }, (_, index) => ({
    id: index + 1, media_type: 'movie', title: `Movie ${index + 1}`,
  })) });
  db.query = async () => ({ rows: Array.from({ length: 24 }, (_, index) => ({
    tmdb_id: index + 1, media_type: 'movie',
  })) });
  const path = require.resolve('../routes/home');
  delete require.cache[path];
  try {
    const router = require('../routes/home');
    const handler = router.stack.find(layer => layer.route?.path === '/premieres/:section').route.stack.at(-1).handle;
    const result = await new Promise(resolve => {
      const res = { json: resolve, status() { return this; }, setHeader() {} };
      void handler({ params: { section: 'movies' }, user: { id: 1 } }, res);
    });
    assert.deepEqual(result.items.map(item => item.id), [25, 26, 27, 28, 29, 30]);
  } finally {
    db.query = originalQuery;
    premieres.getPremiereSection = original;
    delete require.cache[path];
  }
});
