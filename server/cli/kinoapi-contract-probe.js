#!/usr/bin/env node
// Explicit, small contract probe. Never print the API key or raw upstream data.
require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');

const base = (process.env.KINOAPI_BASE_URL || 'https://kinoapi.lampac.dev').replace(/\/$/, '');
const key = process.env.KINOAPI_API_KEY;
const movieId = Number(process.argv[2]);
const tvId = Number(process.argv[3]);
const directorMovieId = Number(process.argv[4]);
if (!key || !Number.isInteger(movieId) || movieId <= 0 || !Number.isInteger(tvId) || tvId <= 0) {
  console.error('Usage: node server/cli/kinoapi-contract-probe.js MOVIE_TMDB_ID TV_TMDB_ID (configured key required)');
  process.exit(1);
}

const routes = [
  ['movie-title', `/api/v1/titles/by/tmdb/${movieId}?type=movie`],
  ['tv-title', `/api/v1/titles/by/tmdb/${tvId}?type=tv`],
  ['movie-credits', `/api/v1/titles/by/tmdb/${movieId}/credits?type=movie`],
  ['tv-credits', `/api/v1/titles/by/tmdb/${tvId}/credits?type=tv`],
  ['movie-markers', `/api/v1/titles/by/tmdb/${movieId}/skip-markers?type=movie`],
  ['tv-markers', `/api/v1/tv/by/tmdb/${tvId}/seasons/1/episodes/1/skip-markers`],
];
if (Number.isInteger(directorMovieId) && directorMovieId > 0) {
  routes.push(['movie-director-credits', `/api/v1/titles/by/tmdb/${directorMovieId}/credits?type=movie`]);
}
const selectedRoutes = process.env.KINOAPI_PROBE_ONLY ? routes.filter(([name]) => name === process.env.KINOAPI_PROBE_ONLY) : routes;
const allowedTextKeys = new Set(['type', 'status', 'source', 'provider', 'job', 'department', 'profession', 'segment', 'rejected', 'code', 'kind']);
const idMap = new Map();
function sanitized(value, keyName = '') {
  if (Array.isArray(value)) {
    const sample = value.slice(0, 3);
    if (keyName === 'data' && value.some(item => item?.profession)) {
      for (const profession of [...new Set(value.map(item => item?.profession).filter(Boolean))]) {
        const item = value.find(entry => entry?.profession === profession);
        if (item && !sample.includes(item)) sample.push(item);
      }
    }
    return sample.map(item => sanitized(item, keyName));
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitized(item, key)]));
  if (typeof value === 'string') {
    if (allowedTextKeys.has(keyName)) return value;
    if (/^(?:intro|recap|credits|preview|start|end|duration)/i.test(keyName) && /^\d+(?:\.\d+)?$/.test(value)) return value;
    return '[redacted]';
  }
  if (typeof value === 'number' && /^(?:id|tmdb|kinopoisk|imdb|personId|actorId)$/i.test(keyName)) {
    if (keyName === 'tmdb' && (value === movieId || value === tvId)) return value;
    const mapKey = `${keyName}:${value}`;
    if (!idMap.has(mapKey)) idMap.set(mapKey, 900000 + idMap.size);
    return idMap.get(mapKey);
  }
  return value;
}
function shape(value) {
  if (Array.isArray(value)) return [value.length ? shape(value[0]) : null];
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
  return value === null ? 'null' : typeof value;
}

async function main() {
  const outputDir = path.resolve(__dirname, '../tests/fixtures/kinoapi-live');
  await fs.mkdir(outputDir, { recursive: true });
  for (const [name, route] of selectedRoutes) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${base}${route}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${key}` }, signal: controller.signal,
      });
      const body = await response.json().catch(() => null);
      const fixture = { endpoint: name, status: response.status, body: sanitized(body) };
      await fs.writeFile(path.join(outputDir, `${name}.json`), `${JSON.stringify(fixture, null, 2)}\n`, { mode: 0o600 });
      console.log(JSON.stringify({ endpoint: name, status: response.status, shape: shape(body),
        ...(name.endsWith('credits') ? { professions: [...new Set((body?.data || []).map(item => item.profession).filter(Boolean))] } : {}),
      }));
      if (response.status === 429) break;
    } catch (error) {
      console.log(JSON.stringify({ endpoint: name, error: error.name === 'AbortError' ? 'timeout' : 'network_unavailable' }));
    } finally { clearTimeout(timer); }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
main().catch(error => { console.error(error.code || error.name || 'probe_failed'); process.exitCode = 1; });
