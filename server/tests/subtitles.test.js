const assert = require('assert');
const subtitles = require('../services/subtitles');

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
