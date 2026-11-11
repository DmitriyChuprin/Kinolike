const crypto = require('crypto');
const fetch = require('node-fetch');
const db = require('../db/database');

const BASE_URL = (process.env.KINOAPI_BASE_URL || 'https://kinoapi.lampac.dev').replace(/\/$/, '');
const API_KEY = process.env.KINOAPI_API_KEY;
const TIMEOUT_MS = Math.max(500, Number(process.env.KINOAPI_TIMEOUT_MS) || 4000);
// The published per-key limit is 6 req/s. Keep one slot free for callers
// outside this process and serialize starts at a conservative 5 req/s.
const MIN_REQUEST_INTERVAL = 200;
const TTL_SECONDS = Math.max(60, Number(process.env.KINOAPI_CACHE_TTL_SECONDS) || 86400);
const inFlight = new Map();
let nextRequestAt = 0;

class KinoApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function enabled() { return Boolean(API_KEY); }
function keyFor(path) { return crypto.createHash('sha256').update(path).digest('hex'); }
function safeLog(message) { console.warn(`[Kino API] ${message}`); }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function cacheGet(key) {
  try {
    const { rows } = await db.query('SELECT response FROM kinoapi_cache WHERE cache_key = $1 AND expires_at > NOW()', [key]);
    return rows[0]?.response || null;
  } catch (err) { safeLog(`cache read failed: ${err.message}`); return null; }
}
async function cachePut(key, response, ttl = TTL_SECONDS) {
  try {
    await db.query(`INSERT INTO kinoapi_cache (cache_key, response, expires_at, updated_at)
      VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 second'), CURRENT_TIMESTAMP)
      ON CONFLICT (cache_key) DO UPDATE SET response = EXCLUDED.response, expires_at = EXCLUDED.expires_at, updated_at = CURRENT_TIMESTAMP`, [key, JSON.stringify(response), ttl]);
  } catch (err) { safeLog(`cache write failed: ${err.message}`); }
}
async function throttle() {
  const now = Date.now(); const wait = Math.max(0, nextRequestAt - now);
  nextRequestAt = Math.max(now, nextRequestAt) + MIN_REQUEST_INTERVAL;
  if (wait) await sleep(wait);
}

async function request(path, { fetchImpl = fetch, ttl = TTL_SECONDS } = {}) {
  if (!enabled()) return null;
  const cacheKey = keyFor(path);
  const cached = await cacheGet(cacheKey);
  if (cached) return cached;
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);
  const job = (async () => {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await throttle();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetchImpl(`${BASE_URL}${path}`, {
          headers: { Accept: 'application/json', Authorization: `Bearer ${API_KEY}` }, signal: controller.signal,
        });
        if (response.ok) {
          const payload = await response.json();
          await cachePut(cacheKey, payload, ttl);
          return payload;
        }
        // Authentication and absent titles never improve with a retry.
        if ([401, 403, 404].includes(response.status)) { safeLog(`${response.status} for ${path}`); return null; }
        if (response.status === 429 && attempt === 0) {
          const retryAfter = Math.min(5000, Math.max(200, Number(response.headers.get('retry-after')) * 1000 || 1000));
          await sleep(retryAfter); continue;
        }
        lastError = new KinoApiError(response.status, `HTTP ${response.status}`);
        if (response.status < 500 || attempt) break;
      } catch (err) { lastError = err; if (attempt) break; }
      finally { clearTimeout(timer); }
    }
    safeLog(`request failed for ${path}: ${lastError?.message || 'unknown error'}`);
    return null;
  })().finally(() => inFlight.delete(cacheKey));
  inFlight.set(cacheKey, job);
  return job;
}

function encoded(value) { return encodeURIComponent(String(value)); }
function titleBy(source, id, type) { return request(`/api/v1/titles/by/${encoded(source)}/${encoded(id)}?type=${encoded(type)}`); }
function titleByTmdb(tmdbId, type) { return titleBy('tmdb', tmdbId, type); }
function skipMarkers(input) {
  const base = input.mediaType === 'tv'
    ? `/api/v1/tv/by/tmdb/${encoded(input.tmdbId)}/seasons/${encoded(input.season)}/episodes/${encoded(input.episode)}/skip-markers`
    : `/api/v1/titles/by/tmdb/${encoded(input.tmdbId)}/skip-markers?type=movie`;
  return request(base, { ttl: 7 * 86400 });
}
function episodes(tmdbId, season) { return request(`/api/v1/tv/by/tmdb/${encoded(tmdbId)}/seasons/${encoded(season)}/episodes`, { ttl: 7 * 86400 }); }
function nextEpisode(tmdbId) { return request(`/api/v1/tv/${encoded(tmdbId)}/next-episode`, { ttl: 6 * 3600 }); }
function similar(type, id) { return request(`/api/v1/titles/${encoded(type)}/${encoded(id)}/similar?limit=20`, { ttl: 86400 }); }

module.exports = { enabled, request, titleBy, titleByTmdb, skipMarkers, episodes, nextEpisode, similar, KinoApiError, __test: { keyFor, resetThrottle: () => { nextRequestAt = 0; inFlight.clear(); } } };
