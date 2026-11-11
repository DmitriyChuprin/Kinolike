import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import crypto from 'node:crypto';

const database = {
  host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 55433),
  database: process.env.PGDATABASE || 'kinolike_playback_e2e', user: process.env.PGUSER || 'kinolike_e2e', password: process.env.PGPASSWORD || 'kinolike_e2e_only',
};
const movieId = 990001;
const seriesId = 990002;
// This must equal the title indexed by the isolated Jellyfin fixture.
const movieTitle = 'KinoLike Test Movie (2024)';
const seriesTitle = 'KinoLike Test Series';
let pool: Pool;

function unique(prefix: string) { return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }

async function seedMetadata() {
  const movie = { id: movieId, title: movieTitle, original_title: movieTitle, release_date: '2024-01-01', runtime: 10, vote_average: 8, vote_count: 1, genres: [], overview: 'Synthetic legal test video.', credits: { cast: [] }, external_ids: {} };
  const series = { id: seriesId, name: seriesTitle, original_name: seriesTitle, first_air_date: '2024-01-01', number_of_seasons: 2, number_of_episodes: 5, vote_average: 8, vote_count: 1, genres: [], overview: 'Synthetic legal test series.', credits: { cast: [] }, external_ids: {} };
  for (const [id, type, data] of [[movieId, 'movie', movie], [seriesId, 'tv', series]] as const) {
    await pool.query(`INSERT INTO media_metadata (tmdb_id, media_type, data, locale, fetched_at)
      VALUES ($1,$2,$3::jsonb,'ru-RU',CURRENT_TIMESTAMP)
      ON CONFLICT (tmdb_id, media_type) DO UPDATE SET data=EXCLUDED.data, locale=EXCLUDED.locale, fetched_at=CURRENT_TIMESTAMP`, [id, type, JSON.stringify(data)]);
  }
}

function cacheHash(params: Record<string, unknown>) {
  const sorted = Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  return crypto.createHash('md5').update(JSON.stringify(sorted)).digest('hex');
}

async function seedHomeFixtures() {
  const list = { page: 1, results: [{ id: movieId, title: movieTitle, original_title: movieTitle, release_date: '2024-01-01', vote_average: 8, vote_count: 1, genre_ids: [], overview: 'Synthetic legal test video.' }], total_pages: 1, total_results: 1 };
  for (const [endpoint, params] of [['/trending/movie/week', { language: 'ru-RU' }], ['/movie/popular', { language: 'ru-RU', page: 1 }]] as const) {
    await pool.query(`INSERT INTO tmdb_cache (endpoint, params_hash, response, expires_at)
      VALUES ($1,$2,$3::jsonb,'9999-12-31') ON CONFLICT (endpoint, params_hash)
      DO UPDATE SET response=EXCLUDED.response, expires_at=EXCLUDED.expires_at`, [endpoint, cacheHash(params), JSON.stringify(list)]);
  }
}

async function register(page: Page, email: string) {
  await page.goto('/register');
  await page.getByPlaceholder('Имя пользователя').fill(`browser${Math.random().toString(36).slice(2, 8)}`);
  await page.getByPlaceholder('Email').fill(email);
  await page.getByPlaceholder('Пароль').fill('test-password-123');
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/browser/i).first()).toBeVisible();
  const userResult = await pool.query('SELECT id FROM users WHERE email=$1', [email]);
  const userId = Number(userResult.rows[0]?.id);
  expect(userId).toBeGreaterThan(0);
  await pool.query('UPDATE users SET jellyfin_enabled=TRUE WHERE id=$1', [userId]);
  await pool.query(`INSERT INTO streaming_links (user_id,tmdb_id,media_type,title,poster,hash,stream_url)
    VALUES ($1,$2,'movie',$3,'',$4,'http://test.invalid/movie'),($1,$5,'tv','KinoLike Test Series','',$6,'http://test.invalid/tv')`, [userId, movieId, movieTitle, unique('movie'), seriesId, unique('tv')]);
  return userId;
}

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByPlaceholder('Email').fill(email);
  await page.getByPlaceholder('Пароль').fill('test-password-123');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function openMoviePlayer(page: Page) {
  await page.goto(`/movie/${movieId}`);
  await expect(page.getByRole('heading', { name: movieTitle })).toBeVisible();
  await page.getByRole('button', { name: 'Проверить в Jellyfin' }).click();
  await expect(page.getByText('Фильм найден')).toBeVisible();
  const playback = page.waitForResponse(response => response.url().includes('/api/streaming/jellyfin/playback/') && response.status() === 200);
  await page.locator('.jellyfin-watch').click();
  await playback;
  await expect(page.getByRole('dialog', { name: `Просмотр: ${movieTitle}`, exact: true })).toBeVisible();
  const video = page.locator('.jellyfin-player-dialog video');
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  return video;
}

