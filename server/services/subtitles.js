// English subtitle resolution for online players. This module
// never returns provider/OpenSubtitles URLs to browsers: text is fetched,
// bounded, normalized to WebVTT and exposed through a user-bound short-lived
// reference instead.
const crypto = require('node:crypto');
const db = require('../db/database');

const API = 'https://api.opensubtitles.com/api/v1';
const API_KEY = process.env.OPENSUBTITLES_API_KEY || '';
const USER_AGENT = process.env.OPENSUBTITLES_USER_AGENT || 'KinoLike v1.0';
const USERNAME = process.env.OPENSUBTITLES_USERNAME || '';
const PASSWORD = process.env.OPENSUBTITLES_PASSWORD || '';
const TIMEOUT_MS = Math.max(1000, Number(process.env.SUBTITLES_TIMEOUT_MS) || 6000);
const MAX_BYTES = Math.max(32 * 1024, Number(process.env.SUBTITLES_MAX_BYTES) || 2 * 1024 * 1024);
const refs = new Map();
let accessToken = null;

function cleanExpiredRefs(now = Date.now()) {
  for (const [id, value] of refs) if (value.expiresAt < now) refs.delete(id);
  if (refs.size > 10_000) {
    const oldest = [...refs.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt).slice(0, 1_000);
    oldest.forEach(([id]) => refs.delete(id));
  }
}

