const path = require('path');

const IMAGE_SIZES = new Set([
  'w45', 'w92', 'w154', 'w185', 'w300', 'w342', 'w500', 'w780', 'w1280', 'original',
]);

function normalizeTmdbImageRequest(size, tmdbPath) {
  if (typeof size !== 'string' || !IMAGE_SIZES.has(size)) return null;
  if (typeof tmdbPath !== 'string' || !/^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(tmdbPath)) return null;
  return { size, tmdbPath, filename: tmdbPath.slice(1) };
}

function cacheFilePath(cacheDirectory, image) {
  const root = path.resolve(cacheDirectory);
  const file = path.resolve(root, `${image.size}_${image.filename}`);
  return file.startsWith(`${root}${path.sep}`) ? file : null;
}

module.exports = { IMAGE_SIZES, normalizeTmdbImageRequest, cacheFilePath };