async function savePosition(page: Page, seconds: number) {
  const video = page.locator('.jellyfin-player-dialog video');
  await video.evaluate(async (element, value) => { element.currentTime = value; await element.play(); }, seconds);
  await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(seconds);
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('dialog', { name: /Просмотр:/ })).toBeHidden();
}

async function selectOptionByText(select: ReturnType<Page['locator']>, text: string) {
  const option = select.locator('option').filter({ hasText: text }).first();
  await expect(option).toHaveCount(1);
  const value = await option.getAttribute('value');
  expect(value).toBeTruthy();
  await select.selectOption(value!);
}

async function selectSeason(select: ReturnType<Page['locator']>, season: number) {
  const options = await select.locator('option').evaluateAll((items) => items.map((item) => ({ value: item.getAttribute('value') || '', text: item.textContent || '' })));
  const target = options.find((option) => new RegExp(`(?:season|сезон)\\s*${season}\\b`, 'i').test(option.text));
  expect(target, `Jellyfin season ${season} must be present`).toBeTruthy();
  await select.selectOption(target!.value);
}

async function openSeriesEpisode(page: Page, season: number, episode: number) {
  await page.goto(`/tv/${seriesId}`);
  await expect(page.getByRole('heading', { name: seriesTitle })).toBeVisible();
  const jellyfin = page.locator('.jellyfin-availability').filter({ hasText: 'JELLYFIN' });
  await jellyfin.getByRole('button', { name: 'Проверить в Jellyfin' }).click();
  await expect(jellyfin.getByText('Сериал найден')).toBeVisible({ timeout: 15_000 });
  const seasonSelect = jellyfin.locator('select').nth(0);
  await selectSeason(seasonSelect, season);
  const episodeSelect = jellyfin.locator('select').nth(1);
  await selectOptionByText(episodeSelect, `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`);
  const playback = page.waitForResponse(response => response.url().includes('/api/streaming/jellyfin/playback/') && response.status() === 200);
  await jellyfin.locator('.jellyfin-watch').click();
  await playback;
  await expect(page.getByRole('dialog', { name: `Просмотр: ${seriesTitle}`, exact: true })).toBeVisible();
  const video = page.locator('.jellyfin-player-dialog video');
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  if (await video.evaluate(element => element.paused)) await video.click({ position: { x: 20, y: 20 } });
  return video;
}

async function waitForEpisode(page: Page, season: number, episode: number) {
  await expect(page.locator('.jellyfin-player-title')).toContainText(`Сезон ${season}, серия ${episode}`, { timeout: 35_000 });
  const video = page.locator('.jellyfin-player-dialog video');
  await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  return video;
}

async function sessionRows(userId: number) {
  return (await pool.query(`SELECT play_session_id,jellyfin_item_id,season,episode,playback_intent_id,playback_intent_sequence,
    progress_grant_active,registration_order,state,last_event_sequence
    FROM jellyfin_playback_sessions WHERE user_id=$1 AND tmdb_id=$2 AND media_type='tv' ORDER BY registration_order`, [userId, seriesId])).rows;
}

function currentEpisodeSession(rows: Record<string, unknown>[], season: number, episode: number) {
  const candidates = rows.filter(row => Number(row.season) === season && Number(row.episode) === episode);
  // A genuine PlaybackInfo retry can create a replacement PlaySessionId for
  // the same intent. The grant-bearing session is the authoritative one;
  // otherwise use the newest registration for diagnostics.
  return candidates.find(row => row.progress_grant_active) || candidates.at(-1);
}

