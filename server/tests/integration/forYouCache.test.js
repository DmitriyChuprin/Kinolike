const assert = require('node:assert/strict');
const db = require('../../db/database');
const RecommendationModel = require('../../models/recommendation');
const { generate_recommendations } = require('../../services/personalRecommendations');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing recommendation cache test outside the isolated PostgreSQL instance.');
}

async function run() {
  const userIds = [];
  const mediaIds = [920001, 920002, 920003];
  try {
    await db.initSchema();
    const suffix = `${Date.now()}-${process.pid}`;
    for (const label of ['alice', 'bob']) {
      const { rows } = await db.query('INSERT INTO users(username,email,password_hash) VALUES($1,$2,$3) RETURNING id',
        [`for-you-${label}-${suffix}`, `for-you-${label}-${suffix}@example.test`, 'test-only']);
      userIds.push(rows[0].id);
    }
    const [alice, bob] = userIds;
    const candidates = mediaIds.map((id, index) => ({
      tmdb_id: id, media_type: index === 1 ? 'tv' : 'movie',
      details: { id, title: `Cache title ${id}`, genres: [{ id: 18 + index, name: `Genre ${index}` }],
        vote_average: index === 0 ? 6 : 8, vote_count: 5000, popularity: 80, release_date: '2024-01-01' },
    }));
    for (const candidate of candidates) await db.query('INSERT INTO media_metadata(tmdb_id,media_type,data) VALUES($1,$2,$3)',
      [candidate.tmdb_id, candidate.media_type, JSON.stringify(candidate.details)]);
    const generated = generate_recommendations({ watched: [], candidates }).recommendations;
    await RecommendationModel.save(alice, generated.filter(item => item.tmdb_id !== mediaIds[2]), 6);
    await RecommendationModel.save(bob, generated.filter(item => item.tmdb_id === mediaIds[2]), 6);

    const aliceCache = await RecommendationModel.getCached(alice);
    const bobCache = await RecommendationModel.getCached(bob);
    assert.deepEqual(new Set(aliceCache.map(item => item.tmdb_id)), new Set(mediaIds.slice(0, 2)));
    assert.deepEqual(bobCache.map(item => item.tmdb_id), [mediaIds[2]]);
    assert.equal(aliceCache.find(item => item.tmdb_id === mediaIds[0]).reason, 'Рекомендуем посмотреть');
    assert.equal(aliceCache.find(item => item.tmdb_id === mediaIds[1]).reason, 'Высокие оценки зрителей.');

    await db.query("UPDATE recommendations SET structured_reasons='{}'::jsonb WHERE user_id=$1 AND tmdb_id=$2", [alice, mediaIds[0]]);
    assert.deepEqual((await RecommendationModel.getCached(alice)).map(item => item.tmdb_id), [mediaIds[1]], 'old reason version is hidden');
    await db.query("UPDATE recommendations SET expires_at=NOW() - INTERVAL '1 second' WHERE user_id=$1", [bob]);
    assert.deepEqual(await RecommendationModel.getCached(bob), [], 'expired personal cache is hidden');
    assert.deepEqual((await RecommendationModel.getCached(alice)).map(item => item.tmdb_id), [mediaIds[1]], 'another user cache is unaffected');
    console.log('For You PostgreSQL cache: evidence, TTL and user isolation OK');
  } finally {
    if (userIds.length) await db.query('DELETE FROM users WHERE id = ANY($1::int[])', [userIds]);
    await db.query('DELETE FROM media_metadata WHERE tmdb_id = ANY($1::int[])', [mediaIds]);
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
