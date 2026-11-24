const kinoapi = require('./kinoapi');
const tmdb = require('./tmdb');
const { tmdbImagePath } = require('./kinoapiEnrichment');
const db = require('../db/database');

const CACHE_ENDPOINT = '/home/dynamic-hero';
const CACHE_PARAMS = { version: 1 };
const HERO_SIZE = 40; // Shared pool; the route serves seven after watched filtering.
const MIN_SIZE = 5;
const ENRICH_LIMIT = 12;

function imagePath(value) {
  if (typeof value !== 'string') return null;
  if (/^\/[\w.-]+\.(?:jpg|jpeg|png|webp)$/i.test(value)) return value;
  return tmdbImagePath(value);
}

function fromKino(item) {
  const type = item?.type;
  const id = Number(item?.id?.tmdb);
  if (!['movie', 'tv'].includes(type) || !Number.isSafeInteger(id) || id <= 0) return null;
  const title = String(item?.title?.ru || item?.title?.en || item?.title?.original || '').trim();
  const date = String(item?.release?.date || '');
  const countries = Array.isArray(item?.countries) ? item.countries.map(String) : [];
  const backdrop = imagePath(item?.images?.backdrop) || (Array.isArray(item?.images?.backdrops) ? item.images.backdrops.map(imagePath).find(Boolean) : null);
  return {
    id, media_type: type,
    [type === 'movie' ? 'title' : 'name']: title,
    [type === 'movie' ? 'original_title' : 'original_name']: item?.title?.original || '',
    [type === 'movie' ? 'release_date' : 'first_air_date']: date,
    backdrop_path: backdrop, poster_path: imagePath(item?.images?.poster),
    overview: item?.description?.ru || item?.description?.short || '',
    genres: Array.isArray(item?.genres) ? item.genres.filter(Boolean).map(name => ({ name: String(name) })) : [],
    vote_average: Number(item?.ratings?.tmdb?.value) || 0,
    vote_count: Number(item?.ratings?.tmdb?.votes) || 0,
    popularity: Number(item?.popularity) || 0,
    _hero_country: !countries.length ? 'unknown' : countries.some(country => /^(россия|рф|russia|russian federation)$/i.test(country.trim())) ? 'ru' : 'other',
    _hero_source: 'kino',
  };
}

function releaseDate(item) { return String(item?.release_date || item?.first_air_date || ''); }
function isRussian(item) {
  return item._hero_country === 'ru' || item.original_language === 'ru'
    || item.origin_country?.includes('RU') || item.production_countries?.some(country => country.iso_3166_1 === 'RU');
}
function isForeign(item) {
  return item._hero_country === 'other' || (item._hero_country !== 'ru' && item.original_language && item.original_language !== 'ru');
}

