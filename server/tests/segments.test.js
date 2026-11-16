const assert = require('assert');
const segments = require('../services/segments');
const kinoapi = require('../services/kinoapi');
const segmentCachePolicy = require('../services/segmentCachePolicy');
const fs = require('node:fs');
const path = require('node:path');
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kinoapi-live', `${name}.json`))).body;

const input = { imdbId: 'tt0903747', mediaType: 'tv', season: 1, episode: 1, duration: 3500 };
assert.match(segments.introDbUrl(input), /imdb_id=tt0903747/);
assert.match(segments.introDbUrl(input), /season=1/);
assert.deepStrictEqual(segments.validSegment({ start_ms: 61000, end_ms: 91000 }, 100), { start: 61, end: 91 });
assert.strictEqual(segments.validSegment({ start_ms: 1000, end_ms: 1000 }, 100), null);
assert.strictEqual(segments.validSegment({ start_ms: 120000, end_ms: 130000 }, 100), null);
assert.strictEqual(segments.validSegment({ start: null, end: 90 }, 100), null);
assert.equal(segments.assessSegment({ start: 120, end: 140 }, 100).reason, 'beyond_video_duration');

async function run() {
  const introResponse = { intro: null, outro: { start_sec: 3431, end_sec: 3500 } };
  const result = await segments.fetchSegments(input, async () => ({ ok: true, json: async () => introResponse }));
  assert.deepStrictEqual(result, { intro: null, credits: { start: 3431, end: 3500 }, source: 'introdb' });

  let calls = 0;
  const fallback = await segments.fetchSegments(input, async () => {
    calls += 1;
    return { ok: true, json: async () => calls === 1 ? { intro: null, outro: null } : { segments: { intro: { start_ms: 61000, end_ms: 91000 }, outro: null } } };
  });
  assert.deepStrictEqual(fallback, { intro: { start: 61, end: 91 }, credits: null, source: 'skipdb' });
  assert.strictEqual(calls, 2, 'SkipDB is only called after IntroDB has no usable segments');

  const oldSkipMarkers = kinoapi.skipMarkers;
  try {
    kinoapi.skipMarkers = async () => ({ data: { introStart: 61, introEnd: 91, creditsStart: 3431, creditsEnd: 3500 } });
    const kinoMarkers = await segments.fetchSegments({ ...input, tmdbId: 1399 }, async () => { throw new Error('fallback should not run'); });
    assert.deepStrictEqual(kinoMarkers, { intro: { start: 61, end: 91 }, credits: { start: 3431, end: 3500 }, source: 'kinoapi' });
    kinoapi.skipMarkers = async () => null;
    const fallbackAfterKino = await segments.fetchSegments({ ...input, tmdbId: 1399 }, async () => ({ ok: true, json: async () => introResponse }));
    assert.equal(fallbackAfterKino.source, 'introdb');
    kinoapi.skipMarkers = async () => ({ data: { introStart: 10, introEnd: 25, creditsStart: null, creditsEnd: null } });
    const movieMarkers = await segments.fetchSegments({ tmdbId: 550, imdbId: null, mediaType: 'movie', duration: 100 });
    assert.deepStrictEqual(movieMarkers, { intro: { start: 10, end: 25 }, credits: null, source: 'kinoapi' });
    kinoapi.skipMarkers = async () => ({ data: { introStart: 120, introEnd: 140, creditsStart: null, creditsEnd: null } });
    const mismatched = await segments.fetchSegments({ tmdbId: 550, imdbId: null, mediaType: 'movie', duration: 100 });
    assert.equal(mismatched.source, 'none');
    kinoapi.skipMarkers = async () => fixture('movie-markers');
    const actualMovie = await segments.fetchSegments({ tmdbId: 550, imdbId: null, mediaType: 'movie', duration: 8340 });
    assert.deepStrictEqual(actualMovie, { intro: { start: 0, end: 119 }, credits: { start: 8144.5, end: 8340 }, source: 'kinoapi' });
    kinoapi.skipMarkers = async () => fixture('tv-markers');
    const actualEpisode = await segments.fetchSegments({ tmdbId: 1399, imdbId: null, mediaType: 'tv', season: 1, episode: 1, duration: 3720 });
    assert.deepStrictEqual(actualEpisode, { intro: { start: 473.681, end: 571.154 }, credits: null, source: 'kinoapi' });
    const wrongDuration = await segments.fetchSegments({ tmdbId: 1399, imdbId: null, mediaType: 'tv', season: 1, episode: 1, duration: 500 });
    assert.equal(wrongDuration.source, 'none');
    const oldInfo = console.info;
    const diagnostics = [];
    console.info = message => diagnostics.push(message);
    try {
      kinoapi.skipMarkers = async () => ({ data: { segments: [{ start: 10, end: 20 }] } });
      const unknownShape = await segments.fetchSegments({ tmdbId: 550, imdbId: null, mediaType: 'movie', duration: 100 });
      assert.equal(unknownShape.source, 'none');
      assert.match(diagnostics.join(' '), /unsupported_payload_shape/);
    } finally { console.info = oldInfo; }
  } finally { kinoapi.skipMarkers = oldSkipMarkers; }

  const now = Date.now();
  const fresh = { source: 'kinoapi', updated_at: new Date(now - segmentCachePolicy.POSITIVE_TTL_MS + 1000) };
  const stale = { source: 'kinoapi', updated_at: new Date(now - segmentCachePolicy.POSITIVE_TTL_MS - 1000) };
  assert.equal(segmentCachePolicy.shouldRefresh(fresh, now), false);
  assert.equal(segmentCachePolicy.shouldRefresh(stale, now), true);
  assert.equal(segmentCachePolicy.shouldRefresh({ source: 'none', updated_at: new Date(now) }, now), true);
  assert.equal(segmentCachePolicy.keepStalePositive(stale, { intro: null, credits: null, source: 'none' }), true);
  assert.equal(segmentCachePolicy.keepStalePositive(stale, { intro: { start: 10, end: 20 }, credits: null, source: 'kinoapi' }), false);
  const tooOld = { source: 'kinoapi', updated_at: new Date(now - segmentCachePolicy.MAX_STALE_MS - 1000) };
  assert.equal(segmentCachePolicy.keepStalePositive(tooOld, { intro: null, credits: null, source: 'none' }, now), false);
  console.log('✓ Streaming segment providers normalize IntroDB/SkipDB and fall back safely');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
