const db = require('../db/database');
const jellyfin = require('./jellyfin');
const progressStore = require('./progressStore');

const STALE_AFTER_MS = Math.max(120_000, Number(process.env.PLAYBACK_STALE_TIMEOUT_MS) || 180_000);
const WATCHDOG_INTERVAL_MS = Math.max(30_000, Number(process.env.PLAYBACK_WATCHDOG_INTERVAL_MS) || 60_000);
const STOP_REASONS = new Set([
  'player-close', 'page-leave', 'episode-change', 'movie-change', 'track-change',
  'ended', 'component-unmount', 'screen-unlock', 'stale-heartbeat', 'replaced', 'error',
]);

function cleanReason(value) {
  return STOP_REASONS.has(value) ? value : 'player-close';
}

function secondsFromTicks(value) {
  const ticks = Number(value);
  return Number.isFinite(ticks) && ticks > 0 ? ticks / 10_000_000 : 0;
}

async function saveWatchPosition(session, positionSeconds, durationSeconds) {
  const position = Number.isFinite(Number(positionSeconds)) ? Math.max(0, Number(positionSeconds)) : 0;
  const duration = Number.isFinite(Number(durationSeconds)) ? Math.max(0, Number(durationSeconds)) : 0;
  const season = session.media_type === 'movie' ? 0 : session.season;
  const episode = session.media_type === 'movie' ? 0 : session.episode;
  let canonical = null;
  if (session.media_type === 'movie' || (Number.isInteger(season) && Number.isInteger(episode) && season > 0 && episode > 0)) {
    const sequence = Number(session.last_event_sequence || 1);
    const result = await progressStore.applyProgressEvent({ userId: session.user_id, tmdbId: session.tmdb_id, mediaType: session.media_type, season, episode, sessionId: session.play_session_id, sessionKind: 'jellyfin', eventSequence: sequence, eventId: session.last_event_id || `${session.play_session_id}:${sequence}`, trustedGrantRequestId: session.progress_grant_active ? session.progress_grant_request_id : undefined, position, duration, terminal: session.stop_reason === 'ended' ? 'ended' : null });
    if (!result.accepted) return false;
    canonical = result.progress;
  }
  // Jellyfin's shared UserData cannot safely represent separate KinoLike
  // accounts. Keep the resume state in KinoLike's per-user table instead.
  await db.query(
    `INSERT INTO jellyfin_watch_positions
      (user_id, jellyfin_item_id, tmdb_id, media_type, position_seconds, duration_seconds, canonical_revision, season, episode, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP)
     ON CONFLICT (user_id, jellyfin_item_id) DO UPDATE
       SET position_seconds = EXCLUDED.position_seconds,
           duration_seconds = EXCLUDED.duration_seconds,
           tmdb_id = EXCLUDED.tmdb_id,
           media_type = EXCLUDED.media_type, canonical_revision = EXCLUDED.canonical_revision,
           season = EXCLUDED.season, episode = EXCLUDED.episode,
           updated_at = CURRENT_TIMESTAMP
     WHERE jellyfin_watch_positions.canonical_revision < EXCLUDED.canonical_revision`,
    [session.user_id, session.jellyfin_item_id, session.tmdb_id, session.media_type, position, duration, canonical?.revision || 0, season, episode]
  );
  return true;
}