async function assertEpisodeProgress(userId: number, season: number, episode: number) {
  const result = await pool.query(`SELECT season,episode,position_seconds,completed_at,ownership_revision,active_session_id
    FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type='tv' AND season=$3 AND episode=$4`, [userId, seriesId, season, episode]);
  expect(result.rows).toHaveLength(1);
  return result.rows[0];
}

async function movieProgress(userId: number) {
  const result = await pool.query(`SELECT position_seconds,duration_seconds,completed_at,ownership_revision,revision,active_session_id
    FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type='movie' AND season=0 AND episode=0`, [userId, movieId]);
  expect(result.rows).toHaveLength(1);
  return result.rows[0];
}

async function movieSessions(userId: number) {
  return (await pool.query(`SELECT play_session_id,client_session_id,state,last_event_sequence,progress_grant_active,
    playback_intent_id,playback_intent_sequence,registration_order
    FROM jellyfin_playback_sessions WHERE user_id=$1 AND tmdb_id=$2 AND media_type='movie' ORDER BY registration_order`, [userId, movieId])).rows;
}

async function currentMovieSession(userId: number) {
  await expect.poll(async () => (await movieSessions(userId)).filter(row => row.state === 'playing').length, { timeout: 15_000 }).toBeGreaterThan(0);
  const rows = await movieSessions(userId);
  return rows.filter(row => row.state === 'playing').at(-1)!;
}