function validRelease(item, today) {
  const date = releaseDate(item);
  const start = new Date(today); start.setUTCMonth(start.getUTCMonth() - 24);
  const released = new Date(`${date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(released.getTime())
    && released.toISOString().slice(0, 10) === date && released >= start && released <= today;
}

function valid(item, today) {
  return ['movie', 'tv'].includes(item?.media_type) && Number.isSafeInteger(Number(item?.id)) && Number(item.id) > 0
    && Boolean(String(item.title || item.name || '').trim()) && Boolean(imagePath(item.backdrop_path))
    && validRelease(item, today);
}

function score(item, today) {
  const age = Math.max(0, (today - new Date(`${releaseDate(item)}T00:00:00Z`)) / 86400000);
  const votes = Math.max(0, Number(item.vote_count) || 0);
  const rating = Math.max(0, Math.min(10, Number(item.vote_average) || 0));
  const popularity = Math.max(0, Number(item.popularity) || 0);
  return (item._hero_source === 'kino' ? 2 : 0) + 0.5 * Math.max(0, 1 - age / 730)
    + 0.2 * popularity / (popularity + 20) + 0.2 * rating / 10 * (1 - Math.exp(-votes / 30));
}

function selectDynamicHero(items, { today = new Date(), limit = HERO_SIZE } = {}) {
  const unique = new Map();
  for (const item of items || []) {
    const key = `${item?.media_type}:${item?.id}`;
    if (!unique.has(key) && valid(item, today)) unique.set(key, item);
  }
  const ranked = [...unique.values()].sort((a, b) => score(b, today) - score(a, today));
  const selected = [];
  const choose = predicate => {
    const found = ranked.find(item => predicate(item) && !selected.includes(item));
    if (found && selected.length < limit) selected.push(found);
  };
  choose(item => item.media_type === 'movie');
  choose(item => item.media_type === 'tv');
  choose(isRussian);
  choose(isForeign);
  for (const item of ranked) {
    if (selected.length >= limit) break;
    if (!selected.includes(item)) selected.push(item);
  }
  return selected.sort((a, b) => score(b, today) - score(a, today));
}

function visibleForUser(items, watchedRows, today = new Date()) {
  const watched = new Set(watchedRows.map(row => `${row.media_type}:${row.tmdb_id}`));
  return selectDynamicHero(items.filter(item => !watched.has(`${item.media_type}:${item.id}`)), { today, limit: 7 });
}

async function watchedForUser(userId) {
  const { rows } = await db.query(`SELECT tmdb_id, media_type FROM user_lists WHERE user_id = $1 AND status = 'watched'
    UNION ALL SELECT tmdb_id, media_type FROM phantom_watch_positions
    WHERE user_id = $1 AND media_type = 'movie' AND completed_at IS NOT NULL`, [userId]);
  return rows;
}

async function enrichKino(items, request) {
  const prepared = [];
  const unique = [...new Map(items.filter(Boolean).map(item => [`${item.media_type}:${item.id}`, item])).values()];
  const enrichment = unique.slice(0, ENRICH_LIMIT);
  for (let offset = 0; offset < enrichment.length; offset += 4) {
    const batch = await Promise.all(enrichment.slice(offset, offset + 4).map(async item => {
      if (item.backdrop_path && item.overview && item.genres.length && item.vote_average) return item;
      try {
        const details = await request(`/${item.media_type}/${item.id}`, {}, { ttlHours: 24, timeoutMs: 3500, maxRetries: 0 });
        return {
          ...item,
          backdrop_path: item.backdrop_path || imagePath(details.backdrop_path),
          poster_path: item.poster_path || imagePath(details.poster_path),
          overview: item.overview || details.overview || '',
          genres: item.genres.length ? item.genres : details.genres || [],
          vote_average: item.vote_average || details.vote_average || 0,
          vote_count: item.vote_count || details.vote_count || 0,
          popularity: item.popularity || details.popularity || 0,
          original_language: details.original_language,
        };
      } catch { return item; }
    }));
    prepared.push(...batch);
  }
  return [...prepared, ...unique.slice(ENRICH_LIMIT)];
}

async function tmdbFallback({ getFeatured, request, today }) {
  const start = new Date(today); start.setUTCMonth(start.getUTCMonth() - 24);
  const [movies, tv] = await Promise.allSettled([
    getFeatured(),
    request('/discover/tv', { 'first_air_date.gte': start.toISOString().slice(0, 10),
      'first_air_date.lte': today.toISOString().slice(0, 10), sort_by: 'popularity.desc', include_adult: false, page: 1 }, { ttlHours: 24 }),
  ]);
  const movieItems = movies.status === 'fulfilled' ? movies.value?.results || [] : [];
  const tvItems = tv.status === 'fulfilled' ? tv.value?.results || [] : [];
  return [
    ...movieItems.map(item => ({ ...item, media_type: 'movie', _hero_source: 'tmdb' })),
    ...tvItems.map(item => ({ ...item, media_type: 'tv', _hero_source: 'tmdb' })),
  ];
}

function usableCache(collection, today) {
  if (!Array.isArray(collection?.results)) return null;
  const results = selectDynamicHero(collection.results, { today });
  return results.length >= MIN_SIZE ? { ...collection, results } : null;
}

async function buildDynamicHero({ catalog = kinoapi.catalog, getCache = tmdb.getFromCache, saveCache = tmdb.saveToCache,
  request = tmdb.tmdbRequest, getFeatured = tmdb.getFeaturedMovies, now = () => new Date() } = {}) {
  const today = now(); today.setUTCHours(23, 59, 59, 999);
  const cached = usableCache(await getCache(CACHE_ENDPOINT, CACHE_PARAMS), today);
  if (cached) return cached;
  let kinoItems = [];
  try {
    const year = today.getUTCFullYear();
    // /titles/latest currently includes future years. These three documented
    // catalog queries are cached daily; exact release dates are checked below.
    const feeds = await Promise.allSettled([
      catalog({ type: 'movie', yearFrom: year - 1, yearTo: year, limit: 100 }),
      catalog({ type: 'tv', yearFrom: year - 1, yearTo: year, limit: 100 }),
      catalog({ type: 'movie', yearFrom: year - 1, yearTo: year, country: 'Россия', limit: 40 }),
    ]);
    const titles = feeds.flatMap(feed => feed.status === 'fulfilled' && Array.isArray(feed.value?.data) ? feed.value.data : [])
      .map(fromKino).filter(item => item && validRelease(item, today));
    const diverse = [titles.find(item => item.media_type === 'tv'), titles.find(item => item.media_type === 'movie'),
      titles.find(item => item._hero_country === 'ru'), titles.find(item => item._hero_country === 'other'), ...titles];
    kinoItems = await enrichKino(diverse, request);
  } catch (error) { console.warn('[Home] Kino catalog unavailable:', error.message); }
  let results = selectDynamicHero(kinoItems, { today });
  if (results.length < MIN_SIZE) {
    const fallback = await tmdbFallback({ getFeatured, request, today });
    results = selectDynamicHero([...kinoItems, ...fallback], { today });
  }
  if (results.length < MIN_SIZE) {
    const stale = usableCache(await getCache(CACHE_ENDPOINT, CACHE_PARAMS, { allowExpired: true }), today);
    if (stale) return stale;
    throw new Error('No complete featured collection available');
  }
  const response = { results, generatedAt: now().toISOString() };
  if (results.length >= MIN_SIZE) await saveCache(CACHE_ENDPOINT, CACHE_PARAMS, response, 24);
  return response;
}

let pending = null;
function getDynamicHero(options) {
  if (options) return buildDynamicHero(options);
  if (!pending) pending = buildDynamicHero({}).finally(() => { pending = null; });
  return pending;
}

module.exports = { getDynamicHero, selectDynamicHero, visibleForUser, watchedForUser, fromKino, imagePath, CACHE_ENDPOINT, CACHE_PARAMS };
