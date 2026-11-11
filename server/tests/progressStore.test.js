const assert = require('assert');
const db = require('../db/database');
const store = require('../services/progressStore');

const originalConnect = db.connect;
let row = null;
const client = {
  async query(sql, params = []) {
    if (/BEGIN|COMMIT|ROLLBACK/.test(sql)) return { rows: [] };
    if (sql.includes('INSERT INTO phantom_watch_positions')) {
      if (!row) row = { user_id: params[0], tmdb_id: params[1], media_type: params[2], season: params[3], episode: params[4], position_seconds: 0, duration_seconds: 0, revision: 1, completed_at: null, active_session_id: 'device-a-0001', active_event_sequence: 0, active_event_id: null, updated_at: null };
      return { rows: [] };
    }
    if (sql.includes('SELECT * FROM phantom_watch_positions')) return { rows: [row] };
    if (sql.includes('SELECT 1 FROM playback_progress_claims')) return { rows: [{ ok: 1 }] };
    if (sql.includes('UPDATE playback_progress_claims SET expires_at')) return { rows: [] };
    if (sql.includes('UPDATE phantom_watch_positions')) {
      row = { ...row, position_seconds: params[5], duration_seconds: params[6], completed_at: params[7] ? new Date() : (params[8] ? null : row.completed_at), active_session_id: params[10], active_event_sequence: params[12], active_event_id: params[13], revision: row.revision + 1 };
      return { rows: [row] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  }, release() {},
};
db.connect = async () => client;
const base = { userId: 1, tmdbId: 42, mediaType: 'movie', season: 0, episode: 0, sessionKind: 'online', duration: 3600 };

(async () => {
  try {
    let result = await store.applyProgressEvent({ ...base, sessionId: 'device-a-0001', eventSequence: 1, eventId: 'a:1', claim: true, position: 100 });
    assert.strictEqual(result.accepted, true);
    result = await store.applyProgressEvent({ ...base, sessionId: 'device-a-0001', eventSequence: 2, eventId: 'a:2', position: 120 });
    result = await store.applyProgressEvent({ ...base, sessionId: 'device-a-0001', eventSequence: 3, eventId: 'a:3', position: 140 });
    assert.strictEqual(result.progress.position, 140, 'sequential events retain final snapshot');
    result = await store.applyProgressEvent({ ...base, sessionId: 'device-a-0001', eventSequence: 4, eventId: 'a:4', position: 120 });
    assert.strictEqual(result.progress.position, 120, 'a valid rewind is not replaced by MAX(position)');
    row.active_session_id = 'device-b-0002'; row.active_event_sequence = 0;
    result = await store.applyProgressEvent({ ...base, sessionId: 'device-b-0002', eventSequence: 1, eventId: 'b:1', position: 300 });
    assert.strictEqual(result.progress.position, 300);
    result = await store.applyProgressEvent({ ...base, sessionId: 'device-a-0001', eventSequence: 5, eventId: 'a:5', position: 130 });
    assert.strictEqual(result.accepted, false, 'late old-session event cannot replace new owner');
    result = await store.applyProgressEvent({ ...base, sessionId: 'device-b-0002', eventSequence: 1, eventId: 'b:1', position: 300 });
    assert.strictEqual(result.duplicate, true, 'same event delivery is idempotent');
    console.log('✓ Canonical progress ownership, rewind, stale session and duplicate event');
  } finally { db.connect = originalConnect; }
})().catch((error) => { console.error(error); process.exitCode = 1; });
