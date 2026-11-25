const kinoapi = require('./kinoapi');
const tmdb = require('./tmdb');
const { fromKino } = require('./dynamicHero');

const SECTIONS = new Set(['movies', 'series', 'russian', 'upcoming']);
const CACHE_VERSION = 1;
const MIN_RESULTS_BEFORE_FALLBACK = 8;
const SECTION_LIMIT = 80; // Shared pool leaves room after per-user watched filtering.
const RESPONSE_LIMIT = 24;
const RUSSIAN_DETAIL_LIMIT = 16;
// Kino API rejects calendar ranges longer than 93 days.
const UPCOMING_MONTHS = 3;
const pending = new Map();

function day(date) { return date.toISOString().slice(0, 10); }
function shiftMonths(date, months) {
  const shifted = new Date(date);
  const originalDay = shifted.getUTCDate();
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)).getUTCDate();
  shifted.setUTCDate(Math.min(originalDay, lastDay));
  return shifted;
}
function releaseDate(item) { return String(item?.release_date || item?.first_air_date || ''); }
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && day(parsed) === value;
}
function country(item) {
  if (item?._hero_country === 'ru' || item?.original_language === 'ru' || item?.origin_country?.includes('RU')
    || item?.production_countries?.some(entry => entry.iso_3166_1 === 'RU')) return 'ru';
  return item?._hero_country === 'other' || item?.original_language ? 'foreign' : 'unknown';
}
function fromKinoPremiere(raw) {
  const item = fromKino(raw);
  return item && { ...item, _premiere_source: 'kino', _premiere_country: country(item) };
}
function fromTmdbPremiere(raw, type, russian = false) {
  return { ...raw, media_type: type, _premiere_source: 'tmdb',
    _premiere_country: russian ? 'ru' : country(raw) };
}
function qualifies(item, section, today) {
  if (!item || !['movie', 'tv'].includes(item.media_type) || !Number.isSafeInteger(Number(item.id)) || Number(item.id) <= 0) return false;
  if (!String(item.title || item.name || '').trim() || !String(item.poster_path || '').trim()) return false;
  const date = releaseDate(item);
  if (!validDate(date)) return false;
  const earliest = day(shiftMonths(today, -24));
  const latest = day(shiftMonths(today, UPCOMING_MONTHS));
  if (section === 'upcoming') return date > day(today) && date <= latest;
  if (date < earliest || date > day(today)) return false;
  if (section === 'movies' && item.media_type !== 'movie') return false;
  if (section === 'series' && item.media_type !== 'tv') return false;
  if (section === 'russian' && item._premiere_country !== 'ru') return false;
  return true;
}
function select(items, section, today) {
  const unique = new Map();
  for (const item of items) {
    if (!qualifies(item, section, today)) continue;
    const key = `${item.media_type}:${item.id}`;
    if (!unique.has(key)) unique.set(key, item);
  }
  const ranked = [...unique.values()].sort((a, b) => {
    const dateOrder = section === 'upcoming'
      ? releaseDate(a).localeCompare(releaseDate(b))
      : releaseDate(b).localeCompare(releaseDate(a));
    return dateOrder || (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
  });
  if (section !== 'upcoming') return ranked.slice(0, SECTION_LIMIT);
  // Sampling across release dates keeps the calendar useful when one day has
  // more than a page of titles. Preserve both media types when available.
  const dates = new Map();
  for (const item of ranked) {
    const date = releaseDate(item);
    if (!dates.has(date)) dates.set(date, []);
    dates.get(date).push(item);
  }
  const chosen = [];
  const firstTv = ranked.find(item => item.media_type === 'tv');
  if (firstTv) chosen.push(firstTv);
  for (let offset = 0; chosen.length < SECTION_LIMIT; offset += 1) {
    let added = false;
    for (const group of dates.values()) {
      const item = group[offset];
      if (item && !chosen.includes(item)) { chosen.push(item); added = true; }
      if (chosen.length >= SECTION_LIMIT) break;
    }
    if (!added) break;
  }
  return chosen.sort((a, b) => releaseDate(a).localeCompare(releaseDate(b))
    || (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
}

function visibleForUser(items, watchedRows, section, limit = RESPONSE_LIMIT) {
  const watched = new Set(watchedRows.map(item => `${item.media_type}:${item.tmdb_id}`));
  const available = items.filter(item => !watched.has(`${item.media_type}:${item.id}`));
  if (section !== 'upcoming') return available.slice(0, limit);
  const months = new Map();
  for (const item of available) {
    const month = releaseDate(item).slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(item);
  }
  const chosen = [];
  for (const type of ['movie', 'tv']) {
    const first = available.find(item => item.media_type === type);
    if (first && !chosen.includes(first)) chosen.push(first);
  }
  for (let offset = 0; chosen.length < limit; offset += 1) {
    let added = false;
    for (const group of months.values()) {
      const item = group[offset];
      if (item && !chosen.includes(item)) { chosen.push(item); added = true; }
      if (chosen.length >= limit) break;
    }
    if (!added) break;
  }
  return chosen.sort((a, b) => releaseDate(a).localeCompare(releaseDate(b))
    || (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
}

async function kinoCandidates(section, today, catalog, calendar) {
  const year = today.getUTCFullYear();
  const tomorrow = new Date(today); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const types = section === 'movies' ? ['movie'] : section === 'series' ? ['tv'] : ['movie', 'tv'];
  const requests = section === 'upcoming'
    ? Array.from({ length: UPCOMING_MONTHS }, (_, index) => {
      const from = index === 0 ? tomorrow : new Date(shiftMonths(today, index).getTime() + 86400000);
      return calendar({ from: day(from), to: day(shiftMonths(today, index + 1)), limit: 100 });
    })
    : types.map(type => catalog({ type, yearFrom: year - 2, yearTo: year,
      ...(section === 'russian' ? { country: 'Россия' } : {}), limit: 100 }));
  const settled = await Promise.allSettled(requests);
  return settled.flatMap(result => result.status === 'fulfilled' && Array.isArray(result.value?.data)
    ? result.value.data.map(fromKinoPremiere).filter(Boolean) : []);
}

async function tmdbCandidates(section, today, request, russianNew) {
  if (section === 'russian') {
    const data = await russianNew();
    const confirmed = [];
    const candidates = (data.results || []).filter(item => ['movie', 'tv'].includes(item.media_type)).slice(0, RUSSIAN_DETAIL_LIMIT);
    for (let offset = 0; offset < candidates.length && confirmed.length < MIN_RESULTS_BEFORE_FALLBACK; offset += 4) {
      const batch = candidates.slice(offset, offset + 4);
      const details = await Promise.allSettled(batch.map(item => request(`/${item.media_type}/${item.id}`, {}, { ttlHours: 24 })));
      details.forEach((result, index) => {
        if (result.status !== 'fulfilled' || country(result.value) !== 'ru') return;
        const item = batch[index];
        confirmed.push(fromTmdbPremiere({ ...result.value, ...item }, item.media_type, true));
      });
    }
    return confirmed;
  }
  const types = section === 'movies' ? ['movie'] : section === 'series' ? ['tv'] : ['movie', 'tv'];
  const searches = types.flatMap(type => (section === 'upcoming' ? [0, 1, 2] : [0]).map(index => {
    const dateField = type === 'movie' ? 'primary_release_date' : 'first_air_date';
    const start = section === 'upcoming' ? shiftMonths(today, index) : shiftMonths(today, -24);
    if (section === 'upcoming') start.setUTCDate(start.getUTCDate() + 1);
    const end = section === 'upcoming' ? shiftMonths(today, index + 1) : today;
    return { type, promise: request(`/discover/${type}`, {
      [`${dateField}.gte`]: day(start), [`${dateField}.lte`]: day(end),
      sort_by: section === 'upcoming' ? `${dateField}.asc` : 'popularity.desc',
      include_adult: false, page: 1,
    }, { ttlHours: 24 }) };
  }));
  const settled = await Promise.allSettled(searches.map(search => search.promise));
  return settled.flatMap((result, index) => result.status === 'fulfilled' && Array.isArray(result.value?.results)
    ? result.value.results.map(item => fromTmdbPremiere(item, searches[index].type)) : []);
}

async function buildPremiereSection(section, {
  now = () => new Date(), catalog = kinoapi.catalog, calendar = kinoapi.releaseCalendar,
  request = tmdb.tmdbRequest, russianNew = tmdb.getRussianNew,
  getCache = tmdb.getFromCache, saveCache = tmdb.saveToCache,
} = {}) {
  if (!SECTIONS.has(section)) throw new Error('Unknown premiere section');
  const today = now();
  const endpoint = `/home/premieres/${section}`;
  const params = { version: CACHE_VERSION };
  const fresh = await getCache(endpoint, params);
  const freshItems = select(Array.isArray(fresh?.items) ? fresh.items : [], section, today);
  if (freshItems.length) return { ...fresh, items: freshItems };

  const kino = select(await kinoCandidates(section, today, catalog, calendar), section, today);
  let fallback = [];
  if (kino.length < MIN_RESULTS_BEFORE_FALLBACK) {
    try { fallback = await tmdbCandidates(section, today, request, russianNew); }
    catch { /* A failed optional provider does not discard usable Kino titles. */ }
  }
  let items = select([...kino, ...fallback], section, today);
  if (!items.length) {
    const stale = await getCache(endpoint, params, { allowExpired: true });
    items = select(Array.isArray(stale?.items) ? stale.items : [], section, today);
    if (items.length) return { ...stale, items, stale: true };
    return { items: [], unavailable: true };
  }
  const response = { items, generatedAt: now().toISOString() };
  await saveCache(endpoint, params, response, 24);
  return response;
}

function getPremiereSection(section, options) {
  if (options) return buildPremiereSection(section, options);
  if (!SECTIONS.has(section)) return Promise.reject(new Error('Unknown premiere section'));
  if (!pending.has(section)) {
    pending.set(section, buildPremiereSection(section).finally(() => pending.delete(section)));
  }
  return pending.get(section);
}

module.exports = { SECTIONS, getPremiereSection, buildPremiereSection, select, visibleForUser, qualifies, fromKinoPremiere };
