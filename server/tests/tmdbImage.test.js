const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { normalizeTmdbImageRequest, cacheFilePath } = require('../utils/tmdbImage');

test('TMDB image request accepts a valid image filename and approved size', () => {
  const image = normalizeTmdbImageRequest('w342', '/aBc_123.jpg');
  assert.deepEqual(image, { size: 'w342', tmdbPath: '/aBc_123.jpg', filename: 'aBc_123.jpg' });
  assert.equal(cacheFilePath('/srv/cache/images', image), path.resolve('/srv/cache/images/w342_aBc_123.jpg'));
});

test('TMDB image request rejects traversal, directories and unexpected sizes', () => {
  for (const input of [
    ['w342', '/x/../../package.json'],
    ['w342', '/nested/image.jpg'],
    ['w342', '/.env'],
    ['../../w342', '/poster.jpg'],
    ['w342', '/poster.svg'],
  ]) assert.equal(normalizeTmdbImageRequest(...input), null);
});
