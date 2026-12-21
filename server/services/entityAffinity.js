// Граф репутаций сущностей (франшиза, студия, режиссёр, актёр, страна, жанр,
// десятилетие) с байесовским сглаживанием:
//   affinity(entity) = Σ(rating − baseline) / (count + C)
// Инерция C не даёт одной случайной оценке утопить режиссёра, но серия промахов
// по студии или эпохе реально опускает её в выдаче.
const config = require('./recommendationConfig');

const TYPE_PREFIX = {
  genres: 'genre',
  collections: 'collection',
  companies: 'company',
  directors: 'director',
  actors: 'actor',
  countries: 'country',
  decades: 'decade',
};

function entityKeysOf(movie) {
  const keys = [];
  if (!movie) return keys;
  for (const [feature, prefix] of Object.entries(TYPE_PREFIX)) {
    for (const value of movie[feature] || []) keys.push(`${prefix}:${value}`);
  }
  return keys;
}

function entityNamesOf(movie) {
  const names = new Map();
  if (!movie) return names;
  const maps = {
    genres: movie.genreNames,
    collections: movie.collectionNames,
    companies: movie.companyNames,
    directors: movie.directorNames,
    actors: movie.actorNames,
  };
  for (const [feature, prefix] of Object.entries(TYPE_PREFIX)) {
    const source = maps[feature];
    if (!source) continue;
    for (const [id, name] of source) names.set(`${prefix}:${id}`, name);
  }
  return names;
}

function buildEntityAffinity(ratedMovies, { baseline = null } = {}) {
  const ratings = ratedMovies.map(movie => Number(movie.rating)).filter(Number.isFinite);
  const mean = baseline ?? (ratings.length ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length : 8);
  const stats = new Map();
  for (const movie of ratedMovies) {
    const rating = Number(movie.rating);
    if (!Number.isFinite(rating)) continue;
    const delta = rating - mean;
    for (const key of entityKeysOf(movie)) {
      const entry = stats.get(key) || { sum: 0, count: 0 };
      entry.sum += delta;
      entry.count += 1;
      stats.set(key, entry);
    }
  }
  const inertia = Number(config.ENTITY_INERTIA_C) || 3;
  return new Map([...stats].map(([key, entry]) => [key, entry.sum / (entry.count + inertia)]));
}

// Средняя репутация сущностей фильма в «баллах оценки»; null — если истории нет.
function affinityScore(candidate, affinity, { prefixes = null } = {}) {
  if (!affinity) return null;
  const keys = entityKeysOf(candidate).filter(key => !prefixes || prefixes.some(prefix => key.startsWith(`${prefix}:`)));
  const values = keys.map(key => affinity.get(key)).filter(value => value != null);
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function affinityExplain(candidate, affinity) {
  if (!affinity) return [];
  const names = entityNamesOf(candidate);
  return entityKeysOf(candidate)
    .map(key => ({ key, value: affinity.get(key) }))
    .filter(item => item.value != null && names.get(item.key))
    .map(({ key, value }) => ({
      type: key.split(':')[0],
      name: names.get(key),
      affinity: Math.round(value * 100) / 100,
    }))
    .sort((a, b) => Math.abs(b.affinity) - Math.abs(a.affinity))
    .slice(0, 6);
}

module.exports = { entityKeysOf, entityNamesOf, buildEntityAffinity, affinityScore, affinityExplain, TYPE_PREFIX };
