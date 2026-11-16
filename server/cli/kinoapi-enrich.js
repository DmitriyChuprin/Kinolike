#!/usr/bin/env node
require('dotenv').config();
const db = require('../db/database');
const { jobStore, runPass } = require('../services/kinoapiBackfill');

const command = process.argv[2] || 'status';
const args = new Set(process.argv.slice(3));
async function main() {
  if (command === 'status') {
    const [state, totals] = await Promise.all([
      jobStore.load(),
      db.query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE data->'_kinoapi' IS NULL)::int AS without_snapshot
        FROM media_metadata WHERE media_type IN ('movie', 'tv')`),
    ]);
    console.log(JSON.stringify({ state, catalog: totals.rows[0] }));
    return;
  }
  if (command === 'stop') { await jobStore.pause(); console.log('Kino enrichment paused'); return; }
  if (command !== 'run' || !args.has('--execute')) throw new Error('Use status, stop, or run --execute [--rescan]');
  const lockClient = await db.connect();
  try {
    const { rows } = await lockClient.query("SELECT pg_try_advisory_lock(hashtext('kinolike-kinoapi-enrichment')) AS locked");
    if (!rows[0]?.locked) throw new Error('Another enrichment worker is active');
    let stopping = false;
    const stop = () => { stopping = true; };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    try {
      const result = await runPass({ rescan: args.has('--rescan'), shouldStop: () => stopping });
      console.log(JSON.stringify({ ...result, stopping }));
    } finally {
      process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
      await lockClient.query("SELECT pg_advisory_unlock(hashtext('kinolike-kinoapi-enrichment'))");
    }
  } finally { lockClient.release(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.pool.end());
