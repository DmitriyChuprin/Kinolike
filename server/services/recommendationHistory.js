const crypto = require('crypto');
const db = require('../db/database');
const config = require('./recommendationConfig');

// `relevant` / `irrelevant` are evaluation labels only. Do not add them to
// getFeedbackSignals: using unreviewed labels to tune ranking would create a
// feedback loop and violates the explicit evaluation-only policy.
const ACTIONS = new Set(['want_to_watch', 'watched', 'not_interested', 'hide', 'open', 'relevant', 'irrelevant']);
const REASONS = new Set(['too_old', 'too_new', 'disliked_genre', 'disliked_actor', 'disliked_director', 'unknown', 'already_seen', 'not_now', 'other']);

function requestKey(query = '') { return crypto.createHash('sha256').update(String(query).trim().toLowerCase()).digest('hex').slice(0, 24); }

async function recordImpressions(userId, items, { algorithm = 'personal_v2', query = null } = {}) {
  if (!items?.length) return items || [];
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    for (const item of items) {
      const result = await client.query(`INSERT INTO recommendation_events
        (user_id,tmdb_id,media_type,algorithm,request_query,request_key,score,score_components,structured_reasons)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
        WHERE NOT EXISTS (SELECT 1 FROM recommendation_events WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND algorithm=$4 AND shown_at > NOW() - INTERVAL '6 hours')
        RETURNING id`,
      [userId, item.tmdb_id, item.media_type, algorithm, query, query ? requestKey(query) : null,
        item.score || null, JSON.stringify(item.score_components || item.components || {}), JSON.stringify(item.structured_reasons || {})]);
      if (result.rows[0]) item.recommendation_id = result.rows[0].id;
      else {
        const existing = await client.query(`SELECT id FROM recommendation_events WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND algorithm=$4 ORDER BY shown_at DESC LIMIT 1`, [userId, item.tmdb_id, item.media_type, algorithm]);
        item.recommendation_id = existing.rows[0]?.id;
      }
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  return items;
}

async function feedback(userId, input) {
  const tmdbId = Number(input.tmdb_id);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0 || !['movie', 'tv'].includes(input.media_type)) throw new Error('Некорректный объект рекомендации');
  if (!ACTIONS.has(input.action)) throw new Error('Некорректное действие');
  if (input.reason && !REASONS.has(input.reason)) throw new Error('Некорректная причина');
  const recommendationId = input.recommendation_id ? Number(input.recommendation_id) : null;
  if (recommendationId) {
    const owned = await db.query('SELECT 1 FROM recommendation_events WHERE id=$1 AND user_id=$2', [recommendationId, userId]);
    if (!owned.rowCount) throw new Error('Рекомендация не найдена');
  }
  const { rows } = await db.query(`INSERT INTO recommendation_feedback
    (user_id,tmdb_id,media_type,recommendation_id,action,reason,metadata)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
  [userId, tmdbId, input.media_type, recommendationId, input.action, input.reason || null, JSON.stringify(input.metadata || {})]);
  const column = input.action === 'open' ? 'opened_at' : input.action === 'want_to_watch' ? 'want_to_watch_at'
    : input.action === 'watched' ? 'watched_at' : ['hide', 'not_interested'].includes(input.action) ? 'rejected_at' : null;
  if (column) await db.query(`UPDATE recommendation_events SET ${column}=COALESCE(${column},NOW()) WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3`, [userId, tmdbId, input.media_type]);
  return rows[0];
}

const SNOOZE_MS = () => (Number(config.SNOOZE_DAYS) || 14) * 86400000;

// Семантика причин дизлайка (по мотивам kinopok.ru):
// - not_now: скрыть фильм на SNOOZE_DAYS, вкус не менять;
// - already_seen: скрыть фильм и всю франшизу, вкус не менять;
// - too_old / too_new: штраф только десятилетию этого фильма;
// - disliked_genre / actor / director: штраф соответствующей сущности;
// - unknown / other: только скрыть фильм.
function buildSignalsFromRows(rows = []) {
  const blockedIds = new Set();
  const blockedCollections = new Set();
  const genres = new Map();
  const actors = new Map();
  const directors = new Map();
  const decades = new Map();
  let unknownPenalty = 0;
  const add = (map, id, delta) => map.set(String(id), (map.get(String(id)) || 0) + delta);

  for (const row of rows) {
    if (!['hide', 'not_interested'].includes(row.action)) continue;
    const data = row.data || {};
    const key = `${row.media_type || ''}:${row.tmdb_id || ''}`;
    if (row.reason === 'not_now') {
      const created = row.created_at ? new Date(row.created_at).getTime() : Date.now();
      if (Date.now() - created < SNOOZE_MS()) blockedIds.add(key);
      continue;
    }
    blockedIds.add(key);
    if (row.reason === 'already_seen') {
      const collectionId = data.belongs_to_collection?.id;
      if (collectionId) blockedCollections.add(String(collectionId));
      continue;
    }
    if (row.reason === 'unknown') { unknownPenalty += 1; continue; }
    if (row.reason === 'disliked_genre') for (const genre of data.genres || []) add(genres, genre.id, -8);
    if (row.reason === 'disliked_actor') for (const person of (data.credits?.cast || []).slice(0, 10)) add(actors, person.id, -5);
    if (row.reason === 'disliked_director') for (const person of (data.credits?.crew || []).filter(person => person.job === 'Director')) add(directors, person.id, -8);
    if (['too_old', 'too_new'].includes(row.reason)) {
      const year = Number(String(data.release_date || data.first_air_date || '').slice(0, 4));
      if (year) add(decades, Math.floor(year / 10) * 10, -1);
    }
  }
  return { blockedIds, blockedCollections, genres, actors, directors, decades, unknownPenalty: Math.min(unknownPenalty * 2, 20) };
}

async function getFeedbackSignals(userId) {
  const { rows } = await db.query(`SELECT rf.tmdb_id,rf.media_type,rf.action,rf.reason,rf.metadata,rf.created_at,mm.data
    FROM recommendation_feedback rf LEFT JOIN media_metadata mm ON mm.tmdb_id=rf.tmdb_id AND mm.media_type=rf.media_type
    WHERE rf.user_id=$1 AND rf.created_at > NOW() - INTERVAL '365 days' ORDER BY rf.created_at DESC LIMIT 500`, [userId]);
  return buildSignalsFromRows(rows);
}

function adjustmentFor(candidate, signals = {}) {
  let adjustment = 0; const applied = [];
  const data = candidate.data || candidate.raw || candidate.details || candidate;
  for (const genre of data.genres || []) if (signals.genres?.has(String(genre.id))) { adjustment += signals.genres.get(String(genre.id)); applied.push('rejected_genre'); }
  for (const actor of (data.credits?.cast || []).slice(0, 10)) if (signals.actors?.has(String(actor.id))) { adjustment += signals.actors.get(String(actor.id)); applied.push('rejected_actor'); }
  for (const director of (data.credits?.crew || []).filter(person => person.job === 'Director')) if (signals.directors?.has(String(director.id))) { adjustment += signals.directors.get(String(director.id)); applied.push('rejected_director'); }
  const year = Number(String(data.release_date || data.first_air_date || '').slice(0, 4));
  const decade = year ? String(Math.floor(year / 10) * 10) : null;
  if (decade && signals.decades?.has(decade)) { adjustment += signals.decades.get(decade); applied.push('rejected_decade'); }
  const collectionId = data.belongs_to_collection?.id ?? [...(candidate.collections || [])][0];
  if (collectionId && signals.blockedCollections?.has(String(collectionId))) { adjustment -= 25; applied.push('rejected_franchise'); }
  if ((Number(data.vote_count) || 0) < 500 && signals.unknownPenalty) { adjustment -= signals.unknownPenalty; applied.push('unknown_history'); }
  return { adjustment: Math.max(-35, Math.min(10, adjustment)), signals: [...new Set(applied)] };
}

module.exports = { ACTIONS, REASONS, requestKey, recordImpressions, feedback, getFeedbackSignals, buildSignalsFromRows, adjustmentFor };
