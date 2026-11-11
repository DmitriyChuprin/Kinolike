const assert = require('assert');
const { parseRelease, formatResults } = require('../services/jackett');

const premium = parseRelease('Film.2024.2160p.WEB-DL.Dolby.Vision.HEVC.DDP.5.1.LostFilm.Rus.Eng.Subs.mkv');
assert.strictEqual(premium.resolution, '2160p');
assert.strictEqual(premium.source, 'WEB-DL');
assert.strictEqual(premium.videoCodec, 'HEVC');
assert.strictEqual(premium.hdr, 'Dolby Vision');
assert.deepStrictEqual(premium.audio.studios, ['LostFilm']);
assert.strictEqual(premium.audio.codec, 'DD+');
assert.strictEqual(premium.audio.channels, '5.1');
assert.deepStrictEqual(premium.subtitles.languages, ['ru', 'en']);
assert.strictEqual(premium.subtitles.present, true);

const dub = parseRelease('Film.2024.1080p.BluRay.x264.DUB.Rus.mkv');
assert.strictEqual(dub.audio.type, 'Дубляж');
assert.strictEqual(dub.subtitles.present, false, 'audio DUB must not become subtitles');

const results = formatResults({ Results: [
  { Title: 'Film.2024.720p.WEBRip.mkv', Seeders: 100 },
  { Title: 'Film.2024.1080p.WEB-DL.HDR.Rus.Subs.mkv', Seeders: 10 },
] }, { filters: { subtitles: true, russianAudio: true }, sort: 'quality' });
assert.strictEqual(results.length, 1);
assert.strictEqual(results[0].release.resolution, '1080p');
console.log('✓ Jackett release parser, filters and quality ranking');
