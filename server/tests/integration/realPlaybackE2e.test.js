/*
 * Black-box playback smoke test for docker-compose.playback-e2e.yml.
 * It deliberately talks to the KinoLike HTTP server and a real isolated
 * Jellyfin instance.  It never reads production configuration or databases.
 */
const assert = require('node:assert/strict');
const { Pool } = require('pg');

const appUrl = process.env.KINOLIKE_E2E_URL || 'http://127.0.0.1:53001';
const jellyfinUrl = process.env.KINOLIKE_E2E_JELLYFIN_URL || 'http://127.0.0.1:58096';
const testMode = process.env.KINOLIKE_REAL_PLAYBACK_E2E === '1';
const dbConfig = {
  host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 55433),
  database: process.env.PGDATABASE || 'kinolike_playback_e2e',
  user: process.env.PGUSER || 'kinolike_e2e', password: process.env.PGPASSWORD || 'kinolike_e2e_only',
};

if (!testMode || dbConfig.database !== 'kinolike_playback_e2e' || dbConfig.user !== 'kinolike_e2e'
  || !/^http:\/\/127\.0\.0\.1:53001$/.test(appUrl) || !/^http:\/\/127\.0\.0\.1:58096$/.test(jellyfinUrl)) {
  throw new Error('Refusing to run outside the explicitly isolated KinoLike playback E2E environment');
}

const profile = {
  Name: 'KinoLike E2E Chrome', MaxStreamingBitrate: 120000000, MaxStaticBitrate: 120000000,
  DirectPlayProfiles: [{ Container: 'mp4,m4v,mov', Type: 'Video', VideoCodec: 'h264', AudioCodec: 'aac' }],
  TranscodingProfiles: [{ Container: 'mp4', Type: 'Video', VideoCodec: 'h264', AudioCodec: 'aac', Context: 'Streaming', Protocol: 'hls' }],
  ContainerProfiles: [], CodecProfiles: [], SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }],
};

function id(prefix) { return `${prefix}${Math.random().toString(36).slice(2, 14)}`; }
async function wait(ms) { await new Promise((resolve) => setTimeout(resolve, ms)); }
async function retry(action, message, attempts = 30) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try { return await action(); } catch (error) { last = error; await wait(1000); }
  }
  throw new Error(`${message}: ${last?.message || last}`);
}

async function json(path, options = {}, expected = 200) {
  const response = await fetch(`${appUrl}${path}`, options);
  const raw = await response.text();
  let body;
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = raw; }
  assert.equal(response.status, expected, `${path}: ${typeof body === 'string' ? body.slice(0, 300) : JSON.stringify(body)}`);
  return body;
}
function authed(cookie) { return { headers: { Cookie: cookie, 'Content-Type': 'application/json' } }; }
async function appPost(path, cookie, body, expected = 200) {
  return json(path, { ...authed(cookie), method: 'POST', body: JSON.stringify(body) }, expected);
}
async function appPut(path, cookie, body, expected = 200) {
  return json(path, { ...authed(cookie), method: 'PUT', body: JSON.stringify(body) }, expected);
}
async function jellyfinLogin() {
  const response = await fetch(`${jellyfinUrl}/Users/AuthenticateByName`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Emby-Authorization': 'MediaBrowser Client="KinoLike E2E", Device="Test", DeviceId="e2e-test-client", Version="1.0"' },
    body: JSON.stringify({ Username: 'kinolike-e2e', Pw: 'kinolike-e2e-password' }),
  });
  assert.equal(response.status, 200, 'isolated Jellyfin test account login');
  return response.json();
}
async function jellyfinItem(itemId, token) {
  const response = await fetch(`${jellyfinUrl}/Users/${encodeURIComponent(token.User.Id)}/Items/${encodeURIComponent(itemId)}`, { headers: { 'X-Emby-Token': token.AccessToken } });
  assert.equal(response.status, 200, 'read item metadata from isolated Jellyfin');
  return response.json();
}

