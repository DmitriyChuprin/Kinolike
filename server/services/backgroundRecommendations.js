const ListItemModel = require('../models/listItem');
const RecommendationModel = require('../models/recommendation');
const tmdb = require('./tmdb');
const kinoapi = require('./kinoapi');
const { build_user_profile, generate_recommendations } = require('./personalRecommendations');
const config = require('./recommendationConfig');
const tasteProfile = require('./tasteProfile');
const recommendationHistory = require('./recommendationHistory');
const db = require('../db/database');
const pendingJobs = new Map();
const runningJobs = new Set();
const retryAfter = new Map();

async function loadPlaybackHistory(userId) {
  const { rows } = await db.query(`
    SELECT DISTINCT ON (history.tmdb_id, history.media_type)
      history.tmdb_id, history.media_type, history.completed, mm.data AS details
    FROM (
      SELECT tmdb_id, media_type, completed_at IS NOT NULL AS completed, updated_at
      FROM phantom_watch_positions
      WHERE user_id=$1 AND (position_seconds > 5 OR completed_at IS NOT NULL)
      UNION ALL
      SELECT tmdb_id, media_type,
        duration_seconds > 0 AND position_seconds >= duration_seconds * .95 AS completed, updated_at
      FROM jellyfin_watch_positions
      WHERE user_id=$1 AND position_seconds > 5
    ) history
    LEFT JOIN media_metadata mm ON mm.tmdb_id=history.tmdb_id AND mm.media_type=history.media_type
    ORDER BY history.tmdb_id, history.media_type, history.completed DESC, history.updated_at DESC`, [userId]);
  return rows;
}

async function mapWithLimit(items, limit, fn) {
  const results = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const result = await fn(items[next++]); if (result) results.push(result); }
  }));
  return results;
}
const MOVIE_GENRES = new Set([28, 12, 16, 35, 80, 99, 18, 10749, 10751, 14, 36, 27, 10402, 9648, 878, 53, 10752, 37]);
const TV_GENRES = new Set([10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766, 10767, 10768, 37]);

