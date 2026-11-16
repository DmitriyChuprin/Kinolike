const db = require('../db/database');

function nonempty(value) { return typeof value === 'string' && value.trim() ? value.trim() : null; }
function positive(value) { const number = Number(value); return Number.isFinite(number) && number > 0 ? number : null; }
function personId(value) { const number = Number(value); return Number.isSafeInteger(number) && number > 0 ? number : null; }
function tmdbImagePath(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.hostname !== 'image.tmdb.org') return null;
    const match = url.pathname.match(/^\/t\/p\/[^/]+\/(\w[\w.-]+\.(?:jpg|jpeg|png|webp))$/i);
    return match ? `/${match[1]}` : null;
  } catch { return null; }
}
function strings(values) { return Array.isArray(values) ? [...new Set(values.map(nonempty).filter(Boolean))] : []; }

function extractTitle(payload, mediaType, tmdbId) {
  const data = payload?.data;
  if (!data || data.type !== mediaType || Number(data.id?.tmdb) !== Number(tmdbId)) return null;
  return {
    tmdbId: Number(tmdbId), type: mediaType,
    titleRu: nonempty(data.title?.ru), originalTitle: nonempty(data.title?.original),
    descriptionRu: nonempty(data.description?.ru), taglineRu: nonempty(data.tagline?.ru),
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(data.release?.date || '') ? data.release.date : null,
    runtimeMinutes: positive(data.release?.runtimeMinutes),
    genres: strings(data.genres), countries: strings(data.countries),
    posterPath: tmdbImagePath(data.images?.poster), backdropPath: tmdbImagePath(data.images?.backdrop),
    kinopoiskRating: positive(data.ratings?.kinopoisk?.value), kinopoiskVotes: positive(data.ratings?.kinopoisk?.votes),
    imdbRating: positive(data.ratings?.imdb?.value), imdbVotes: positive(data.ratings?.imdb?.votes),
  };
}

// The live /credits contract has numeric TMDB person IDs. The /people/{id}
// resolver was checked against a credit ID; names are never an identity key.
function extractCredits(payload) {
  if (!Array.isArray(payload?.data)) return null;
  const parseRole = profession => {
    const seen = new Set();
    return payload.data.filter(item => item?.profession === profession).map(item => ({
      id: personId(item.id), name: nonempty(item.name_ru) || nonempty(item.name_en),
      character: profession === 'actor' ? nonempty(item.character_ru) || nonempty(item.character_en) : null,
      order: Number.isInteger(item.order_index) && item.order_index >= 0 ? item.order_index : Number.MAX_SAFE_INTEGER,
    })).filter(item => {
      if (!item.id || !item.name || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).sort((a, b) => a.order - b.order);
  };
  return { actors: parseRole('actor'), directors: parseRole('director') };
}

function mergeCast(existing, kinoActors) {
  const cast = Array.isArray(existing) ? [...existing] : [];
  if (!Array.isArray(kinoActors) || !kinoActors.length) return cast;
  const seen = new Set(cast.map(person => personId(person?.id)).filter(Boolean));
  const maxOrder = Math.max(-1, ...cast.map(person => Number.isInteger(person?.order) ? person.order : -1));
  let nextOrder = Math.max(maxOrder, cast.length - 1) + 1;
  for (const actor of kinoActors) {
    const id = personId(actor?.id);
    if (!id || !nonempty(actor.name) || seen.has(id)) continue;
    cast.push({ id, name: actor.name, character: actor.character || '', order: nextOrder++ });
    seen.add(id);
  }
  return cast;
}

function mergeCrew(existing, kinoDirectors) {
  const crew = Array.isArray(existing) ? [...existing] : [];
  if (!Array.isArray(kinoDirectors) || !kinoDirectors.length) return crew;
  const seen = new Set(crew.filter(person => person?.job === 'Director').map(person => personId(person?.id)).filter(Boolean));
  for (const director of kinoDirectors) {
    const id = personId(director?.id);
    if (!id || !nonempty(director.name) || seen.has(id)) continue;
    crew.push({ id, name: director.name, job: 'Director' });
    seen.add(id);
  }
  return crew;
}

function mergeTitle(details, snapshot, mediaType, tmdbId) {
  if (!snapshot || snapshot.type !== mediaType || snapshot.tmdbId !== Number(tmdbId)) return details;
  const titleKey = mediaType === 'tv' ? 'name' : 'title';
  const originalKey = mediaType === 'tv' ? 'original_name' : 'original_title';
  const dateKey = mediaType === 'tv' ? 'first_air_date' : 'release_date';
  const result = { ...details };
  if (!nonempty(result[titleKey]) && snapshot.titleRu) result[titleKey] = snapshot.titleRu;
  if (!nonempty(result[originalKey]) && snapshot.originalTitle) result[originalKey] = snapshot.originalTitle;
  if (!nonempty(result.overview) && snapshot.descriptionRu) result.overview = snapshot.descriptionRu;
  if (!nonempty(result.tagline) && snapshot.taglineRu) result.tagline = snapshot.taglineRu;
  if (!nonempty(result[dateKey]) && snapshot.releaseDate) result[dateKey] = snapshot.releaseDate;
  if (mediaType === 'movie' && !positive(result.runtime) && snapshot.runtimeMinutes) result.runtime = snapshot.runtimeMinutes;
  if (!Array.isArray(result.genres) || !result.genres.length) result.genres = snapshot.genres.map(name => ({ name }));
  if (!nonempty(result.poster_path) && snapshot.posterPath) result.poster_path = snapshot.posterPath;
  if (!nonempty(result.backdrop_path) && snapshot.backdropPath) result.backdrop_path = snapshot.backdropPath;
  result.kinoapi_countries = snapshot.countries;
  result.kinopoisk_rating = result.kinopoisk_rating ?? snapshot.kinopoiskRating;
  result.kinopoisk_votes = result.kinopoisk_votes ?? snapshot.kinopoiskVotes;
  result.imdb_rating = result.imdb_rating ?? snapshot.imdbRating;
  result.imdb_votes = result.imdb_votes ?? snapshot.imdbVotes;
  if ((Array.isArray(snapshot.actors) && snapshot.actors.length) || (Array.isArray(snapshot.directors) && snapshot.directors.length)) {
    result.credits = { ...result.credits,
      cast: mergeCast(result.credits?.cast, snapshot.actors),
      crew: mergeCrew(result.credits?.crew, snapshot.directors) };
  }
  return result;
}

async function persistSnapshot(snapshot) {
  if (!snapshot) return false;
  const { rowCount } = await db.query(`
    UPDATE media_metadata SET data = jsonb_set(data, '{_kinoapi}', $3::jsonb, true)
    WHERE tmdb_id = $1 AND media_type = $2
      AND data->'_kinoapi' IS DISTINCT FROM $3::jsonb
  `, [snapshot.tmdbId, snapshot.type, JSON.stringify(snapshot)]);
  return rowCount > 0;
}

module.exports = { extractTitle, extractCredits, mergeCast, mergeCrew, mergeTitle, persistSnapshot, tmdbImagePath };

