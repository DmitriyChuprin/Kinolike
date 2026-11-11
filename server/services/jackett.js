// Jackett API — поиск и нормализация метаданных релиза.
const http = require('http');
const dns = require('dns');
const JACKETT_URL = process.env.TORRENT_PARSER_URL || '';
const JACKETT_API_KEY = process.env.TORRENT_PARSER_API_KEY || '';

function httpGet(url) { return new Promise((resolve, reject) => { const req = http.get(url, { timeout: 15000 }, (res) => { let data = ''; res.on('data', (chunk) => { data += chunk; }); res.on('end', () => { if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`)); try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON')); } }); }); req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); }); }); }
function resolveDns(hostname) { return new Promise((resolve, reject) => dns.lookup(hostname, (err, address) => err ? reject(err) : resolve(address))); }
const unique = (items) => [...new Set(items.filter(Boolean))];
const token = (value) => new RegExp(`(?:^|[. _\\-\\[\\]()])(?:${value})(?=$|[. _\\-\\[\\]()])`, 'i');

const AUDIO_STUDIOS = [
  ['LostFilm', /lost[ ._-]?film/i], ['NewStudio', /new[ ._-]?studio/i], ['HDRezka', /hd[ ._-]?rezka/i], ['Кубик в Кубе', /кубик[ ._-]*в[ ._-]*кубе|kubik/i], ['Jaskier', /jaskier/i], ['TVShows', /tvshows/i], ['Baibako', /baibako/i], ['Amedia', /amedia/i], ['ColdFilm', /cold[ ._-]?film/i], ['AlexFilm', /alex[ ._-]?film/i], ['LE-Production', /le[ ._-]?production/i], ['Red Head Sound', /red[ ._-]?head/i], ['StudioBand', /studio[ ._-]?band/i], ['AniLibria', /ani[ ._-]?libria/i], ['AniDUB', /ani[ ._-]?dub/i], ['DubLik.TV', /dublik/i], ['Укр. дубляж', /ukr[ ._-]?(?:dub|дубляж)/i],
];

function parseLanguages(value) {
  const t = String(value || '').toLowerCase(); const result = [];
  if (/(?:\brus(?:sian)?\b|\brussian\b|\bru\b|рус(?:ский)?)/i.test(t)) result.push('ru');
  if (/(?:\beng(?:lish)?\b|\ben\b|англ(?:ийский)?)/i.test(t)) result.push('en');
  if (/(?:\bukr(?:ainian)?\b|\bua\b|укр(?:аинский)?)/i.test(t)) result.push('uk');
  if (/(?:\bger(?:man)?\b|\bde\b|нем(?:ецкий)?)/i.test(t)) result.push('de');
  if (/(?:\bfre(?:nch)?\b|\bfr\b|франц(?:узский)?)/i.test(t)) result.push('fr');
  return unique(result);
}

function parseRelease(title) {
  const raw = String(title || ''); const t = raw.toLowerCase();
  const resolution = /(?:2160p|\b4k\b|\buhd\b)/i.test(raw) ? '2160p' : /1440p/i.test(raw) ? '1440p' : /1080[pi]/i.test(raw) ? '1080p' : /720p/i.test(raw) ? '720p' : /576p/i.test(raw) ? '576p' : /480p/i.test(raw) ? '480p' : /360p/i.test(raw) ? '360p' : null;
  const source = /bdremux|blu[ .-]?ray[ .-]?remux/i.test(raw) ? 'BDRemux' : /blu[ .-]?ray|\bbdrip\b/i.test(raw) ? 'BluRay' : /web[ .-]?dl/i.test(raw) ? 'WEB-DL' : /web[ .-]?rip/i.test(raw) ? 'WEBRip' : /\bhdtv\b/i.test(raw) ? 'HDTV' : /\bdvdrip\b/i.test(raw) ? 'DVDRip' : /\b(?:cam|ts|telesync)\b/i.test(raw) ? 'CAM/TS' : null;
  const videoCodec = /(?:hevc|h[ .-]?265|x265)/i.test(raw) ? 'HEVC' : /(?:avc|h[ .-]?264|x264)/i.test(raw) ? 'H.264' : /av1/i.test(raw) ? 'AV1' : null;
  const hdr = /dolby[ .-]?vision|\bdv\b/i.test(raw) ? 'Dolby Vision' : /hdr10\+?/i.test(raw) ? (t.includes('hdr10+') ? 'HDR10+' : 'HDR10') : /\bhdr\b/i.test(raw) ? 'HDR' : null;
  const studios = AUDIO_STUDIOS.filter(([, pattern]) => pattern.test(raw)).map(([name]) => name);
  const audioType = token('dub|dubbed|дубляж|дублированный').test(raw) ? 'Дубляж' : token('pvo|professional|профессиональный').test(raw) ? 'Проф. многоголосый' : token('mvo|многоголосый').test(raw) ? 'Многоголосый' : token('dvo|двухголосый').test(raw) ? 'Двухголосый' : token('vo|одноголосый|авторский').test(raw) ? 'Одноголосый' : null;
  const audioCodec = /truehd/i.test(raw) ? 'TrueHD' : /atmos/i.test(raw) ? 'Atmos' : /dts(?:-hd)?/i.test(raw) ? 'DTS' : /(?:ddp|eac3|e-ac-3)/i.test(raw) ? 'DD+' : /\bac-?3\b/i.test(raw) ? 'AC-3' : /\baac\b/i.test(raw) ? 'AAC' : null;
  const channels = /(?:^|[^0-9])(7[ .]?1|5[ .]?1|2[ .]?0)(?![0-9])/.exec(raw)?.[1]?.replace(/\s/, '.') || null;
  const subtitleMention = /(?:\bsubs?\b|subtitles?|субтитр)/i.test(raw); const subtitleLanguages = subtitleMention ? parseLanguages(raw) : [];
  return { resolution, source, videoCodec, hdr, audio: { languages: parseLanguages(raw), studios: unique(studios), type: audioType, codec: audioCodec, channels }, subtitles: subtitleMention ? { present: true, languages: subtitleLanguages, kind: /forced|форсир/i.test(raw) ? 'forced' : /sdh|cc/i.test(raw) ? 'sdh' : 'full' } : { present: false, languages: [], kind: null }, confidence: resolution || source || studios.length || subtitleMention ? 'title' : 'none' };
}

function releaseScore(item, sort = 'best') {
  const r = item.release; const resolution = { '2160p': 70, '1440p': 58, '1080p': 45, '720p': 25, '576p': 12, '480p': 8, '360p': 2 }[r.resolution] || 0; const source = { BDRemux: 25, BluRay: 20, 'WEB-DL': 16, WEBRip: 11, HDTV: 6, DVDRip: 3, 'CAM/TS': -60 }[r.source] || 0; const premium = r.hdr ? 8 : 0;
  if (sort === 'seeders') return Number(item.seeders) * 1000 + resolution;
  if (sort === 'quality') return (resolution + source + premium) * 1000 + Math.min(Number(item.seeders), 999);
  if (sort === 'size') return Number(item.size || 0);
  return resolution + source + premium + Math.min(Number(item.seeders || 0), 80) / 4 - Math.min(Number(item.leechers || 0), 40) / 20;
}
function matchesFilters(item, filters = {}) { const r = item.release; if (filters.resolution && r.resolution !== filters.resolution) return false; if (filters.hdr === true && !r.hdr) return false; if (filters.russianAudio === true && !r.audio.languages.includes('ru') && !r.audio.studios.length) return false; if (filters.subtitles === true && !r.subtitles.present) return false; return true; }
function formatResults(data, options = {}) { if (!data.Results || !Array.isArray(data.Results)) return []; return data.Results.map((r) => { const release = parseRelease(r.Title); return { title: r.Title || '', link: r.Link || '', magnetUri: r.MagnetUri || '', size: Number(r.Size) || 0, seeders: Number(r.Seeders) || 0, leechers: Number(r.Leechers) || 0, indexer: r.Indexer || '', category: r.Category || [], publishDate: r.PublishDate || '', details: r.Details || '', release, quality: release.resolution || '', voiceover: [...release.audio.studios, release.audio.type].filter(Boolean).join(', '), subtitles: release.subtitles }; }).filter((item) => matchesFilters(item, options.filters)).sort((a, b) => releaseScore(b, options.sort) - releaseScore(a, options.sort)); }

async function search(query, type = 'movie', options = {}) {
  if (!JACKETT_URL || !JACKETT_API_KEY) throw new Error('Jackett не настроен');
  const categories = type === 'tv' ? '5000' : '2000'; const baseUrl = JACKETT_URL.startsWith('http') ? JACKETT_URL : `http://${JACKETT_URL}`; const parsedUrl = new URL(baseUrl); const qs = new URLSearchParams({ apikey: JACKETT_API_KEY, Query: query, 'Category[]': categories, Sort: 'seeders', Order: 'desc' }); let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) { try { const response = await fetch(`${baseUrl}/api/v2.0/indexers/all/results?${qs}`, { signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error(`HTTP ${response.status}`); return formatResults(await response.json(), options); } catch (fetchErr) { lastError = fetchErr; console.error(`[Jackett] Fetch attempt ${attempt}/3 failed: ${fetchErr.message}`); try { const ip = await resolveDns(parsedUrl.hostname); return formatResults(await httpGet(`http://${ip}${parsedUrl.pathname}/api/v2.0/indexers/all/results?${qs}`), options); } catch (httpErr) { lastError = httpErr; console.error(`[Jackett] Native http attempt ${attempt}/3 failed: ${httpErr.message}`); } if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt)); } }
  throw lastError;
}
module.exports = { search, parseRelease, formatResults, matchesFilters };
