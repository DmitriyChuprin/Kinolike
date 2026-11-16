const INTRODB_URL = process.env.INTRODB_API_URL || 'https://api.introdb.app';
const SKIPDB_URL = process.env.SKIPDB_API_URL || 'https://api.skipdb.tv';
const kinoapi = require('./kinoapi');
const TIMEOUT_MS = Number(process.env.SEGMENTS_API_TIMEOUT_MS) || 3500;

function assessSegment(value, duration) {
  if (!value || typeof value !== 'object') return { segment: null, reason: 'missing' };
  const rawStart = value.start ?? value.start_sec ?? (value.start_ms === undefined ? undefined : Number(value.start_ms) / 1000);
  const rawEnd = value.end ?? value.end_sec ?? (value.end_ms === undefined ? undefined : Number(value.end_ms) / 1000);
  // Number(null) is zero: without this explicit presence check, a partial
  // upstream marker can incorrectly create a skip button at the start.
  if (rawStart === null || rawStart === undefined || rawEnd === null || rawEnd === undefined) return { segment: null, reason: 'incomplete' };
  const start = Number(rawStart);
  const end = Number(rawEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return { segment: null, reason: 'invalid_range' };
  // A broken upstream response must never result in a destructive seek.
  if (duration > 0 && (start > duration + 2 || end > duration + 2)) return { segment: null, reason: 'beyond_video_duration' };
  return { segment: { start, end: duration > 0 && end > duration ? duration : end }, reason: null };
}
function validSegment(value, duration) { return assessSegment(value, duration).segment; }

async function getJson(url, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return await response.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function introDbUrl(input) {
  const query = new URLSearchParams({ imdb_id: input.imdbId });
  if (input.mediaType === 'movie') query.set('is_movie', 'true');
  else { query.set('season', String(input.season)); query.set('episode', String(input.episode)); }
  return `${INTRODB_URL}/segments?${query}`;
}

async function introdb(input, fetchImpl) {
  const data = await getJson(introDbUrl(input), fetchImpl);
  if (!data) return null;
  const intro = validSegment(data.intro, input.duration);
  // IntroDB calls end credits "outro"; accept credits for forward-compatible payloads.
  const credits = validSegment(data.outro, input.duration) || validSegment(data.credits, input.duration);
  return intro || credits ? { intro, credits, source: 'introdb' } : null;
}

async function skipdb(input, fetchImpl) {
  const query = new URLSearchParams({ imdb_id: input.imdbId, adjust: 'conservative' });
  if (input.duration > 0) query.set('duration', String(input.duration));
  if (input.mediaType === 'tv') { query.set('season', String(input.season)); query.set('episode', String(input.episode)); }
  const data = await getJson(`${SKIPDB_URL}/api/segments?${query}`, fetchImpl);
  if (!data?.segments) return null;
  const intro = validSegment(data.segments.intro, input.duration);
  const credits = validSegment(data.segments.outro, input.duration);
  return intro || credits ? { intro, credits, source: 'skipdb' } : null;
}

async function kino(input) {
  const payload = await kinoapi.skipMarkers(input);
  const data = payload?.data;
  if (!data) {
    console.info(`[Segments] kinoapi: no markers (${payload?.meta?.status || 'unavailable'})`);
    return null;
  }
  if (!['introStart', 'introEnd', 'creditsStart', 'creditsEnd'].some(key => Object.hasOwn(data, key))) {
    console.info('[Segments] kinoapi: unsupported_payload_shape');
    return null;
  }
  const introResult = assessSegment({ start: data.introStart, end: data.introEnd }, input.duration);
  const creditsResult = assessSegment({ start: data.creditsStart, end: data.creditsEnd }, input.duration);
  const intro = introResult.segment;
  const credits = creditsResult.segment;
  if (!intro || !credits) console.info(`[Segments] kinoapi: intro=${introResult.reason || 'accepted'}, credits=${creditsResult.reason || 'accepted'}`);
  return intro || credits ? { intro, credits, source: 'kinoapi' } : null;
}

async function fetchSegments(input, fetchImpl) {
  // Provider order is intentional: IntroDB is the primary source. SkipDB is
  // queried only when it supplied no usable intro or credits at all.
  // Kino API identifies the exact TMDB title/season/episode. Its markers are
  // therefore preferred; established providers remain the safe fallback.
  const kinoMarkers = await kino(input);
  if (kinoMarkers) return kinoMarkers;
  if (!input.imdbId) return { intro: null, credits: null, source: 'none' };
  return await introdb(input, fetchImpl) || await skipdb(input, fetchImpl) || { intro: null, credits: null, source: 'none' };
}

module.exports = { assessSegment, validSegment, introDbUrl, introdb, skipdb, kino, fetchSegments };
