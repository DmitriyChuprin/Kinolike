const crypto = require('crypto');
const fetch = require('node-fetch');
const db = require('../db/database');
const rateLimit = require('./kinoapiRateLimit');

const BASE_URL = (process.env.KINOAPI_BASE_URL || 'https://kinoapi.lampac.dev').replace(/\/$/, '');
const API_KEY = process.env.KINOAPI_API_KEY;
const TIMEOUT_MS = Math.max(500, Number(process.env.KINOAPI_TIMEOUT_MS) || 4000);
const TTL_SECONDS = Math.max(60, Number(process.env.KINOAPI_CACHE_TTL_SECONDS) || 86400);
const inFlight = new Map();
let lastCleanupAt = 0;
const MAX_COOLDOWN_WAIT_MS = 10000;

class KinoApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function enabled() { return Boolean(API_KEY); }
function keyFor(path) { return crypto.createHash('sha256').update(`${BASE_URL}${path}`).digest('hex'); }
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
async function cleanExpiredCache() {
  if (Date.now() - lastCleanupAt < 60000) return;
  lastCleanupAt = Date.now();
  try {
    await db.query(`DELETE FROM kinoapi_cache WHERE ctid IN (
      SELECT ctid FROM kinoapi_cache WHERE expires_at < clock_timestamp() LIMIT 500
    )`);
  } catch (err) { safeLog(`cache cleanup failed: ${err.message}`); }
}
async function throttle() {
  // A shared PostgreSQL reservation coordinates all KinoLike workers. If it
  // fails, skip optional enrichment rather than risk exceeding the IP quota.
  for (let i = 0; i < 3; i += 1) {
    const cooldown = await rateLimit.cooldownWait();
    if (cooldown > MAX_COOLDOWN_WAIT_MS) return false;
    if (cooldown > 0) await sleep(cooldown);
    const wait = await rateLimit.reserveSlot();
    if (wait === null) return false;
    if (wait) await sleep(wait);
    if ((await rateLimit.cooldownWait()) === 0) return true;
  }
  return false;
}
function retryAfterMs(value, now = Date.now(), serverDate) {
  if (typeof value !== 'string' || !value.trim()) return 1000;
  const trimmed = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.max(0, Math.ceil(Number(trimmed) * 1000));
  const date = Date.parse(trimmed);
  if (!Number.isFinite(date)) return 1000;
  const fromLocalClock = date - now;
  const serverNow = Date.parse(serverDate);
  // The server Date header reduces the risk of an application clock running
  // ahead. Its one-second precision warrants a one-second safety margin.
  const fromServerClock = Number.isFinite(serverNow) ? date - serverNow + 1000 : 0;
  return Math.max(0, fromLocalClock, fromServerClock);
}