(async () => {
  const db = new Pool(dbConfig);
  const suffix = Date.now().toString(36);
  const email = `playback-e2e-${suffix}@example.test`;
  let userId;
  try {
    const migration = await db.query("SELECT filename FROM schema_migrations WHERE filename IN ('031_progress_session_ordering.sql','032_playback_progress_claim_expiry.sql') ORDER BY filename");
    assert.deepEqual(migration.rows.map((row) => row.filename), ['031_progress_session_ordering.sql', '032_playback_progress_claim_expiry.sql'], '031/032 must be applied in test DB');

    const registered = await json('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: `playback${suffix}`, email, password: 'test-password-123' }) });
    const cookie = String(registered && ''); // registration always sets the HttpOnly cookie
    // Node fetch intentionally does not persist cookies; obtain it from a login response.
    const loginResponse = await fetch(`${appUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'test-password-123' }) });
    assert.equal(loginResponse.status, 200, 'KinoLike login in isolated app');
    const setCookie = loginResponse.headers.get('set-cookie') || '';
    const authCookie = setCookie.split(';')[0];
    assert.match(authCookie, /^token=/, 'KinoLike must issue an auth cookie');
    void cookie;
    const me = await json('/api/auth/me', { headers: { Cookie: authCookie } });
    userId = me.user.id;
    await db.query('UPDATE users SET jellyfin_enabled = TRUE WHERE id = $1', [userId]);
    await db.query(
      `INSERT INTO streaming_links (user_id,tmdb_id,media_type,title,poster,hash,stream_url)
       VALUES ($1,990001,'movie','KinoLike Test Movie','','e2e-movie-${suffix}','http://test.invalid/movie'),
              ($1,990002,'tv','KinoLike Test Series','','e2e-tv-${suffix}','http://test.invalid/tv')`, [userId]
    );

    const movie = await retry(() => json('/api/streaming/jellyfin/resolve/movie/990001', authed(authCookie)), 'movie was not indexed by isolated Jellyfin');
    const series = await retry(() => json('/api/streaming/jellyfin/resolve/tv/990002', authed(authCookie)), 'series was not indexed by isolated Jellyfin');
    assert.ok(movie.itemId && series.itemId && Array.isArray(series.episodes), 'Jellyfin resolve returns test media');
    const episode = (season, number) => series.episodes.find((item) => Number(item.season) === season && Number(item.episode) === number);
    assert.ok(episode(1, 1) && episode(2, 1) && episode(2, 2), 'isolated Jellyfin exposes all fixture episodes');

    const movieIntent = id('intent_'); const movieClient = id('moviecli_'); const movieDevice = id('moviedevice_');
    const playback = await appPost(`/api/streaming/jellyfin/playback/${movie.itemId}`, authCookie, {
      deviceId: movieDevice, clientSessionId: movieClient, playbackIntentId: movieIntent, playbackIntentSequence: 1,
      deviceProfile: profile, tmdbId: 990001, mediaType: 'movie', startTimeTicks: 0,
    });
    assert.match(playback.playSessionId, /^[a-zA-Z0-9-]+$/, 'real Jellyfin PlaybackInfo returns a PlaySessionId');
    assert.ok(playback.url.startsWith('/api/streaming/jellyfin/proxy?'), 'Jellyfin media stays behind KinoLike proxy');
    const proxy = await fetch(`${appUrl}${playback.url}`, { headers: { Cookie: authCookie, Range: 'bytes=0-1023' } });
    assert.ok(proxy.status === 200 || proxy.status === 206, `proxied real Jellyfin video returns ${proxy.status}`);
    assert.equal(proxy.headers.get('cache-control'), 'private, no-store', 'authenticated media must not enter a shared or cross-account HTTP cache');
    assert.ok((await proxy.arrayBuffer()).byteLength > 0, 'proxied real Jellyfin video has bytes');

    await appPost('/api/streaming/jellyfin/session/start', authCookie, { playSessionId: playback.playSessionId, clientSessionId: movieClient, position: 0, duration: 18, eventSequence: 1, eventId: `${playback.playSessionId}-start` });
    await appPost('/api/streaming/jellyfin/session/progress', authCookie, { playSessionId: playback.playSessionId, clientSessionId: movieClient, position: 7, duration: 18, eventSequence: 2, eventId: `${playback.playSessionId}-progress`, isPaused: true });
    await appPost('/api/streaming/jellyfin/session/stop', authCookie, { playSessionId: playback.playSessionId, clientSessionId: movieClient, position: 7, duration: 18, eventSequence: 3, eventId: `${playback.playSessionId}-pause-stop`, reason: 'page-leave' });
    const savedMovie = await json(`/api/streaming/jellyfin/progress/${movie.itemId}?tmdb_id=990001&media_type=movie`, authed(authCookie));
    assert.equal(savedMovie.position, 7, 'real Jellyfin lifecycle saves resume position');
    const jfToken = await jellyfinLogin();
    const jfMovie = await jellyfinItem(movie.itemId, jfToken);
    assert.equal(jfMovie.Id, movie.itemId, 'the resolved item is served by the real isolated Jellyfin instance');
    // Jellyfin 10.10 acknowledges server-originated /Sessions/Playing events,
    // but does not mutate UserData.PlaybackPositionTicks unless it also has a
    // connected Jellyfin client session. KinoLike's canonical per-user store
    // is therefore the asserted resume source above.

    const seriesClient = id('seriescli_'); const seriesDevice = id('seriesdevice_');
    for (const [season, number, seq] of [[1, 1, 1], [2, 1, 2], [2, 2, 3]]) {
      const selected = episode(season, number);
      const response = await appPost(`/api/streaming/jellyfin/playback/${selected.id}`, authCookie, {
        deviceId: seriesDevice, clientSessionId: seriesClient, playbackIntentId: id(`intent${season}${number}_`), playbackIntentSequence: seq,
        deviceProfile: profile, tmdbId: 990002, mediaType: 'tv', season, episode: number, startTimeTicks: 0,
      });
      await appPost('/api/streaming/jellyfin/session/start', authCookie, { playSessionId: response.playSessionId, clientSessionId: seriesClient, position: 0, duration: 12, eventSequence: 1, eventId: `${response.playSessionId}-start` });
      await appPost('/api/streaming/jellyfin/session/progress', authCookie, { playSessionId: response.playSessionId, clientSessionId: seriesClient, position: 3, duration: 12, eventSequence: 2, eventId: `${response.playSessionId}-progress` });
      const row = await db.query('SELECT season, episode, position_seconds FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=990002 AND media_type=\'tv\' AND season=$2 AND episode=$3', [userId, season, number]);
      assert.equal(Number(row.rows[0]?.position_seconds), 3, `S${season}E${number} uses its own canonical progress identity`);
    }

    const onlineId = 990099;
    const deviceA = id('sessionA_'); const deviceB = id('sessionB_');
    const claimA = await appPost('/api/streaming/progress/claim', authCookie, { tmdbId: onlineId, mediaType: 'movie', sessionId: deviceA, requestId: id('claimA_') });
    const writeA = { tmdbId: onlineId, mediaType: 'movie', sessionId: deviceA, claimToken: claimA.claimToken, baseRevision: 0, eventSequence: 1, eventId: id('eventA_'), position: 5, duration: 100, eventKind: 'progress' };
    await appPut('/api/streaming/progress', authCookie, writeA);
    const claimB = await appPost('/api/streaming/progress/claim', authCookie, { tmdbId: onlineId, mediaType: 'movie', sessionId: deviceB, requestId: id('claimB_') });
    await appPut('/api/streaming/progress', authCookie, { ...writeA, sessionId: deviceB, claimToken: claimB.claimToken, baseRevision: 1, eventSequence: 1, eventId: id('eventB_'), position: 9 });
    await appPut('/api/streaming/progress', authCookie, { ...writeA, baseRevision: 2, eventSequence: 2, eventId: id('lateA_'), position: 4 }, 409);
    const continued = await json('/api/streaming/progress/continue', authed(authCookie));
    assert.ok(continued.items.some((item) => item.tmdbId === onlineId && item.position === 9), 'Continue uses the active device position, not stale ownership');

    const replay = await appPost(`/api/streaming/jellyfin/playback/${movie.itemId}`, authCookie, {
      deviceId: movieDevice, clientSessionId: movieClient, playbackIntentId: id('replay_'), playbackIntentSequence: 2,
      deviceProfile: profile, tmdbId: 990001, mediaType: 'movie', startTimeTicks: 0,
    });
    assert.ok(replay.playSessionId, 'completed movie can be opened again with a new explicit intent');
    await appPost('/api/streaming/jellyfin/session/start', authCookie, { playSessionId: replay.playSessionId, clientSessionId: movieClient, position: 0, duration: 18, eventSequence: 1, eventId: `${replay.playSessionId}-start` });
    await appPost('/api/streaming/jellyfin/session/stop', authCookie, { playSessionId: replay.playSessionId, clientSessionId: movieClient, position: 18, duration: 18, eventSequence: 2, eventId: `${replay.playSessionId}-ended`, reason: 'ended' });

    console.log('✓ real playback E2E: migrations 031/032, Jellyfin PlaybackInfo/proxy/events/resume, series transitions, ownership handoff and Continue API');
  } finally {
    if (userId) await db.query('DELETE FROM users WHERE id=$1', [userId]).catch(() => {});
    await db.end();
  }
})().catch((error) => { console.error(`real playback E2E failed: ${error.stack || error.message}`); process.exitCode = 1; });
