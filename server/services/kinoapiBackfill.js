const db = require('../db/database');
const kinoapi = require('./kinoapi');
const enrichment = require('./kinoapiEnrichment');

const JOB_KEY = 'kinolike:kinoapi:enrichment-job:v1';
const DEFAULT_STATE = { status: 'idle', cursorId: 0, processed: 0, updated: 0, missing: 0 };

const jobStore = {
  async load() {
    const { rows } = await db.query('SELECT response FROM kinoapi_cache WHERE cache_key = $1', [JOB_KEY]);
    return rows[0]?.response || { ...DEFAULT_STATE };
  },
  async save(state) {
    await db.query(`INSERT INTO kinoapi_cache (cache_key, response, expires_at)
      VALUES ($1, $2::jsonb, clock_timestamp() + INTERVAL '10 years')
      ON CONFLICT (cache_key) DO UPDATE SET response = EXCLUDED.response, expires_at = EXCLUDED.expires_at, updated_at = CURRENT_TIMESTAMP`,
    [JOB_KEY, JSON.stringify(state)]);
  },
  async advance(cursorId, processed, updated, missing) {
    await db.query(`UPDATE kinoapi_cache SET response = response || jsonb_build_object(
      'cursorId', $2::int, 'processed', $3::int, 'updated', $4::int, 'missing', $5::int),
      updated_at = CURRENT_TIMESTAMP WHERE cache_key = $1`,
    [JOB_KEY, cursorId, processed, updated, missing]);
  },
  async pause() {
    await db.query(`UPDATE kinoapi_cache SET response = jsonb_set(response, '{status}', '"paused"'::jsonb), updated_at = CURRENT_TIMESTAMP WHERE cache_key = $1`, [JOB_KEY]);
  },
  async complete() {
    await db.query(`UPDATE kinoapi_cache SET response = jsonb_set(response, '{status}', '"complete"'::jsonb), updated_at = CURRENT_TIMESTAMP
      WHERE cache_key = $1 AND response->>'status' = 'running'`, [JOB_KEY]);
  },
};

async function runPass({ maxItems = 100, batchSize = 10, rescan = false,
  store = jobStore, database = db, client = kinoapi, mapper = enrichment, shouldStop = () => false,
  sleepFn = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > 100) throw new Error('maxItems must be 1..100');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 10) throw new Error('batchSize must be 1..10');
  if (!client.enabled()) throw new Error('Kino API key is not configured');
  let state = rescan ? { ...DEFAULT_STATE } : await store.load();
  state = { ...state, status: 'running' };
  await store.save(state);
  let handled = 0;
  while (handled < maxItems) {
    const { rows } = await database.query(`SELECT id, tmdb_id, media_type, data FROM media_metadata
      WHERE id > $1 AND media_type IN ('movie', 'tv') ORDER BY id LIMIT $2`,
    [state.cursorId, Math.min(batchSize, maxItems - handled)]);
    if (!rows.length) { await store.complete(); return { ...state, status: 'complete' }; }
    for (const row of rows) {
      if (shouldStop()) { await store.pause(); return { ...state, status: 'paused' }; }
      if ((await store.load()).status !== 'running') return { ...state, status: 'paused' };
      const payload = await client.titleByTmdb(row.tmdb_id, row.media_type);
      let snapshot = mapper.extractTitle(payload, row.media_type, row.tmdb_id);
      const hasDirector = Array.isArray(row.data?.credits?.crew) && row.data.credits.crew.some(person => person.job === 'Director');
      const needsCredits = row.data && (!Array.isArray(row.data.credits?.cast) || row.data.credits.cast.length < 15 || !hasDirector);
      if (snapshot && needsCredits && client.creditsByTmdb) {
        // Keep the background budget near two requests/second even when a
        // title requires both metadata and credits.
        await sleepFn(500);
        if (shouldStop() || (await store.load()).status !== 'running') {
          await store.pause(); return { ...state, status: 'paused' };
        }
        const credits = await client.creditsByTmdb(row.tmdb_id, row.media_type);
        const people = mapper.extractCredits(credits);
        snapshot = { ...snapshot, actors: people?.actors ?? row.data._kinoapi?.actors ?? [],
          directors: people?.directors ?? row.data._kinoapi?.directors ?? [] };
      }
      const updated = snapshot ? await mapper.persistSnapshot(snapshot) : false;
      state = {
        ...state, cursorId: row.id, processed: state.processed + 1,
        updated: state.updated + Number(updated), missing: state.missing + Number(!snapshot),
      };
      await store.advance(state.cursorId, state.processed, state.updated, state.missing);
      handled += 1;
      // At most two background requests per second, leaving room for viewers.
      if (handled < maxItems) await sleepFn(500);
    }
  }
  await store.pause();
  return { ...state, status: 'paused' };
}

module.exports = { JOB_KEY, jobStore, runPass };