async function generate_candidates(profile, excluded) {
  const found = new Map();
  const add = (item, mediaType = 'movie') => {
    const key = `${mediaType}:${Number(item?.id)}`;
    if (item && item.id && !excluded.has(key)) found.set(key, { ...item, media_type: mediaType });
  };
  profile.ratedMovies.filter(movie => movie.rating >= 8).slice(0, 8)
    .forEach(movie => (movie.raw.similar?.results || []).forEach(item => add(item, movie.media_type)));
  // Kino API contributes only mapped TMDB candidates.  They are subsequently
  // fetched from TMDB and pass the same quality/personalisation gates as every
  // other candidate, so it cannot replace or dilute the existing algorithm.
  const kinoSeeds = profile.ratedMovies.filter(movie => movie.rating >= 8 && movie.media_type === 'movie').slice(0, 3);
  const kinoSimilar = await Promise.all(kinoSeeds.map(seed => kinoapi.similar('movie', seed.tmdb_id).catch(() => null)));
  kinoSimilar.forEach(result => (result?.data || []).forEach(item => {
    const tmdbId = Number(item?.id?.tmdb);
    if (Number.isInteger(tmdbId) && tmdbId > 0) add({ id: tmdbId }, 'movie');
  }));
  const genres = [...profile.features.genres.entries()].filter(([, value]) => value > 0).sort((a,b) => b[1] - a[1]).slice(0, 3);
  const discoverByType = (mediaType, params) => {
    const discover = mediaType === 'movie' ? tmdb.discoverMovies : tmdb.discoverTv;
    return discover(params).then(result => ({ result, mediaType })).catch(() => ({ result: { results: [] }, mediaType }));
  };
  const discovered = await Promise.all(['movie', 'tv'].flatMap(mediaType => genres
    .filter(([genre]) => (mediaType === 'movie' ? MOVIE_GENRES : TV_GENRES).has(Number(genre)))
    .map(([genre]) => discoverByType(mediaType, { with_genres: genre, sort_by: 'popularity.desc', page: 1 }))));
  discovered.forEach(({ result, mediaType }) => (result.results || []).forEach(item => add(item, mediaType)));
  // Discover by top keywords from user profile
  const keywords = [...profile.features.keywords.entries()].filter(([, value]) => value > 0).sort((a,b) => b[1] - a[1]).slice(0, 3);
  if (keywords.length) {
    const kwDiscovered = await Promise.all(['movie', 'tv'].flatMap(mediaType => keywords.map(([kwId]) =>
      discoverByType(mediaType, { with_keywords: kwId, sort_by: 'popularity.desc', page: 1 }))));
    kwDiscovered.forEach(({ result, mediaType }) => (result.results || []).forEach(item => add(item, mediaType)));
  }
  if (found.size < 20) {
    const [movies, shows] = await Promise.all([tmdb.getTopRatedMovies().catch(() => ({ results: [] })), tmdb.getTopRatedTv().catch(() => ({ results: [] }))]);
    (movies.results || []).forEach(item => add(item, 'movie'));
    (shows.results || []).forEach(item => add(item, 'tv'));
  }
  return [...found.values()].slice(0, config.CANDIDATE_LIMIT);
}
async function generateForUser(userId) {
  if (runningJobs.has(userId) || Date.now() < (retryAfter.get(userId) || 0)) return [];
  runningJobs.add(userId);
  try {
    const [all, playback] = await Promise.all([ListItemModel.findAllWithMetadata(userId), loadPlaybackHistory(userId)]);
    const watched = all.filter(item => item.status === 'watched' && ['movie', 'tv'].includes(item.media_type));
    const watchedKeys = new Set(watched.map(item => `${item.media_type}:${item.tmdb_id}`));
    for (const item of playback) {
      const key = `${item.media_type}:${item.tmdb_id}`;
      if (item.completed && item.details && !watchedKeys.has(key)) {
        // Completion is a weak positive signal; explicit ratings always win.
        watched.push({ ...item, rating: 6 });
        watchedKeys.add(key);
      }
    }
    const profile = build_user_profile(watched);
    const excluded = new Set([...all, ...playback].map(item => `${item.media_type}:${Number(item.tmdb_id)}`));
    const candidates = await generate_candidates(profile, excluded);
    const details = await mapWithLimit(candidates, 4, item => (item.media_type === 'tv' ? tmdb.getTvDetails : tmdb.getMovieDetails)(item.id)
      .then(details => ({ ...details, media_type: item.media_type })).catch(() => null));
    const [preferences, feedbackSignals] = await Promise.all([tasteProfile.getPreferences(userId), recommendationHistory.getFeedbackSignals(userId)]);
    const { recommendations } = generate_recommendations({ watched, candidates: details, context: { preferences, feedbackSignals } });
    if (!recommendations.length) { retryAfter.set(userId, Date.now() + 5 * 60_000); return []; }
    retryAfter.delete(userId);
    await RecommendationModel.save(userId, recommendations, Number(process.env.RECOMMENDATIONS_CACHE_TTL) || 24);
    return recommendations;
  } finally { runningJobs.delete(userId); }
}
function scheduleGeneration(userId) {
  retryAfter.delete(userId);
  if (pendingJobs.has(userId)) clearTimeout(pendingJobs.get(userId));
  const timer = setTimeout(() => { pendingJobs.delete(userId); generateForUser(userId).catch(err => console.error('[Recommendations]', err.message)); }, Number(process.env.RECOMMENDATIONS_DEBOUNCE_MS) || 1500);
  // The HTTP server keeps production alive; a pending debounce alone should
  // not block CLI commands or isolated tests from exiting.
  timer.unref?.();
  pendingJobs.set(userId, timer);
}
module.exports = { scheduleGeneration, generateForUser, generate_candidates, loadPlaybackHistory, runningJobs, retryAfter };