function validInput(input) {
  if (!Number.isInteger(Number(input.tmdbId)) || Number(input.tmdbId) <= 0 || !['movie', 'tv'].includes(input.mediaType)) throw new Error('Некорректный медиаресурс для субтитров');
  if (!String(input.title || '').trim()) throw new Error('Для поиска субтитров нужно название');
  if (input.mediaType === 'tv' && (!Number.isInteger(Number(input.season)) || !Number.isInteger(Number(input.episode)))) throw new Error('Для сериала нужны сезон и серия');
}
function cacheKey(input) { return crypto.createHash('sha256').update(JSON.stringify([input.tmdbId, input.mediaType, input.season || 0, input.episode || 0, input.imdbId || '', input.title, input.year || 0, input.duration || 0, input.source || '', input.translationId || ''])).digest('hex'); }
function headers() { return { Accept: 'application/json', 'Api-Key': API_KEY, 'User-Agent': USER_AGENT }; }
async function fetchBounded(url, options = {}) {
  const { allowRedirects = false, ...request } = options;
  // One retry is enough for a transient upstream failure; 4xx responses are
  // never retried, so quota/authentication errors cannot turn into a loop.
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, { ...request, redirect: allowRedirects ? 'follow' : 'error', signal: controller.signal });
      if (!response.ok) { const error = new Error(`subtitle HTTP ${response.status}`); error.status = response.status; throw error; }
      const length = Number(response.headers.get('content-length') || 0);
      if (length > MAX_BYTES) throw new Error('subtitle is too large');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_BYTES) throw new Error('subtitle is too large');
      return { response, bytes };
    } catch (error) {
      if (attempt || (error.status && error.status < 500) || error.name === 'AbortError') throw error;
    } finally { clearTimeout(timer); }
  }
  throw new Error('subtitle request failed');
}
async function openSubtitlesHeaders() {
  if (!USERNAME || !PASSWORD || accessToken) return { ...headers(), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
  const login = await fetchBounded(`${API}/login`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USERNAME, password: PASSWORD }), allowRedirects: true });
  accessToken = JSON.parse(login.bytes.toString('utf8'))?.token || null;
  return { ...headers(), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
}
function toVtt(text) {
  const source = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  if (/^WEBVTT(?:\s|$)/i.test(source.trim())) return source;
  // SRT uses comma milliseconds. Keep cue settings and strip numeric indexes.
  const body = source.split('\n').map((line) => line.replace(/(\d\d:\d\d:\d\d),([0-9]{3})/g, '$1.$2')).join('\n');
  if (!/\d\d:\d\d:\d\d\.\d{3}\s+-->/.test(body)) throw new Error('unsupported subtitle format');
  return `WEBVTT\n\n${body.replace(/(^|\n)\d+\n(?=\d\d:\d\d:\d\d\.\d{3}\s+-->)/g, '$1')}`;
}
function isEnglish(item) { const lang = String(item?.language || item?.lang || item?.srclang || item?.attributes?.language || '').toLowerCase(); return lang === 'en' || lang.startsWith('en-') || /english/i.test(String(item?.label || item?.title || item?.name || '')); }
function providerCandidates(data, stream, adapter) {
  // Rezka has no Lampac URL resolver. It can still use the common
  // OpenSubtitles fallback without attempting to fetch an unsafe provider URL.
  if (!adapter) return Promise.resolve([]);
  const values = []; const visit = (x) => { if (Array.isArray(x)) return x.forEach(visit); if (!x || typeof x !== 'object') return; values.push(x); Object.values(x).forEach(visit); }; visit(data);
  const tracks = values.filter(isEnglish).flatMap((item) => [item.url, item.src, item.file, item.subtitle_url, item.vtt, item.srt].filter(Boolean));
  // HLS master manifests are also a documented source of embedded subtitle
  // renditions. Only Lampac's already allow-listed resolver may produce URLs.
  const fromManifest = async () => {
    try {
      const manifestUrl = adapter.lampacStreamUrl(stream);
      const { bytes } = await fetchBounded(manifestUrl);
      return [...bytes.toString('utf8').matchAll(/#EXT-X-MEDIA:([^\n]+TYPE=SUBTITLES[^\n]*)/gi)].flatMap((match) => {
        const attributes = match[1]; const lang = /LANGUAGE="?([^,"]+)/i.exec(attributes)?.[1] || ''; const uri = /URI="([^"]+)"/i.exec(attributes)?.[1];
        if (!uri || !/^en(?:-|$)/i.test(lang)) return [];
        const resolved = adapter.resolvePlaylistValue(manifestUrl, uri); return resolved ? [resolved.toString()] : [];
      });
    } catch { return []; }
  };
  const safe = tracks.flatMap((url) => { try { return [adapter.resolvePlaylistValue(adapter.lampacStreamUrl(stream), url)?.toString()].filter(Boolean); } catch { return []; } });
  return fromManifest().then((manifestTracks) => [...new Set([...safe, ...manifestTracks])]);
}
function score(item, input) {
  const a = item.attributes || {}; let value = 0;
  if (String(a.imdb_id || '') === String(input.imdbId || '').replace(/^tt/, '')) value += 100;
  if (Number(a.tmdb_id) === Number(input.tmdbId)) value += 70;
  if (input.mediaType === 'tv' && Number(a.season_number) === Number(input.season) && Number(a.episode_number) === Number(input.episode)) value += 80;
  if (Number(a.year) === Number(input.year)) value += 15;
  if (Number(a.fps) && Number(input.fps)) value += Math.max(0, 12 - Math.abs(Number(a.fps) - Number(input.fps)) * 4);
  if (Number(a.duration) && Number(input.duration)) value += Math.max(0, 12 - Math.abs(Number(a.duration) - Number(input.duration)) / 60);
  if (a.hearing_impaired) value -= 1; return value;
}
async function openSubtitles(input) {
  if (!API_KEY) return null;
  const apiHeaders = await openSubtitlesHeaders();
  const qs = new URLSearchParams({ languages: 'en', order_by: 'download_count', order_direction: 'desc' });
  if (/^tt\d+$/i.test(input.imdbId || '')) qs.set('imdb_id', String(input.imdbId).slice(2));
  else { qs.set('tmdb_id', String(input.tmdbId)); qs.set('query', `${input.originalTitle || input.title}${input.mediaType === 'tv' && input.episodeTitle ? ` ${input.episodeTitle}` : ''}`.slice(0, 200)); }
  if (input.mediaType === 'tv') { qs.set('season_number', String(input.season)); qs.set('episode_number', String(input.episode)); }
  const { bytes } = await fetchBounded(`${API}/subtitles?${qs}`, { headers: apiHeaders, allowRedirects: true });
  const body = JSON.parse(bytes.toString('utf8')); const choice = (body.data || []).filter(isEnglish).sort((a, b) => score(b, input) - score(a, input))[0];
  const fileId = choice?.attributes?.files?.[0]?.file_id;
  if (!fileId) return null;
  const download = await fetchBounded(`${API}/download`, { method: 'POST', headers: { ...apiHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: fileId, sub_format: 'srt' }), allowRedirects: true });
  const link = JSON.parse(download.bytes.toString('utf8'))?.link;
  const url = new URL(String(link || ''));
  if (url.protocol !== 'https:' || !/(^|\.)opensubtitles\.(com|org)$/i.test(url.hostname)) throw new Error('unsafe OpenSubtitles download URL');
  const file = await fetchBounded(url, { headers: { 'User-Agent': USER_AGENT, 'Api-Key': API_KEY }, allowRedirects: true });
  const finalUrl = new URL(file.response.url);
  if (finalUrl.protocol !== 'https:' || !/(^|\.)opensubtitles\.(com|org)$/i.test(finalUrl.hostname)) throw new Error('unsafe OpenSubtitles redirect URL');
  return { content: toVtt(file.bytes.toString('utf8')), meta: { source: 'opensubtitles', fileId, score: score(choice, input) } };
}
async function store(cache, value) {
  await db.query(`INSERT INTO subtitle_search_cache (cache_key, source, result, expires_at) VALUES ($1,$2,$3,CURRENT_TIMESTAMP + INTERVAL '24 hours') ON CONFLICT (cache_key) DO UPDATE SET source=EXCLUDED.source,result=EXCLUDED.result,expires_at=EXCLUDED.expires_at,updated_at=CURRENT_TIMESTAMP`, [cache, value.meta?.source || 'none', value.meta || {}]);
  if (value.content) await db.query(`INSERT INTO subtitle_content_cache (cache_key, content, expires_at) VALUES ($1,$2,CURRENT_TIMESTAMP + INTERVAL '24 hours') ON CONFLICT (cache_key) DO UPDATE SET content=EXCLUDED.content,expires_at=EXCLUDED.expires_at,created_at=CURRENT_TIMESTAMP`, [cache, value.content]);
}
function createRef(userId, cache) { cleanExpiredRefs(); const id = crypto.randomBytes(24).toString('base64url'); refs.set(id, { userId: Number(userId), cache, expiresAt: Date.now() + 30 * 60 * 1000 }); return `/api/streaming/subtitles/${id}`; }
async function resolve({ userId, input, sourceData, stream, adapter }) {
  validInput(input); const cache = cacheKey(input);
  try { const { rows } = await db.query(`SELECT c.content, s.result, s.source FROM subtitle_search_cache s LEFT JOIN subtitle_content_cache c ON c.cache_key=s.cache_key AND c.expires_at>CURRENT_TIMESTAMP WHERE s.cache_key=$1 AND s.expires_at>CURRENT_TIMESTAMP`, [cache]); if (rows[0]?.content) return { available: true, url: createRef(userId, cache), source: rows[0].source }; } catch { /* cache failure must not block playback */ }
  let value = null;
  try {
    const urls = await providerCandidates(sourceData, stream, adapter);
    for (const url of urls) { try { const file = await fetchBounded(url); value = { content: toVtt(file.bytes.toString('utf8')), meta: { source: 'provider' } }; break; } catch {} }
    if (!value) value = await openSubtitles(input);
  } catch (err) { console.warn('[Subtitles] lookup unavailable:', err.message); }
  try { await store(cache, value || { meta: { source: 'none' } }); } catch {}
  return value ? { available: true, url: createRef(userId, cache), source: value.meta.source } : { available: false };
}
async function contentFor(userId, id) { const ref = refs.get(id); if (!ref || ref.userId !== Number(userId) || ref.expiresAt < Date.now()) { refs.delete(id); return null; } const { rows } = await db.query(`SELECT content FROM subtitle_content_cache WHERE cache_key=$1 AND expires_at>CURRENT_TIMESTAMP`, [ref.cache]); return rows[0]?.content || null; }
module.exports = { resolve, contentFor, toVtt, score, validInput };
