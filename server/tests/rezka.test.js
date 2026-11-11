const assert = require('node:assert');
const { parse720 } = require('../services/rezka');

const links = '[480p]https://cdn.example/480.mp4,[720p]https://cdn.example/720.mp4,[1080p]https://cdn.example/1080.mp4';
assert.deepStrictEqual(parse720(links), { label: '720p', url: 'https://cdn.example/720.mp4:hls:manifest.m3u8' });
assert.strictEqual(parse720('[1080p]https://cdn.example/1080.mp4'), null, 'Rezka must not substitute another resolution');
assert.strictEqual(parse720('[720p]no-url-here'), null, 'a malformed 720 label must not create a stream');
assert.deepStrictEqual(parse720('[720p]https://cdn.example/master.m3u8?token=1'), { label: '720p', url: 'https://cdn.example/master.m3u8?token=1' });

console.log('✓ Rezka strictly selects 720p streams');
