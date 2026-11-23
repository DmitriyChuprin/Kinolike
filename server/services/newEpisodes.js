const db = require('../db/database');
const tmdb = require('./tmdb');

// TMDB air_date is a calendar date, not a timestamp. Validate it as such;
// the caller supplies today's date in the viewer's timezone.
function airedDate(value, today) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= today;
}

function calendarDate(now, timeZone = 'UTC') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${value.year}-${value.month}-${value.day}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function selectEpisodes(series, seasons, watched, last, today) {
  const seen = new Set(watched.map(row => `${row.season}:${row.episode}`));
  return seasons.flatMap(season => (season.episodes || []).filter(episode => {
    const number = Number(episode.episode_number);
    return Number.isInteger(number) && number > 0
      && (season.season_number > last.season || (season.season_number === last.season && number > last.episode))
      && !seen.has(`${season.season_number}:${number}`)
      && airedDate(episode.air_date, today);
  }).map(episode => ({
    tmdbId: Number(series.id), title: series.name || series.original_name || '',
    posterPath: series.poster_path || null, backdropPath: episode.still_path || series.backdrop_path || null,
    season: Number(season.season_number), episode: Number(episode.episode_number),
    episodeTitle: episode.name || '', airDate: episode.air_date,
    source: last.source, translationId: last.translationId,
  }))).sort((a, b) => b.airDate.localeCompare(a.airDate) || b.season - a.season || b.episode - a.episode);
}

async function getNewEpisodes(userId, now = new Date(), timeZone = 'UTC') {
  const { rows } = await db.query(`
    SELECT tmdb_id, season, episode, updated_at, source, translation_id FROM (
      SELECT tmdb_id, season, episode, updated_at, translation_id,
        CASE WHEN active_session_kind = 'jellyfin' THEN 'jellyfin'
             WHEN active_session_kind = 'online' THEN COALESCE(online_source, 'unknown')
             ELSE 'unknown' END AS source
      FROM phantom_watch_positions
      WHERE user_id = $1 AND media_type = 'tv' AND season > 0 AND episode > 0 AND (position_seconds > 5 OR completed_at IS NOT NULL)
      UNION ALL
      SELECT tmdb_id, season, episode, updated_at, NULL::text, 'jellyfin'::text
      FROM jellyfin_watch_positions
      WHERE user_id = $1 AND media_type = 'tv' AND season > 0 AND episode > 0 AND position_seconds > 5
    ) history ORDER BY updated_at DESC`, [userId]);
  const bySeries = new Map();
  for (const row of rows) {
    const id = Number(row.tmdb_id);
    if (!bySeries.has(id)) bySeries.set(id, { last: {
      season: Number(row.season), episode: Number(row.episode), source: row.source,
      translationId: row.translation_id || null,
    }, watched: [] });
    bySeries.get(id).watched.push({ season: Number(row.season), episode: Number(row.episode) });
  }
  const today = calendarDate(now, timeZone);
  const entries = [...bySeries];
  const results = [];
  // Bound upstream work; each request goes through the shared PostgreSQL TMDB cache.
  for (let index = 0; index < entries.length; index += 3) {
    const batch = await Promise.all(entries.slice(index, index + 3).map(async ([id, history]) => {
      try {
        const series = await tmdb.tmdbRequest(`/tv/${id}`, {}, { ttlHours: 12, maxRetries: 1 });
        const seasonNumbers = (series.seasons || []).map(item => Number(item.season_number))
          .filter(number => Number.isInteger(number) && number > 0 && number >= history.last.season);
        const seasons = await Promise.all(seasonNumbers.map(number =>
          tmdb.tmdbRequest(`/tv/${id}/season/${number}`, {}, { ttlHours: 12, maxRetries: 1 })));
        return selectEpisodes(series, seasons, history.watched, history.last, today);
      } catch (error) {
        console.warn('[Home] New episodes metadata unavailable:', id, error.message);
        return [];
      }
    }));
    results.push(...batch.flat());
  }
  return results.sort((a, b) => b.airDate.localeCompare(a.airDate)).slice(0, 20);
}

module.exports = { getNewEpisodes, selectEpisodes, airedDate, calendarDate };
