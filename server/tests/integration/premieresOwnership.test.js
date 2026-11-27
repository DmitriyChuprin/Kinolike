const assert = require('node:assert/strict');
const db = require('../../db/database');
const premieres = require('../../services/premieres');
const ListItemModel = require('../../models/listItem');

const expected = { PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration', PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only' };
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing premieres integration test outside isolated PostgreSQL.');
}

async function main() {
  await db.initSchema();
  const suffix = `${process.pid}-${Date.now()}`;
  const ids = [];
  const original = premieres.getPremiereSection;
  try {
    for (const name of ['alice', 'bob']) {
      const { rows } = await db.query('INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id',
        [`premieres-${name}-${suffix}`, `premieres-${name}-${suffix}@example.test`, 'test']);
      ids.push(rows[0].id);
    }
    await db.query("INSERT INTO user_lists (user_id, tmdb_id, media_type, status) VALUES ($1, 901, 'movie', 'watched'), ($2, 902, 'tv', 'watched')", ids);
    const release = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    premieres.getPremiereSection = async () => ({ items: [
      { id: 901, media_type: 'movie', title: 'Movie 901', release_date: release, poster_path: '/901.jpg' },
      { id: 902, media_type: 'tv', name: 'Series 902', first_air_date: release, poster_path: '/902.jpg' },
      { id: 903, media_type: 'movie', title: 'Movie 903', release_date: release, poster_path: '/903.jpg' },
    ] });
    const path = require.resolve('../../routes/home');
    delete require.cache[path];
    const router = require('../../routes/home');
    const handler = router.stack.find(layer => layer.route?.path === '/premieres/:section').route.stack.at(-1).handle;
    const invoke = user => new Promise(resolve => {
      const res = { json: resolve, status() { return this; }, setHeader() {} };
      void handler({ params: { section: 'movies' }, user }, res);
    });
    const alice = await invoke({ id: ids[0] });
    const bob = await invoke({ id: ids[1] });
    assert.deepEqual(alice.items.map(item => item.id), [902, 903]);
    assert.deepEqual(bob.items.map(item => item.id), [901, 903]);
    const saved = await ListItemModel.create(ids[0], { tmdb_id: 904, media_type: 'movie', status: 'want_to_watch' });
    const aliceList = await ListItemModel.findAllWithMetadata(ids[0], { status: 'want_to_watch', compact: true });
    const bobList = await ListItemModel.findAllWithMetadata(ids[1], { status: 'want_to_watch', compact: true });
    assert(aliceList.some(item => item.tmdb_id === 904 && item.status === 'want_to_watch'));
    assert(!bobList.some(item => item.tmdb_id === 904));
    await ListItemModel.delete(saved.lastInsertRowid);
    assert.equal(await ListItemModel.findByTmdb(ids[0], 904, 'movie'), null);
    console.log('Premieres PostgreSQL: shared cache, movie/TV watched filtering and user isolation OK');
    console.log('Premieres PostgreSQL: watchlist save, read and delete OK');
    delete require.cache[path];
  } finally {
    premieres.getPremiereSection = original;
    if (ids.length) await db.query('DELETE FROM users WHERE id = ANY($1::int[])', [ids]);
    await db.pool.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
