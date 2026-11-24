const assert = require('node:assert/strict');
const db = require('../../db/database');
const { watchedForUser, visibleForUser } = require('../../services/dynamicHero');

const expected = { PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration', PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only' };
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing dynamic hero integration test outside isolated PostgreSQL.');
}

async function main() {
  await db.initSchema();
  const suffix = `${process.pid}-${Date.now()}`;
  const userIds = [];
  try {
    for (const name of ['alice', 'bob']) {
      const { rows } = await db.query('INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id',
        [`hero-${name}-${suffix}`, `hero-${name}-${suffix}@example.test`, 'test']);
      userIds.push(rows[0].id);
    }
    const [alice, bob] = userIds;
    await db.query("INSERT INTO user_lists (user_id, tmdb_id, media_type, status) VALUES ($1, 901, 'movie', 'watched'), ($1, 902, 'tv', 'watched'), ($2, 903, 'movie', 'watched')", [alice, bob]);
    await db.query("INSERT INTO user_lists (user_id, tmdb_id, media_type, status) VALUES ($1, 904, 'movie', 'want_to_watch')", [alice]);
    await db.query("INSERT INTO phantom_watch_positions (user_id, tmdb_id, media_type, completed_at) VALUES ($1, 905, 'movie', CURRENT_TIMESTAMP), ($1, 906, 'movie', NULL)", [alice]);

    const aliceWatched = await watchedForUser(alice);
    const bobWatched = await watchedForUser(bob);
    assert.deepEqual(new Set(aliceWatched.map(row => `${row.media_type}:${row.tmdb_id}`)), new Set(['movie:901', 'tv:902', 'movie:905']));
    assert.deepEqual(new Set(bobWatched.map(row => `${row.media_type}:${row.tmdb_id}`)), new Set(['movie:903']));

    const release = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const candidates = [901, 902, 903, 904, 905, 906, 907, 908].map(id => ({
      id, media_type: id === 902 ? 'tv' : 'movie', title: `Movie ${id}`, name: `Series ${id}`,
      release_date: release, first_air_date: release, backdrop_path: `/wide-${id}.jpg`, _hero_source: 'kino',
    }));
    const aliceVisible = visibleForUser(candidates, aliceWatched);
    const bobVisible = visibleForUser(candidates, bobWatched);
    assert(!aliceVisible.some(item => [901, 902, 905].includes(item.id)));
    assert(aliceVisible.some(item => item.id === 903));
    assert(aliceVisible.some(item => item.id === 904));
    assert(aliceVisible.some(item => item.id === 906));
    assert(!bobVisible.some(item => item.id === 903));
    assert(bobVisible.some(item => item.id === 901));
    console.log('Dynamic hero PostgreSQL ownership and watched filtering passed.');
  } finally {
    if (userIds.length) await db.query('DELETE FROM users WHERE id = ANY($1::int[])', [userIds]);
    await db.pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
