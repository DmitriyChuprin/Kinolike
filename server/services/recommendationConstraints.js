const { normalizeRecommendationIntent } = require('./recommendationIntent');

const MOVIE_GENRES = new Set([28, 12, 16, 35, 80, 99, 18, 10749, 10751, 14, 36, 27, 10402, 9648, 878, 53, 10752, 37]);
const TV_GENRES = new Set([10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766, 10767, 10768, 37]);

function genresForType(ids, type) {
  return (ids || []).map(String).map((id) => {
    if (type === 'tv' && id === '878') return '10765';
    if (type === 'movie' && id === '10765') return '878';
    return id;
  }).filter((id) => type === 'movie' ? MOVIE_GENRES.has(Number(id)) : TV_GENRES.has(Number(id)));
}

function dateYear(item, type) {
  return Number(String(type === 'movie' ? item.release_date : item.first_air_date || '').slice(0, 4)) || 0;
}

function textMatches(item, terms) {
  if (!terms?.length) return true;
  const text = [item.overview, item.tagline, ...(item.keywords?.keywords || []).map((keyword) => keyword.name)].join(' ').toLowerCase();
  return terms.some((term) => text.includes(String(term).toLowerCase()));
}

// Metadata-dependent constraints intentionally fail closed: an item without
// the required detail/credits cannot be claimed to satisfy an explicit ask.
function matchesHardConstraints(item, type, sourceIntent, directors = [], actors = []) {
  const params = normalizeRecommendationIntent(sourceIntent);
  if (!params || !item || type !== item.media_type) return false;
  if (params.contentType !== 'both' && type !== params.contentType) return false;
  const genres = new Set((item.genres || []).map((genre) => String(genre.id)));
  const rawRequired = [...new Set((params.mustGenres || []).map(String))];
  const required = genresForType(rawRequired, type);
  // A genre without a valid equivalent for this media type must not silently
  // disappear. Movie Romance, for example, cannot become a comedy-only TV
  // requirement merely because TMDB has no TV Romance genre.
  if (required.length !== rawRequired.length) return false;
  const forbidden = genresForType(params.excludeGenres, type);
  if (params.excludeAnimation && !forbidden.includes('16')) forbidden.push('16');
  if (params.excludeHorror && !forbidden.includes('27')) forbidden.push('27');
  if (required.some((id) => !genres.has(id)) || forbidden.some((id) => genres.has(id))) return false;
  const year = dateYear(item, type);
  if (params.yearFrom && (!year || year < params.yearFrom)) return false;
  if (params.yearTo && (!year || year > params.yearTo)) return false;
  const runtime = Number(item.runtime) || (Array.isArray(item.episode_run_time) ? Number(item.episode_run_time.find(Boolean)) : 0);
  if (params.runtimeMin && (!runtime || runtime < params.runtimeMin)) return false;
  if (params.runtimeMax && (!runtime || runtime > params.runtimeMax)) return false;
  // «Русский» в запросе — это и РФ, и СССР: советская классика в TMDB помечена SU.
  if (params.country) {
    const wanted = params.country.toUpperCase() === 'RU' ? ['RU', 'SU'] : [params.country.toUpperCase()];
    const countries = (item.production_countries || item.origin_country || []).map((country) => String(country.iso_3166_1 || country).toUpperCase());
    if (!countries.some((code) => wanted.includes(code))) return false;
  }
  if (params.language && String(item.original_language || '').toLowerCase() !== params.language.toLowerCase()) return false;
  const crew = item.credits?.crew;
  const cast = item.credits?.cast;
  if (directors.length && (!Array.isArray(crew) || directors.some((person) => !crew.some((credit) => Number(credit.id) === person.id && credit.job === 'Director')))) return false;
  if (actors.length && (!Array.isArray(cast) || actors.some((person) => !cast.some((credit) => Number(credit.id) === person.id)))) return false;
  if ((params.excludeKeywords || []).some((term) => textMatches(item, [term]))) return false;
  return true;
}

module.exports = { matchesHardConstraints, genresForType, dateYear, textMatches };