async function registerSession({ userId, clientSessionId, itemId, tmdbId, mediaType, season, episode, deviceId, playbackIntentId, playbackIntentSequence, playback }) {
  if (!playback.playSessionId || !playback.mediaSourceId) throw new Error('Jellyfin не вернул идентификаторы playback session');
  await db.query(
    `INSERT INTO jellyfin_playback_sessions
      (play_session_id, client_session_id, user_id, jellyfin_item_id, media_source_id, device_id,
       tmdb_id, media_type, season, episode, play_method, audio_stream_index, subtitle_stream_index)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [playback.playSessionId, clientSessionId, userId, itemId, playback.mediaSourceId, deviceId,
      tmdbId, mediaType, season || null, episode || null, playback.playMethod || 'DirectPlay', playback.audioStreamIndex, playback.subtitleStreamIndex]
  ).catch((error) => {
    // Jellyfin can retry PlaybackInfo verbatim. The session row is already
    // bound to the same opaque PlaySessionId, so it is safe to reuse it.
    if (error.code !== '23505') throw error;
  });
  const intent = await db.query(
    `INSERT INTO playback_device_intents (user_id,device_id,last_intent_sequence,last_intent_id)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id,device_id) DO UPDATE SET last_intent_sequence=EXCLUDED.last_intent_sequence,last_intent_id=EXCLUDED.last_intent_id,updated_at=CURRENT_TIMESTAMP
     WHERE playback_device_intents.last_intent_sequence < EXCLUDED.last_intent_sequence
     RETURNING last_intent_sequence`, [userId, deviceId, playbackIntentSequence, playbackIntentId]
  );
  const currentIntent = await db.query(
    `SELECT last_intent_id, last_intent_sequence FROM playback_device_intents WHERE user_id=$1 AND device_id=$2`,
    [userId, deviceId]
  );
  const isCurrentIntent = currentIntent.rows[0]?.last_intent_id === playbackIntentId
    && Number(currentIntent.rows[0]?.last_intent_sequence) === Number(playbackIntentSequence);
  if (isCurrentIntent) {
    // Register the provenance before asking progressStore to transfer a
    // same-intent grant. This is not a grant by itself: stale intents never
    // reach this branch, and progress_grant_active remains false until the
    // ownership transaction accepts the rebind.
    await db.query(
      `UPDATE jellyfin_playback_sessions
          SET playback_intent_id=$2, playback_intent_sequence=$3
        WHERE play_session_id=$1`,
      [playback.playSessionId, playbackIntentId, playbackIntentSequence]
    );
    const existingSession = await db.query(
      `SELECT playback_intent_id, playback_intent_sequence, progress_grant_active
         FROM jellyfin_playback_sessions WHERE play_session_id=$1`,
      [playback.playSessionId]
    );
    const alreadyGranted = existingSession.rows[0]?.progress_grant_active === true
      && existingSession.rows[0]?.playback_intent_id === playbackIntentId
      && Number(existingSession.rows[0]?.playback_intent_sequence) === Number(playbackIntentSequence);
    if (alreadyGranted) {
      console.info(`[Playback]\nPREPARED\nItem: ${itemId}\nPlaySessionId: ${playback.playSessionId}`);
      return;
    }
    const grantRequestId = `jellyfin-${playback.playSessionId}`;
    const identity = { userId, tmdbId, mediaType, season: mediaType === 'movie' ? 0 : season, episode: mediaType === 'movie' ? 0 : episode, sessionId: playback.playSessionId, requestId: grantRequestId, deviceId, playbackIntentId, playbackIntentSequence };
    let grant;
    if (intent.rows[0]) {
      grant = await progressStore.claimProgress({ ...identity, sessionKind: 'jellyfin' });
    } else {
      grant = await progressStore.rebindJellyfinGrant(identity);
    }
    if (grant.accepted !== false) {
      if (grant.replacedSessionId) {
        await db.query(`UPDATE jellyfin_playback_sessions SET progress_grant_active=FALSE WHERE play_session_id=$1`, [grant.replacedSessionId]);
      }
      await db.query(`UPDATE jellyfin_playback_sessions SET playback_intent_id=$2,playback_intent_sequence=$3,progress_grant_request_id=$4,progress_grant_active=TRUE WHERE play_session_id=$1`, [playback.playSessionId, playbackIntentId, playbackIntentSequence, grantRequestId]);
    }
  }
  console.info(`[Playback]\nPREPARED\nItem: ${itemId}\nPlaySessionId: ${playback.playSessionId}`);
}

async function ownedSession(userId, clientSessionId, playSessionId) {
  const { rows } = await db.query(
    `SELECT * FROM jellyfin_playback_sessions
     WHERE user_id = $1 AND client_session_id = $2 AND play_session_id = $3`,
    [userId, clientSessionId, playSessionId]
  );
  return rows[0] || null;
}

async function startSession(userId, clientSessionId, playSessionId, positionSeconds = 0, eventSequence = 1, eventId = '') {
  const session = await ownedSession(userId, clientSessionId, playSessionId);
  if (!session) return null;
  if (session.state === 'stopped' || session.state === 'stopping') return session;
  if (session.state === 'prepared') await jellyfin.reportPlaybackStart(session, { positionSeconds });
  const { rows } = await db.query(
    `UPDATE jellyfin_playback_sessions SET state = 'playing', position_ticks = $4, last_event_sequence = $5, last_event_id = $6,
       last_progress_at = CURRENT_TIMESTAMP
     WHERE user_id = $1 AND client_session_id = $2 AND play_session_id = $3
       AND state IN ('prepared', 'playing') AND $5 > last_event_sequence RETURNING *`,
    [userId, clientSessionId, playSessionId, jellyfin.secondsToTicks(positionSeconds), eventSequence, eventId]
  );
  const updated = rows[0] || session;
  console.info(`[Playback]\nSTART\nItem: ${updated.jellyfin_item_id}\nPlaySessionId: ${updated.play_session_id}`);
  return updated;
}

async function progressSession(userId, clientSessionId, playSessionId, { positionSeconds, durationSeconds, isPaused, eventSequence, eventId }) {
  const session = await ownedSession(userId, clientSessionId, playSessionId);
  if (!session || !['prepared', 'playing'].includes(session.state)) return null;
  await jellyfin.reportPlaybackProgress(session, { positionSeconds, isPaused });
  const { rows } = await db.query(
    `UPDATE jellyfin_playback_sessions SET state = 'playing', position_ticks = $4, last_event_sequence = $6, last_event_id = $7,
       duration_ticks = $5, last_progress_at = CURRENT_TIMESTAMP
     WHERE user_id = $1 AND client_session_id = $2 AND play_session_id = $3
       AND state IN ('prepared', 'playing') AND $6 > last_event_sequence RETURNING *`,
    [userId, clientSessionId, playSessionId, jellyfin.secondsToTicks(positionSeconds), jellyfin.secondsToTicks(durationSeconds), eventSequence, eventId]
  );
  const updated = rows[0] || null;
  if (updated) await saveWatchPosition(updated, positionSeconds, durationSeconds);
  return updated;
}

async function stopClaimedSession(session, reason) {
  try {
    await jellyfin.reportPlaybackStopped(session, { positionSeconds: secondsFromTicks(session.position_ticks) });
    await db.query(
      `UPDATE jellyfin_playback_sessions SET state = 'stopped', stopped_at = CURRENT_TIMESTAMP,
       stop_reason = $2, last_progress_at = CURRENT_TIMESTAMP WHERE play_session_id = $1`,
      [session.play_session_id, reason]
    );
    await saveWatchPosition(session, secondsFromTicks(session.position_ticks), secondsFromTicks(session.duration_ticks));
    console.info(`[Playback]\nSTOP\nReason: ${reason}\nPosition: ${secondsFromTicks(session.position_ticks).toFixed(1)}s\nPlaySessionId: ${session.play_session_id}`);
    console.info('[Playback]\nJellyfin stop sent\nSession closed');
    return true;
  } catch (error) {
    await db.query(
      `UPDATE jellyfin_playback_sessions SET state = 'playing', last_progress_at = CURRENT_TIMESTAMP
       WHERE play_session_id = $1 AND state = 'stopping'`,
      [session.play_session_id]
    ).catch(() => {});
    throw error;
  }
}

async function stopSession(userId, clientSessionId, playSessionId, { positionSeconds, durationSeconds, reason, eventSequence, eventId }) {
  const normalizedReason = cleanReason(reason);
  const { rows } = await db.query(
    `UPDATE jellyfin_playback_sessions SET state = 'stopping', position_ticks = $4, last_event_sequence = $6, last_event_id = $7,
       duration_ticks = $5, stop_reason = $8, last_progress_at = CURRENT_TIMESTAMP
     WHERE user_id = $1 AND client_session_id = $2 AND play_session_id = $3
       AND state IN ('prepared', 'playing') AND $6 > last_event_sequence RETURNING *`,
    [userId, clientSessionId, playSessionId, jellyfin.secondsToTicks(positionSeconds), jellyfin.secondsToTicks(durationSeconds), eventSequence, eventId, normalizedReason]
  );
  if (rows[0]) {
    await stopClaimedSession(rows[0], normalizedReason);
    return { stopped: true, alreadyStopped: false };
  }
  const existing = await ownedSession(userId, clientSessionId, playSessionId);
  if (!existing) return null;
  return { stopped: existing.state === 'stopped', alreadyStopped: true };
}

async function stopStaleSessions() {
  const cutoff = new Date(Date.now() - STALE_AFTER_MS);
  const { rows } = await db.query(
    `UPDATE jellyfin_playback_sessions SET state = 'stopping', stop_reason = 'stale-heartbeat'
     WHERE play_session_id IN (
       SELECT play_session_id FROM jellyfin_playback_sessions
       WHERE state IN ('prepared', 'playing', 'stopping') AND last_progress_at < $1
       FOR UPDATE SKIP LOCKED
     ) RETURNING *`,
    [cutoff]
  );
  for (const session of rows) {
    try {
      console.warn(`[Playback] stale heartbeat: ${session.play_session_id}`);
      await stopClaimedSession(session, 'stale-heartbeat');
    } catch (error) {
      console.error('[Playback] watchdog stop failed:', error.message);
    }
  }
  await db.query(`DELETE FROM jellyfin_playback_sessions WHERE state = 'stopped' AND stopped_at < CURRENT_TIMESTAMP - INTERVAL '7 days'`);
}

function startPlaybackWatchdog() {
  const timer = setInterval(() => void stopStaleSessions().catch((error) => {
    console.error('[Playback] watchdog:', error.message);
  }), WATCHDOG_INTERVAL_MS);
  timer.unref?.();
  console.info(`[Playback] watchdog enabled (stale after ${Math.round(STALE_AFTER_MS / 1000)}s)`);
  return timer;
}

module.exports = { registerSession, startSession, progressSession, stopSession, stopStaleSessions, startPlaybackWatchdog, cleanReason, secondsFromTicks, saveWatchPosition };
