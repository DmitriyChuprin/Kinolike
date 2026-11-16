const db = require('../db/database');

// Kino API allows 8 requests/second per IP. Reserve only 5 starts/second
// across KinoLike processes sharing this PostgreSQL database.
const INTERVAL_MS = 200;
const MAX_QUEUE_MS = 2000;
const SLOT_KEY = 'kinolike:kinoapi:rate-slot:v1';
const COOLDOWN_KEY = 'kinolike:kinoapi:cooldown:v1';

async function reserveSlot() {
  const { rows } = await db.query(`
    INSERT INTO kinoapi_cache (cache_key, response, expires_at)
    VALUES ($1, '{}'::jsonb, clock_timestamp() + ($2 * INTERVAL '1 millisecond'))
    ON CONFLICT (cache_key) DO UPDATE SET
      expires_at = GREATEST(kinoapi_cache.expires_at, clock_timestamp()) + ($2 * INTERVAL '1 millisecond'),
      updated_at = CURRENT_TIMESTAMP
    WHERE kinoapi_cache.expires_at < clock_timestamp() + ($3 * INTERVAL '1 millisecond')
    RETURNING GREATEST(0, EXTRACT(EPOCH FROM (expires_at - clock_timestamp())) * 1000 - $2) AS wait_ms
  `, [SLOT_KEY, INTERVAL_MS, MAX_QUEUE_MS]);
  return rows.length ? Math.max(0, Number(rows[0].wait_ms)) : null;
}

async function cooldownWait() {
  const { rows } = await db.query(`
    SELECT GREATEST(0, EXTRACT(EPOCH FROM (expires_at - clock_timestamp())) * 1000) AS wait_ms
    FROM kinoapi_cache WHERE cache_key = $1 AND expires_at > clock_timestamp()
  `, [COOLDOWN_KEY]);
  return Math.max(0, Number(rows[0]?.wait_ms || 0));
}

async function deferFor(delayMs) {
  await db.query(`
    INSERT INTO kinoapi_cache (cache_key, response, expires_at)
    VALUES ($1, '{}'::jsonb, clock_timestamp() + ($2 * INTERVAL '1 millisecond'))
    ON CONFLICT (cache_key) DO UPDATE SET
      expires_at = GREATEST(kinoapi_cache.expires_at, clock_timestamp() + ($2 * INTERVAL '1 millisecond')),
      updated_at = CURRENT_TIMESTAMP
  `, [COOLDOWN_KEY, delayMs]);
}

module.exports = { reserveSlot, cooldownWait, deferFor, INTERVAL_MS, MAX_QUEUE_MS, SLOT_KEY, COOLDOWN_KEY };
