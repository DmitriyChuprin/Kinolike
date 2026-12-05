const TMDB_HOSTS = new Set(['www.themoviedb.org', 'themoviedb.org']);

function limitedText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function originalUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !TMDB_HOSTS.has(url.hostname) || url.username || url.password || url.port || !/^\/review\/[^/]+\/?$/.test(url.pathname)) return null;
    return url.toString();
  } catch { return null; }
}

function normalizeReview(item) {
  const author = limitedText(item.author, 160) || limitedText(item.author_details?.username, 160) || 'Анонимный пользователь';
  const rating = item.author_details?.rating;
  const date = typeof item.created_at === 'string' && !Number.isNaN(Date.parse(item.created_at))
    ? new Date(item.created_at).toISOString() : null;
  return {
    sourceId: limitedText(item.id, 128),
    author,
    createdAt: date,
    rating: typeof rating === 'number' && Number.isFinite(rating) && rating >= 0 && rating <= 10 ? rating : null,
    content: limitedText(item.content, 20_000),
    originalUrl: originalUrl(item.url),
    spoiler: typeof item.spoiler === 'boolean' ? item.spoiler : null,
  };
}

function normalizeReviewPage(data) {
  return {
    source: 'tmdb',
    language: data.language,
    page: data.page,
    totalPages: data.total_pages,
    totalResults: data.total_results,
    reviews: data.results.map(normalizeReview),
  };
}

module.exports = { normalizeReviewPage, originalUrl };
