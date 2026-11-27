const assert = require('node:assert/strict');
const test = require('node:test');
const db = require('../db/database');
const dynamicHero = require('../services/dynamicHero');

test('featured route excludes each account’s watched movies and series without leaking another account', async () => {
  const release = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const titles = [
    { id: 101, media_type: 'movie', title: 'Фильм 101' },
    { id: 101, media_type: 'tv', name: 'Сериал 101' },
    { id: 102, media_type: 'movie', title: 'Фильм 102' },
    { id: 103, media_type: 'tv', name: 'Сериал 103' },
    { id: 104, media_type: 'movie', title: 'Фильм 104' },
    { id: 105, media_type: 'movie', title: 'Фильм 105' },
    { id: 106, media_type: 'movie', title: 'Фильм 106' },
    { id: 107, media_type: 'movie', title: 'Фильм 107' },
  ].map(item => ({ ...item, [item.media_type === 'movie' ? 'release_date' : 'first_air_date']: release,
    backdrop_path: `/wide-${item.id}.jpg`, _hero_source: 'kino', _hero_country: 'other' }));
  const originalHero = dynamicHero.getDynamicHero;
  const originalQuery = db.query;
  dynamicHero.getDynamicHero = async () => ({ results: titles, generatedAt: new Date().toISOString() });
  db.query = async (sql, params) => {
    assert.match(sql, /user_id = \$1/);
    assert.match(sql, /phantom_watch_positions/);
    return { rows: params[0] === 1 ? [{ tmdb_id: 101, media_type: 'movie' }, { tmdb_id: 103, media_type: 'tv' }]
      : [{ tmdb_id: 102, media_type: 'movie' }] };
  };
  const routePath = require.resolve('../routes/home');
  delete require.cache[routePath];
  try {
    const router = require('../routes/home');
    const handler = router.stack.find(layer => layer.route?.path === '/featured').route.stack.at(-1).handle;
    const invoke = user => new Promise((resolve, reject) => {
      const res = { json(body) { resolve({ ...body, cacheControl: this.cacheControl }); }, status() { return this; }, setHeader(name, value) { if (name === 'Cache-Control') this.cacheControl = value; } };
      Promise.resolve(handler({ user }, res)).catch(reject);
    });
    const first = await invoke({ id: 1 });
    const second = await invoke({ id: 2 });
    const guest = await invoke(null);
    assert.equal(first.viewerId, 1);
    assert.equal(second.viewerId, 2);
    assert.equal(guest.viewerId, null);
    assert.equal(first.cacheControl, 'private, no-store');
    assert.equal(second.cacheControl, 'private, no-store');
    assert.equal(guest.cacheControl, 'private, no-store');
    assert(!first.results.some(item => item.media_type === 'movie' && item.id === 101));
    assert(!first.results.some(item => item.media_type === 'tv' && item.id === 103));
    assert(first.results.some(item => item.media_type === 'tv' && item.id === 101));
    assert(second.results.some(item => item.media_type === 'movie' && item.id === 101));
    assert(!second.results.some(item => item.media_type === 'movie' && item.id === 102));
    assert(guest.results.some(item => item.media_type === 'movie' && item.id === 101));
    assert(first.results.length <= 7 && second.results.length <= 7 && guest.results.length === 7);
  } finally {
    db.query = originalQuery;
    dynamicHero.getDynamicHero = originalHero;
    delete require.cache[routePath];
  }
});
