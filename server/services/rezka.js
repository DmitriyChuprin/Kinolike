// Direct Rezka adapter.  Unlike Lampac providers it resolves a title by name,
// keeps the site's anti-bot cookies server-side, and proxies every HLS request
// so the browser never receives a short-lived CDN URL.
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const fetch = require('node-fetch');
// The proxy is optional.  Keeping this lazy also lets a deployment start
// while an older image is being refreshed; direct Rezka access needs no agent.
let HttpsProxyAgent;
try { ({ HttpsProxyAgent } = require('https-proxy-agent')); } catch (_) { HttpsProxyAgent = null; }

const HOST = (process.env.REZKA_HOST || 'https://hdrezka.me').replace(/\/+$/, '');
const PROXY_HTTP = String(process.env.REZKA_PROXY_HTTP || '').trim();
const TIMEOUT_MS = Math.max(1000, Number(process.env.REZKA_TIMEOUT_MS) || 45000);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const jar = new Map();
const cache = new Map();
const references = new Map();
if (PROXY_HTTP && !HttpsProxyAgent) throw new Error('REZKA_PROXY_HTTP requires the https-proxy-agent package');
const proxyAgent = PROXY_HTTP ? new HttpsProxyAgent(PROXY_HTTP) : undefined;

function cached(key, minutes, factory) {
  const value = cache.get(key);
  if (value && value.expiresAt > Date.now()) return value.value;
  return Promise.resolve(factory()).then((result) => { cache.set(key, { value: result, expiresAt: Date.now() + minutes * 60000 }); return result; });
}
function cookieHeader() { return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; '); }
function absorbCookies(response) {
  const values = response.headers.raw()['set-cookie'] || [];
  for (const cookie of values) {
    const match = String(cookie).match(/^([^=;]+)=([^;]*)/);
    if (!match) continue;
    if (!match[2] || match[2] === 'deleted') jar.delete(match[1]); else jar.set(match[1], match[2]);
  }
}
async function request(url, options = {}) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: options.method || 'GET', body: options.body, redirect: 'follow', signal: controller.signal,
      agent: proxyAgent,
      headers: { 'user-agent': UA, 'accept-language': 'ru-RU,ru;q=0.9', accept: options.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ...(jar.size ? { cookie: cookieHeader() } : {}), ...(options.headers || {}) },
    });
    absorbCookies(response);
    return { status: response.status, body: await response.text() };
  } catch (error) { if (error.name === 'AbortError') throw new Error('Rezka request timed out'); throw new Error(`Rezka network request failed${error.code ? ` (${error.code})` : ''}`); }
  finally { clearTimeout(timer); }
}
async function solveAnubis(html, redirect) {
  const fragment = String(html).match(/\bid\s*=\s*["']anubis_challenge["'][^>]*>([\s\S]*?)<\//);
  if (!fragment) return false;
  let challenge; try { challenge = JSON.parse(fragment[1].trim()); } catch { return false; }
  const id = challenge?.challenge?.id; const randomData = challenge?.challenge?.randomData; const difficulty = Number(challenge?.rules?.difficulty || 2);
  if (!id || !randomData || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 8) return false;
  const prefix = Buffer.from(randomData, 'utf8'); const fullBytes = Math.floor(difficulty / 2); const odd = difficulty % 2;
  let nonce = 0; let hash;
  for (;;) {
    hash = crypto.createHash('sha256').update(Buffer.concat([prefix, Buffer.from(String(nonce))])).digest();
    let valid = true; for (let i = 0; i < fullBytes; i += 1) if (hash[i] !== 0) { valid = false; break; }
    if (valid && (!odd || (hash[fullBytes] & 0xf0) === 0)) break;
    nonce += 1;
  }
  jar.set('techaro.lol-anubis-cookie-verification', id);
  const url = `${HOST}/.within.website/x/cmd/anubis/api/pass-challenge?id=${encodeURIComponent(id)}&response=${encodeURIComponent(hash.toString('hex'))}&nonce=${nonce}&redir=${encodeURIComponent(redirect)}&elapsedTime=5`;
  const response = await fetch(url, { redirect: 'manual', agent: proxyAgent, headers: { 'user-agent': UA, referer: `${HOST}/`, ...(jar.size ? { cookie: cookieHeader() } : {}) } });
  absorbCookies(response); return true;
}
async function get(url, options) { let result = await request(url, options); if (result.body.includes('anubis_challenge') && await solveAnubis(result.body, url)) result = await request(url, options); if (result.status < 200 || result.status >= 300) throw new Error(`Rezka HTTP ${result.status}`); return result; }
function ajax(href, body) {
  const nonce = `${Math.floor(Date.now() / 1000)}${101 + Math.floor(Math.random() * 899)}`;
  return get(`${HOST}/ajax/get_cdn_series/?t=${nonce}`, { method: 'POST', body, accept: 'application/json, text/javascript, */*; q=0.01', headers: { origin: HOST, referer: `${HOST}/${href}`, 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' } }).then(({ body: text }) => { try { return JSON.parse(text); } catch { return null; } });
}
function parseVoices(html) { return [...String(html).matchAll(/<[^>]+data-translator_id="([0-9]+)"[^>]*>([^<]*)(?:<img title="([^"]+)"[^>]*\/>)?/g)].filter((match) => !/prem_translator/.test(match[0])).map((match) => ({ id: match[1], name: (match[2].trim() || 'Оригинал') + (match[3] ? ` (${match[3].trim()})` : '') })); }
async function page(href) {
  return cached(`page:${href}`, 45, async () => {
    const { body } = await get(`${HOST}/${href}`);
    const id = (href.match(/\/([0-9]+)-[^/]+\.html/) || [])[1] || '';
    const translator = (body.match(/\.initCDNSeriesEvents\([0-9]+, ([0-9]+),/) || [])[1] || null;
    return { href, id, favs: (body.match(/id="ctrl_favs" value="([^"]+)"/) || [])[1] || '', isSeries: body.includes('data-season_id=') || /initCDNSeriesEvents\(/.test(body), voices: parseVoices(body), translator };
  });
}
async function findTitle(input) {
  const query = String(input.title || input.originalTitle || '').trim(); if (!query) throw new Error('Rezka needs a title');
  const key = `search:${input.mediaType}:${query}:${input.year || ''}`;
  return cached(key, 30, async () => {
    const { body } = await get(`${HOST}/search/?do=search&subaction=search&q=${encodeURIComponent(query)}`);
    const matches = [...body.matchAll(/href="https?:\/\/[^/]+\/([^"]+)">([^<]+)<\/a>\s*<div>(\d{4})/g)].map((match) => ({ href: match[1], year: Number(match[3]), isMovie: match[1].startsWith('films/') }));
    const wantedMovie = input.mediaType === 'movie';
    const candidates = matches.filter((match) => match.isMovie === wantedMovie);
    const exactYear = candidates.find((match) => input.year && match.year === Number(input.year));
    const chosen = exactYear || candidates[0];
    if (!chosen) throw new Error('Rezka title not found');
    return chosen.href;
  });
}
async function lookup(input) {
  const href = await findTitle(input); const info = await page(href);
  if (!info.id || !info.voices.length || info.isSeries !== (input.mediaType === 'tv')) throw new Error('Rezka returned an incompatible title');
  if (input.mediaType === 'movie') return { href, type: 'movie', voices: info.voices.map((voice) => ({ ...voice, quality: '720p' })) };
  const voice = info.voices.find((item) => item.id === String(input.translationId || info.translator)) || info.voices[0];
  const payload = await ajax(href, `id=${encodeURIComponent(info.id)}&translator_id=${encodeURIComponent(voice.id)}&action=get_episodes`);
  const seasons = [...String(payload?.seasons || '').matchAll(/data-tab_id="([0-9]+)"/g)].map((match) => Number(match[1]));
  if (!input.season || !input.translationId) return { href, type: 'series', voices: info.voices.map((item) => ({ ...item, quality: '720p' })), seasons };
  const rx = new RegExp(`data-season_id="${Number(input.season)}" data-episode_id="([0-9]+)"[^>]*>([^<]*)</li>`, 'g'); const episodes = [];
  for (const match of String(payload?.episodes || '').matchAll(rx)) episodes.push({ season: Number(input.season), episode: Number(match[1]), name: match[2].trim() || `${match[1]} серия`, voiceId: voice.id });
  return { href, type: 'series', voices: [{ ...voice, quality: '720p' }], seasons, episodes };
}
function normalizeVoices(data) { return (data?.voices || []).map((voice) => ({ id: String(voice.id), name: String(voice.name), quality: '720p' })); }
function normalizeSeasons(data) { return [...new Set((data?.seasons || []).map(Number).filter(Number.isInteger))].sort((a, b) => a - b); }
function normalizeEpisodes(data) { return (data?.episodes || []).map((item) => ({ season: Number(item.season), episode: Number(item.episode), name: String(item.name || `${item.episode} серия`) })).filter((item) => item.season > 0 && item.episode > 0).sort((a, b) => a.episode - b.episode); }
function parse720(raw) {
  const links = [];
  for (const match of String(raw || '').matchAll(/\[([^\]]+)\]([^,\[]+)/g)) {
    const label = match[1].replace(/<[^>]+>/g, '').trim();
    if (!/(^|\D)720p?($|\D)/i.test(label)) continue;
    const urls = match[2].split(' or ').map((part) => (part.match(/https?:\/\/[^\s\[]+/) || [])[0]).filter(Boolean);
    let url = urls.find((item) => item.includes(':hls:')) || urls.find((item) => /\.m3u8(?:\?|$)/i.test(item)) || urls[0];
    if (url && !url.includes('.m3u8') && !url.includes(':hls:')) url = `${url}:hls:manifest.m3u8`;
    if (url) links.push({ label: '720p', url });
  }
  return links[0] || null;
}
async function stream(data, selection) {
  const info = await page(data.href); const voiceId = String(selection.translationId || data.voices?.[0]?.id || ''); if (!voiceId) throw new Error('Rezka translation is missing');
  const body = selection.season && selection.episode
    ? `id=${encodeURIComponent(info.id)}&translator_id=${encodeURIComponent(voiceId)}&season=${selection.season}&episode=${selection.episode}&favs=&action=get_stream`
    : `id=${encodeURIComponent(info.id)}&translator_id=${encodeURIComponent(voiceId)}&is_camrip=0&is_ads=0&is_director=0&favs=${encodeURIComponent(info.favs)}&action=get_movie`;
  const result = await ajax(data.href, body); const selected = parse720(result?.url);
  if (!selected) throw new Error('Rezka does not provide a 720p stream for this title');
  return { url: selected.url, watch: { origin: HOST, referer: `${HOST}/` } };
}
function validUrl(value) { try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url : null; } catch { return null; } }
function createReference(userId, url, watch) {
  const target = validUrl(url); if (!target) throw new Error('Rezka returned an invalid stream URL');
  const now = Date.now(); for (const [key, value] of references) if (value.expiresAt < now) references.delete(key);
  const id = crypto.randomBytes(24).toString('base64url'); references.set(id, { userId: Number(userId), url: target.toString(), watch, expiresAt: now + 30 * 60000 }); return id;
}
function getReference(userId, id) { const reference = references.get(String(id)); if (!reference || reference.userId !== Number(userId) || reference.expiresAt < Date.now()) { references.delete(String(id)); return null; } return reference; }
function rewriteManifest(text, base, userId, watch) { const rewrite = (value) => { const target = validUrl(new URL(value, base).toString()); return target ? `/api/streaming/rezka/hls/${createReference(userId, target, watch)}` : value; }; return String(text).split(/\r?\n/).map((line) => !line || !line.startsWith('#') ? (line ? rewrite(line.trim()) : line) : line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${rewrite(uri)}"`)).join('\n'); }
function proxy(req, res, reference, userId, redirects = 0) {
  if (redirects > 4) return res.status(502).json({ error: 'Rezka CDN redirected too many times' });
  const target = validUrl(reference.url); if (!target) return res.status(404).end();
  const transport = target.protocol === 'https:' ? https : http;
  const upstream = transport.request(target, { method: 'GET', timeout: TIMEOUT_MS, agent: target.protocol === 'https:' ? proxyAgent : undefined, headers: { 'user-agent': UA, accept: '*/*', origin: reference.watch?.origin || HOST, referer: reference.watch?.referer || `${HOST}/`, ...(req.headers.range ? { range: req.headers.range } : {}) } }, (response) => {
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) { response.resume(); return proxy(req, res, { ...reference, url: new URL(response.headers.location, target).toString() }, userId, redirects + 1); }
    const contentType = String(response.headers['content-type'] || ''); const manifest = /mpegurl/i.test(contentType) || /\.m3u8(?::|\?|$)/i.test(target.pathname);
    res.status(response.statusCode || 502);
    if (manifest) { let body = ''; response.setEncoding('utf8'); response.on('data', (chunk) => { body += chunk; }); response.on('end', () => res.type('application/vnd.apple.mpegurl').send(rewriteManifest(body, target, userId, reference.watch))); response.on('error', () => res.end()); return; }
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) if (response.headers[name]) res.setHeader(name, response.headers[name]); response.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('timeout'))); upstream.on('error', (error) => { if (!res.headersSent) res.status(502).json({ error: `Rezka stream unavailable: ${error.message}` }); else res.end(); }); upstream.end();
}
module.exports = { lookup, normalizeVoices, normalizeSeasons, normalizeEpisodes, parse720, stream, createReference, getReference, proxy };
