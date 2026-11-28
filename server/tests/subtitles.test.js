const assert = require('assert');
process.env.OPENSUBTITLES_API_KEY = 'isolated-test-key';
const subtitles = require('../services/subtitles');
const db = require('../db/database');

assert.ok(subtitles.toVtt('1\n00:00:01,000 --> 00:00:02,250\nHello\n').startsWith('WEBVTT\n\n00:00:01.000 --> 00:00:02.250'));
assert.strictEqual(subtitles.toVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello').startsWith('WEBVTT'), true);
assert.throws(() => subtitles.toVtt('not a subtitle'), /unsupported/);
assert.doesNotThrow(() => subtitles.validInput({ tmdbId: 1, mediaType: 'movie', title: 'Film' }));
assert.throws(() => subtitles.validInput({ tmdbId: 1, mediaType: 'tv', title: 'Show' }), /сезон/);

const input = { tmdbId: 10, imdbId: 'tt123', mediaType: 'tv', season: 2, episode: 3, year: 2020, duration: 3600 };
const exact = { attributes: { imdb_id: '123', tmdb_id: 10, season_number: 2, episode_number: 3, year: 2020, duration: 3600 } };
const titleOnly = { attributes: { year: 2020 } };
assert.ok(subtitles.score(exact, input) > subtitles.score(titleOnly, input), 'episode/identifier match must outrank a title-only result');
console.log('✓ Subtitle VTT conversion, validation and ranking');

(async () => {
  const originalFetch = global.fetch; const originalQuery = db.query;
  const requested = []; let cachedContent = '';
  try {
    db.query = async (sql, params) => {
      if (sql.includes('SELECT c.content')) return { rows: [] };
      if (sql.includes('INSERT INTO subtitle_content_cache')) cachedContent = params[1];
      if (sql.includes('SELECT content FROM subtitle_content_cache')) return { rows: [{ content: cachedContent }] };
      return { rows: [] };
    };
    global.fetch = async (url) => {
      requested.push(String(url));
      let response;
      if (String(url).includes('/subtitles?')) response = new Response(JSON.stringify({ data: [{ attributes: { language: 'en', imdb_id: '123', files: [{ file_id: 42 }] } }] }), { status: 200 });
      else if (String(url).endsWith('/download')) response = new Response(JSON.stringify({ link: 'https://www.opensubtitles.com/test.srt' }), { status: 200 });
      else if (String(url) === 'https://www.opensubtitles.com/test.srt') response = new Response('1\n00:00:01,000 --> 00:00:02,000\nEnglish test cue\n', { status: 200 });
      else throw new Error('Unexpected external request');
      Object.defineProperty(response, 'url', { value: String(url) });
      return response;
    };
    const resolved = await subtitles.resolve({ userId: 7, input: { tmdbId: 10, imdbId: 'tt123', mediaType: 'movie', title: 'Test', source: 'rezka' }, sourceData: {}, stream: 'https://invalid.example/stream', adapter: null });
    assert.strictEqual(resolved.available, true, 'Rezka must use OpenSubtitles when it has no Lampac adapter');
    assert.strictEqual(resolved.source, 'opensubtitles');
    assert.deepStrictEqual(requested.map(url => new URL(url).hostname), ['api.opensubtitles.com', 'api.opensubtitles.com', 'www.opensubtitles.com']);
    assert.ok((await subtitles.contentFor(7, resolved.url.split('/').at(-1))).includes('English test cue'));
    assert.strictEqual(await subtitles.contentFor(8, resolved.url.split('/').at(-1)), null, 'subtitle reference must stay bound to its owner');
  } finally { global.fetch = originalFetch; db.query = originalQuery; }
  console.log('✓ Rezka OpenSubtitles fallback and user-bound reference');
})().catch(error => { console.error(error); process.exitCode = 1; });
