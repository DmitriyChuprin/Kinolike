// Canonical progress arbitration shared by online providers and Jellyfin.
// The server, not device clocks, orders ownership claims.
const db = require('../db/database');
const crypto = require('crypto');
const tokenHash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const CLAIM_TTL_SQL = "CURRENT_TIMESTAMP + INTERVAL '5 minutes'";

function response(row) {
  return { position: Number(row.position_seconds), duration: Number(row.duration_seconds), revision: Number(row.revision), completed: Boolean(row.completed_at), updatedAt: row.updated_at, translationId: row.translation_id || null, activeSessionId: row.active_session_id || null };
}

async function applyProgressEvent(input) {
  const client = await db.connect();
  const { userId, tmdbId, mediaType, season, episode, sessionId, sessionKind, eventSequence, eventId, claimToken, trustedGrantRequestId, position, duration, translationId, onlineSource, terminal } = input;
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO phantom_watch_positions (user_id,tmdb_id,media_type,season,episode,position_seconds,duration_seconds,revision)
       VALUES ($1,$2,$3,$4,$5,0,0,1) ON CONFLICT DO NOTHING`, [userId, tmdbId, mediaType, season, episode]
    );
    const { rows } = await client.query(
      `SELECT * FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5 FOR UPDATE`,
      [userId, tmdbId, mediaType, season, episode]
    );
    const current = rows[0];
    const sameSession = current.active_session_id === sessionId;
    const token = claimToken ? tokenHash(claimToken) : null;
    const { rows: claims } = await client.query(
      `SELECT 1 FROM playback_progress_claims
        WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5
          AND session_id=$6 AND ownership_revision=$9 AND expires_at > CURRENT_TIMESTAMP
          AND (token_hash=$7 OR request_id=$8)`,
      [userId, tmdbId, mediaType, season, episode, sessionId, token, trustedGrantRequestId || '', Number(current.ownership_revision || 0)]
    );
    if (!sameSession || !claims[0]) {
      await client.query('COMMIT');
      return { accepted: false, conflict: response(current) };
    }
    if (sameSession && eventSequence <= Number(current.active_event_sequence || 0)) {
      await client.query('COMMIT');
      return eventSequence === Number(current.active_event_sequence || 0) && current.active_event_id === eventId
        ? { accepted: true, duplicate: true, progress: response(current) }
        : { accepted: false, conflict: response(current) };
    }
    const completed = terminal === 'ended' || (Boolean(terminal) && duration > 0 && position >= duration * 0.95);
    // A completion tombstone is cleared only by the first event after a new
    // explicit ownership claim. A delayed event from the session that ended
    // playback must never resurrect a completed title.
    const clearCompleted = !completed && Boolean(current.completed_at) && Number(current.active_event_sequence || 0) === 0;
    const { rows: updatedRows } = await client.query(
      `UPDATE phantom_watch_positions SET position_seconds=$6, duration_seconds=$7,
       completed_at=CASE WHEN $8 THEN CURRENT_TIMESTAMP WHEN $9 THEN NULL ELSE completed_at END,
       translation_id=COALESCE($10,translation_id), active_session_id=$11, active_session_kind=$12,
       active_event_sequence=$13, active_event_id=$14, ownership_revision=ownership_revision + CASE WHEN $15 THEN 1 ELSE 0 END,
       online_source=CASE WHEN $16='online' THEN COALESCE($17,online_source) ELSE NULL END,
       revision=revision+1, updated_at=CURRENT_TIMESTAMP
       WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5 RETURNING *`,
      [userId, tmdbId, mediaType, season, episode, completed ? 0 : position, duration, completed, clearCompleted, translationId || null, sessionId, sessionKind, eventSequence, eventId, false, sessionKind, onlineSource || null]
    );
    await client.query(
      `UPDATE playback_progress_claims SET expires_at=${CLAIM_TTL_SQL}
        WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5
          AND session_id=$6 AND ownership_revision=$7 AND expires_at > CURRENT_TIMESTAMP
          AND (token_hash=$8 OR request_id=$9)`,
      [userId, tmdbId, mediaType, season, episode, sessionId, Number(current.ownership_revision || 0), token, trustedGrantRequestId || '']
    );
    await client.query('COMMIT');
    return { accepted: true, progress: response(updatedRows[0]) };
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
}

async function claimProgress(input) {
  const client = await db.connect();
  const { userId, tmdbId, mediaType, season, episode, sessionId, sessionKind, requestId, deviceId, playbackIntentId, playbackIntentSequence } = input;
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO phantom_watch_positions (user_id,tmdb_id,media_type,season,episode,position_seconds,duration_seconds,revision) VALUES ($1,$2,$3,$4,$5,0,0,1) ON CONFLICT DO NOTHING`, [userId, tmdbId, mediaType, season, episode]);
    const { rows } = await client.query(`SELECT * FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5 FOR UPDATE`, [userId, tmdbId, mediaType, season, episode]);
    const current = rows[0];
    if (deviceId) {
      const intent = await client.query(
        `SELECT 1 FROM playback_device_intents
          WHERE user_id=$1 AND device_id=$2 AND last_intent_id=$3 AND last_intent_sequence=$4 FOR KEY SHARE`,
        [userId, deviceId, playbackIntentId, playbackIntentSequence]
      );
      if (!intent.rows[0]) { await client.query('COMMIT'); return { accepted: false, conflict: response(current) }; }
    }
    const existing = await client.query(`SELECT ownership_revision FROM playback_progress_claims WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5 AND session_id=$6 AND request_id=$7`, [userId,tmdbId,mediaType,season,episode,sessionId,requestId]);
    if (existing.rows[0]) { await client.query('COMMIT'); return { duplicate: true, ownershipRevision: Number(existing.rows[0].ownership_revision) }; }
    const token = crypto.randomBytes(32).toString('base64url');
    const ownershipRevision = Number(current.ownership_revision || 0) + 1;
    await client.query(`UPDATE phantom_watch_positions SET active_session_id=$6, active_session_kind=$7, active_event_sequence=0, active_event_id=NULL, ownership_revision=$8, updated_at=CURRENT_TIMESTAMP WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5`, [userId,tmdbId,mediaType,season,episode,sessionId,sessionKind,ownershipRevision]);
    await client.query(`INSERT INTO playback_progress_claims (user_id,tmdb_id,media_type,season,episode,session_id,request_id,token_hash,ownership_revision) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [userId,tmdbId,mediaType,season,episode,sessionId,requestId,tokenHash(token),ownershipRevision]);
    await client.query('COMMIT');
    return { token, ownershipRevision };
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
}

// PlaybackInfo can be retried by Jellyfin and return a fresh PlaySessionId
// for the same user gesture. This transfers an already granted intent to the
// replacement session without accepting a new device intent or ownership
// generation. A different source/device/intent cannot use this path.
async function rebindJellyfinGrant(input) {
  const client = await db.connect();
  const { userId, tmdbId, mediaType, season, episode, sessionId, requestId, deviceId, playbackIntentId, playbackIntentSequence } = input;
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO phantom_watch_positions (user_id,tmdb_id,media_type,season,episode,position_seconds,duration_seconds,revision)
       VALUES ($1,$2,$3,$4,$5,0,0,1) ON CONFLICT DO NOTHING`,
      [userId, tmdbId, mediaType, season, episode]
    );
    const { rows } = await client.query(
      `SELECT * FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5 FOR UPDATE`,
      [userId, tmdbId, mediaType, season, episode]
    );
    const current = rows[0];
    const active = await client.query(
      `SELECT play_session_id, registration_order FROM jellyfin_playback_sessions
        WHERE play_session_id=$1 AND user_id=$2 AND device_id=$3
          AND playback_intent_id=$4 AND playback_intent_sequence=$5`,
      [current.active_session_id, userId, deviceId, playbackIntentId, playbackIntentSequence]
    );
    const candidate = await client.query(
      `SELECT 1 FROM jellyfin_playback_sessions
        WHERE play_session_id=$1 AND user_id=$2 AND device_id=$3
          AND playback_intent_id=$4 AND playback_intent_sequence=$5
          AND registration_order > $6`,
      [sessionId, userId, deviceId, playbackIntentId, playbackIntentSequence, Number(active.rows[0]?.registration_order || 0)]
    );
    const intent = await client.query(
      `SELECT 1 FROM playback_device_intents
        WHERE user_id=$1 AND device_id=$2 AND last_intent_id=$3 AND last_intent_sequence=$4 FOR KEY SHARE`,
      [userId, deviceId, playbackIntentId, playbackIntentSequence]
    );
    if (current.active_session_kind !== 'jellyfin' || !active.rows[0] || !candidate.rows[0] || !intent.rows[0]) {
      await client.query('COMMIT');
      return { accepted: false, conflict: response(current) };
    }
    const existing = await client.query(
      `SELECT 1 FROM playback_progress_claims
        WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5 AND session_id=$6 AND request_id=$7`,
      [userId, tmdbId, mediaType, season, episode, sessionId, requestId]
    );
    if (!existing.rows[0]) {
      const token = crypto.randomBytes(32).toString('base64url');
      await client.query(
        `INSERT INTO playback_progress_claims
          (user_id,tmdb_id,media_type,season,episode,session_id,request_id,token_hash,ownership_revision)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [userId, tmdbId, mediaType, season, episode, sessionId, requestId, tokenHash(token), Number(current.ownership_revision || 0)]
      );
    }
    await client.query(
      `UPDATE phantom_watch_positions
          SET active_session_id=$6, active_session_kind='jellyfin', active_event_sequence=0, active_event_id=NULL, updated_at=CURRENT_TIMESTAMP
        WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5`,
      [userId, tmdbId, mediaType, season, episode, sessionId]
    );
    await client.query('COMMIT');
    return { accepted: true, ownershipRevision: Number(current.ownership_revision || 0), replacedSessionId: current.active_session_id };
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
}

module.exports = { applyProgressEvent, claimProgress, rebindJellyfinGrant, response };