test.beforeAll(async () => {
  if (database.database !== 'kinolike_playback_e2e' || database.user !== 'kinolike_e2e') throw new Error('Refusing to run browser E2E outside isolated playback database');
  pool = new Pool(database);
  await seedMetadata();
  await seedHomeFixtures();
});
test.afterAll(async () => {
  await pool.query("DELETE FROM users WHERE email LIKE 'browser-e2e-%@example.test'");
  await pool.end();
});
test('real browser: authorization and Jellyfin HLS playback through Artplayer', async ({ page }) => {
  const email = `browser-e2e-${Date.now()}@example.test`;
  await register(page, email);
  const video = await openMoviePlayer(page);
  await expect(page.locator('.jellyfin-playback-debug')).toContainText('Режим: HLS');
  const decodingErrors: string[] = [];
  page.on('console', message => {
    if (message.type() === 'error' || /decode|media error|video error/i.test(message.text())) decodingErrors.push(message.text());
  });
  const initialTime = await video.evaluate(element => element.currentTime);
  // Playback normally starts from the explicit "Смотреть" click. If Chromium
  // still considers that gesture consumed, use the real Artplayer video click
  // (rather than programmatically faking currentTime) to resume it.
  if (await video.evaluate(element => element.paused)) await video.click({ position: { x: 20, y: 20 } });
  await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(initialTime + 0.5);
  expect(await video.evaluate(element => element.error === null)).toBe(true);
  expect(decodingErrors).toEqual([]);
  await savePosition(page, 4);
  await page.reload();
  const restored = await openMoviePlayer(page);
  await expect.poll(() => restored.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  const position = await restored.evaluate(element => element.currentTime);
  expect(position).toBeLessThanOrEqual(7);
});
test('real browser: two profiles transfer ownership; stale player cannot overwrite position', async ({ browser }) => {
  const email = `browser-e2e-${Date.now()}@example.test`;
  const first = await browser.newContext(); const second = await browser.newContext();
  const pageA = await first.newPage(); const userId = await register(pageA, email);
  await login(await second.newPage(), email);
  const pageB = second.pages()[0];
  await openMoviePlayer(pageA); await savePosition(pageA, 4);
  await openMoviePlayer(pageB); await savePosition(pageB, 8);
  const afterB = await pool.query('SELECT position_seconds FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type=\'movie\'', [userId, movieId]);
  const expected = Number(afterB.rows[0].position_seconds);
  // The first session was superseded. Triggering its stale lifecycle must not change canonical progress.
  await pageA.reload();
  const afterStale = await pool.query('SELECT position_seconds FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type=\'movie\'', [userId, movieId]);
  expect(Number(afterStale.rows[0].position_seconds)).toBe(expected);
  await first.close(); await second.close();
});

test('real browser: Continue Watching opens the saved Jellyfin movie at its position', async ({ page }) => {
  const email = `browser-e2e-${Date.now()}@example.test`;
  const lifecycle: Array<{ path: string; status: number; body: unknown }> = [];
  page.on('response', response => {
    if (/\/api\/streaming\/jellyfin\/playback\/(start|progress|stop)/.test(response.url())) {
      void response.json().then(body => lifecycle.push({ path: new URL(response.url()).pathname, status: response.status(), body })).catch(() => {});
    }
  });
  const userId = await register(page, email);
  await openMoviePlayer(page);
  await savePosition(page, 6);
  await expect.poll(async () => Number((await pool.query('SELECT COUNT(*)::int AS count FROM jellyfin_watch_positions WHERE user_id=$1', [userId])).rows[0].count)).toBeGreaterThan(0);
  console.log('continue diagnostics', JSON.stringify({ lifecycle, jellyfin: (await pool.query('SELECT user_id,jellyfin_item_id,tmdb_id,media_type,position_seconds,duration_seconds,canonical_revision,updated_at FROM jellyfin_watch_positions WHERE user_id=$1', [userId])).rows, canonical: (await pool.query('SELECT user_id,tmdb_id,media_type,season,episode,position_seconds,duration_seconds,completed_at,revision,updated_at FROM phantom_watch_positions WHERE user_id=$1', [userId])).rows }));
  console.log('continue response', await (await page.request.get('/api/streaming/progress/continue')).text());
  await page.goto('/');
  const continueSection = page.getByRole('region', { name: 'Продолжить просмотр' });
  const continueCard = continueSection.getByRole('button', { name: `Продолжить: ${movieTitle}`, exact: true });
  await expect(continueCard).toBeVisible({ timeout: 15_000 });
  await continueCard.click();
  await expect(page).toHaveURL(new RegExp(`/movie/${movieId}$`));
  // Continue Watching has already selected Jellyfin as the source and opened
  // its player.  Re-running the source-selection flow would attempt to click
  // through the active modal and does not represent a user action.
  await expect(page.getByRole('dialog', { name: `Просмотр: ${movieTitle}`, exact: true })).toBeVisible();
  const resumed = page.locator('.jellyfin-player-dialog video');
  await expect(resumed).toBeVisible();
  await expect.poll(() => resumed.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => resumed.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
});

test('real browser: Jellyfin auto-next changes S01E01 to S01E02 with separate progress and intent', async ({ page }) => {
  test.setTimeout(70_000);
  const email = `browser-e2e-${Date.now()}@example.test`;
  const userId = await register(page, email);
  const first = await openSeriesEpisode(page, 1, 1);
  await expect.poll(() => first.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);

  const second = await waitForEpisode(page, 1, 2);
  await expect.poll(() => second.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.25);
  // Native seeking is followed by a real user click on Artplayer's video. It
  // produces the player pause lifecycle event and keeps the short fixture
  // from ending again while its progress is checked.
  await second.evaluate((element) => { element.currentTime = 1; });
  await expect.poll(() => second.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  await second.click({ position: { x: 20, y: 20 } });
  await expect.poll(() => second.evaluate(element => element.paused), { timeout: 5_000 }).toBe(true);

  await expect.poll(async () => Number((await assertEpisodeProgress(userId, 1, 2)).position_seconds), { timeout: 15_000 }).toBeGreaterThan(0);
  const rows = await sessionRows(userId);
  const firstSession = currentEpisodeSession(rows, 1, 1);
  const secondSession = currentEpisodeSession(rows, 1, 2);
  expect(firstSession?.jellyfin_item_id).toBeTruthy();
  expect(secondSession?.jellyfin_item_id).toBeTruthy();
  expect(secondSession?.jellyfin_item_id).not.toBe(firstSession?.jellyfin_item_id);
  expect(secondSession?.playback_intent_id).not.toBe(firstSession?.playback_intent_id);
  expect(Number(secondSession?.playback_intent_sequence)).toBeGreaterThan(Number(firstSession?.playback_intent_sequence));
  expect(firstSession?.state).toBe('stopped');
  expect(secondSession?.progress_grant_active).toBe(true);
  const firstProgress = await assertEpisodeProgress(userId, 1, 1);
  const currentProgress = await assertEpisodeProgress(userId, 1, 2);
  expect(firstProgress.completed_at).toBeTruthy();
  expect(Number(currentProgress.position_seconds)).toBeGreaterThan(0);
  console.log('series S01E01→S01E02', JSON.stringify({ first: firstSession, second: secondSession }));
});

test('real browser: Jellyfin auto-next changes S01E10 to S02E01 without cross-episode ownership', async ({ page }) => {
  test.setTimeout(70_000);
  const email = `browser-e2e-${Date.now()}@example.test`;
  const userId = await register(page, email);
  const first = await openSeriesEpisode(page, 1, 10);
  await expect.poll(() => first.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);

  const second = await waitForEpisode(page, 2, 1);
  await expect.poll(() => second.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.25);
  await second.evaluate((element) => { element.currentTime = 1; });
  await second.click({ position: { x: 20, y: 20 } });
  await expect.poll(() => second.evaluate(element => element.paused), { timeout: 5_000 }).toBe(true);
  await expect.poll(async () => Number((await assertEpisodeProgress(userId, 2, 1)).position_seconds), { timeout: 15_000 }).toBeGreaterThan(0);

  const firstProgress = await assertEpisodeProgress(userId, 1, 10);
  const secondProgress = await assertEpisodeProgress(userId, 2, 1);
  expect(firstProgress.completed_at).toBeTruthy();
  expect(Number(secondProgress.position_seconds)).toBeGreaterThan(0);
  expect(firstProgress.active_session_id).not.toBe(secondProgress.active_session_id);
  const rows = await sessionRows(userId);
  const firstSession = currentEpisodeSession(rows, 1, 10);
  const secondSession = currentEpisodeSession(rows, 2, 1);
  expect(firstSession?.state).toBe('stopped');
  expect(secondSession?.progress_grant_active).toBe(true);
  expect(secondSession?.playback_intent_id).not.toBe(firstSession?.playback_intent_id);
  expect(Number(secondSession?.playback_intent_sequence)).toBeGreaterThan(Number(firstSession?.playback_intent_sequence));
  const claims = await pool.query(`SELECT season,episode,session_id,ownership_revision FROM playback_progress_claims
    WHERE user_id=$1 AND tmdb_id=$2 AND media_type='tv' AND (season,episode) IN ((1,10),(2,1)) ORDER BY season,episode`, [userId, seriesId]);
  for (const [season, episode] of [[1, 10], [2, 1]]) {
    const episodeClaims = claims.rows.filter(row => Number(row.season) === season && Number(row.episode) === episode);
    expect(episodeClaims.length).toBeGreaterThan(0);
    // Retry PlaybackInfo may replace a PlaySessionId, but must retain the
    // existing ownership generation for this explicit playback intent.
    expect(new Set(episodeClaims.map(row => String(row.ownership_revision))).size).toBe(1);
  }
  console.log('series S01E10→S02E01', JSON.stringify({ first: firstSession, second: secondSession, claims: claims.rows }));
});

test('real browser: Jellyfin completion removes Continue, replay starts at zero and stale lifecycle cannot revive it', async ({ page }) => {
  test.setTimeout(90_000);
  const email = `browser-e2e-${Date.now()}@example.test`;
  const userId = await register(page, email);
  const video = await openMoviePlayer(page);
  await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);
  const original = await currentMovieSession(userId);

  // This is the actual five-plus-second HLS fixture's natural end event; no
  // progress is written directly to PostgreSQL.
  // Completion is observed via the real STOP persisted by the backend. The
  // player may destroy its native video element immediately after `ended`.
  await expect.poll(async () => Boolean((await movieProgress(userId)).completed_at), { timeout: 15_000 }).toBe(true);
  const completed = await movieProgress(userId);
  expect(Number(completed.position_seconds)).toBe(0);
  await page.goto('/');
  const continueSection = page.getByRole('region', { name: 'Продолжить просмотр' });
  await expect(continueSection.getByRole('button', { name: `Продолжить: ${movieTitle}`, exact: true })).toHaveCount(0);

  // Delivering lifecycle requests from the ended owner after completion must
  // not resurrect the canonical movie progress or its Continue card.
  const staleSequence = Number(original.last_event_sequence) + 10;
  const staleProgress = await page.request.post('/api/streaming/jellyfin/session/progress', { data: {
    playSessionId: original.play_session_id, clientSessionId: original.client_session_id,
    position: 6, duration: 10, isPaused: false, eventSequence: staleSequence, eventId: `${original.play_session_id}:${staleSequence}`,
  } });
  expect(staleProgress.status()).toBe(404);
  const staleStop = await page.request.post('/api/streaming/jellyfin/session/stop', { data: {
    playSessionId: original.play_session_id, clientSessionId: original.client_session_id,
    position: 6, duration: 10, reason: 'player-close', eventSequence: staleSequence + 1, eventId: `${original.play_session_id}:${staleSequence + 1}`,
  } });
  expect(staleStop.status()).toBe(200);
  expect(await movieProgress(userId)).toMatchObject({ completed_at: completed.completed_at, position_seconds: 0, ownership_revision: completed.ownership_revision });

  const replay = await openMoviePlayer(page);
  await expect.poll(() => replay.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeLessThan(3);
  const replaySession = await currentMovieSession(userId);
  const replayProgress = await movieProgress(userId);
  expect(Number(replayProgress.ownership_revision)).toBe(Number(completed.ownership_revision) + 1);
  expect(replaySession.playback_intent_id).not.toBe(original.playback_intent_id);

  await replay.evaluate((element) => { element.currentTime = 6; });
  await expect.poll(() => replay.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(6);
  await replay.click({ position: { x: 20, y: 20 } });
  await expect.poll(() => replay.evaluate(element => element.paused), { timeout: 5_000 }).toBe(true);
  await expect.poll(async () => Number((await movieProgress(userId)).position_seconds), { timeout: 15_000 }).toBeGreaterThan(5);
  const resumed = await movieProgress(userId);
  expect(resumed.completed_at).toBeNull();

  // The older owner remains unable to overwrite the new generation.
  const lateStop = await page.request.post('/api/streaming/jellyfin/session/stop', { data: {
    playSessionId: original.play_session_id, clientSessionId: original.client_session_id,
    position: 1, duration: 10, reason: 'player-close', eventSequence: staleSequence + 2, eventId: `${original.play_session_id}:${staleSequence + 2}`,
  } });
  expect(lateStop.status()).toBe(200);
  const afterLateStop = await movieProgress(userId);
  expect(afterLateStop).toMatchObject({ ownership_revision: resumed.ownership_revision, active_session_id: replaySession.play_session_id, completed_at: null });
  expect(Number(afterLateStop.position_seconds)).toBeGreaterThanOrEqual(Number(resumed.position_seconds));
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('dialog', { name: /Просмотр:/ })).toBeHidden();
  await page.goto('/');
  await expect(continueSection.getByRole('button', { name: `Продолжить: ${movieTitle}`, exact: true })).toBeVisible({ timeout: 15_000 });
  console.log('movie completion/replay', JSON.stringify({ completed, replay: await movieProgress(userId), original, replaySession }));
});

test('real browser: Jellyfin STOP network failure and timeout do not leave the player UI blocked', async ({ page }) => {
  test.setTimeout(70_000);
  const email = `browser-e2e-${Date.now()}@example.test`;
  await register(page, email);
  await openMoviePlayer(page);
  const stopUrl = '**/api/streaming/jellyfin/session/stop';
  const pageErrors: Error[] = [];
  page.on('pageerror', error => pageErrors.push(error));

  await page.route(stopUrl, route => route.abort('failed'));
  const networkCloseStarted = Date.now();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('dialog', { name: /Просмотр:/ })).toBeHidden({ timeout: 5_000 });
  expect(Date.now() - networkCloseStarted).toBeLessThan(5_000);
  await page.unroute(stopUrl);

  await openMoviePlayer(page);
  await page.route(stopUrl, async route => {
    // Deliberately leave the transport unanswered longer than the client-side
    // request timeout; no backend response is substituted.
    await new Promise(resolve => setTimeout(resolve, 25_000));
    await route.abort('failed').catch(() => {});
  });
  const timeoutCloseStarted = Date.now();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('dialog', { name: /Просмотр:/ })).toBeHidden({ timeout: 25_000 });
  const elapsed = Date.now() - timeoutCloseStarted;
  expect(elapsed).toBeGreaterThanOrEqual(19_000);
  expect(elapsed).toBeLessThan(25_000);
  expect(pageErrors).toEqual([]);
  console.log('Jellyfin STOP failure/timeout', JSON.stringify({ networkCloseMs: networkCloseStarted, timeoutCloseMs: elapsed }));
});