async function request(path, { fetchImpl = fetch, ttl = TTL_SECONDS } = {}) {
  if (!enabled()) return null;
  const cacheKey = keyFor(path);
  const cached = await cacheGet(cacheKey);
  if (cached) return cached;
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);
  const job = (async () => {
    await cleanExpiredCache();
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        if (!await throttle()) return null;
      } catch (err) { safeLog(`rate limiter unavailable: ${err.message}`); return null; }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetchImpl(`${BASE_URL}${path}`, {
          headers: { Accept: 'application/json', Authorization: `Bearer ${API_KEY}` }, signal: controller.signal,
        });
        if (response.ok) {
          const payload = await response.json();
          await cachePut(cacheKey, payload, typeof ttl === 'function' ? ttl(payload) : ttl);
          return payload;
        }
        // Authentication and absent titles never improve with a retry.
        if ([401, 403, 404].includes(response.status)) { safeLog(`${response.status} for ${path}`); return null; }
        if (response.status === 429) {
          const delay = retryAfterMs(response.headers?.get('retry-after'), Date.now(), response.headers?.get('date'));
          try { await rateLimit.deferFor(delay); }
          catch (err) { safeLog(`rate limiter unavailable: ${err.message}`); return null; }
          if (attempt === 0 && delay <= MAX_COOLDOWN_WAIT_MS) continue;
          return null;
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
function markerTtl(payload) {
  if (payload?.meta?.status === 'pending') return 60;
  if (payload?.meta?.status === 'not_found') return 6 * 3600;
  return 7 * 86400;
}
function titleBy(source, id, type, options) { return request(`/api/v1/titles/by/${encoded(source)}/${encoded(id)}?type=${encoded(type)}`, options); }
function titleByTmdb(tmdbId, type, options) { return titleBy('tmdb', tmdbId, type, options); }
function creditsByTmdb(tmdbId, type, options = {}) {
  return request(`/api/v1/titles/by/tmdb/${encoded(tmdbId)}/credits?type=${encoded(type)}`, { ttl: 7 * 86400, ...options });
}
function skipMarkers(input, options = {}) {
  const base = input.mediaType === 'tv'
    ? `/api/v1/tv/by/tmdb/${encoded(input.tmdbId)}/seasons/${encoded(input.season)}/episodes/${encoded(input.episode)}/skip-markers`
    : `/api/v1/titles/by/tmdb/${encoded(input.tmdbId)}/skip-markers?type=movie`;
  // The duration comes from the active player, never from TMDB metadata.
  const durationMs = Number(input.duration) > 0 && Number.isFinite(Number(input.duration))
    ? Math.round(Number(input.duration) * 1000) : null;
  const path = durationMs ? `${base}${base.includes('?') ? '&' : '?'}duration_ms=${durationMs}` : base;
  return request(path, { ttl: markerTtl, ...options });
}
function episodes(tmdbId, season, options = {}) { return request(`/api/v1/tv/by/tmdb/${encoded(tmdbId)}/seasons/${encoded(season)}/episodes`, { ttl: 7 * 86400, ...options }); }
function nextEpisode(tmdbId, options = {}) { return request(`/api/v1/tv/${encoded(tmdbId)}/next-episode`, { ttl: 6 * 3600, ...options }); }
function similar(type, id, options = {}) { return request(`/api/v1/titles/${encoded(type)}/${encoded(id)}/similar?limit=20`, { ttl: 86400, ...options }); }
function latest(limit = 60, options = {}) {
  const count = Math.max(1, Math.min(100, Number(limit) || 60));
  return request(`/api/v1/titles/latest?limit=${count}`, { ttl: 86400, ...options });
}
function catalog({ type, yearFrom, yearTo, country, page = 1, limit = 100 } = {}, options = {}) {
  if (!['movie', 'tv'].includes(type)) throw new Error('Kino catalog requires movie or tv type');
  const params = new URLSearchParams({
    type,
    yearFrom: String(Math.trunc(yearFrom)),
    yearTo: String(Math.trunc(yearTo)),
    sort: 'popularity', order: 'desc',
    page: String(Math.max(1, Math.trunc(page) || 1)),
    limit: String(Math.max(1, Math.min(100, Math.trunc(limit) || 100))),
  });
  if (country) params.set('country', country);
  return request(`/api/v1/titles?${params}`, { ttl: 86400, ...options });
}

function releaseCalendar({ from, to, type, limit = 100 }, options = {}) {
  if ((type && !['movie', 'tv'].includes(type)) || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new Error('Kino release calendar requires a valid date range and optional media type');
  }
  const params = new URLSearchParams({ from, to, limit: String(Math.max(1, Math.min(100, Math.trunc(limit) || 100))) });
  if (type) params.set('type', type);
  return request(`/api/v1/releases/calendar?${params}`, { ttl: 86400, ...options });
}

module.exports = { enabled, request, titleBy, titleByTmdb, creditsByTmdb, skipMarkers, episodes, nextEpisode, similar, latest, catalog, releaseCalendar, KinoApiError, __test: { keyFor, retryAfterMs, markerTtl, cleanExpiredCache, resetThrottle: () => { inFlight.clear(); lastCleanupAt = Date.now(); }, resetCleanup: () => { lastCleanupAt = 0; } } };
