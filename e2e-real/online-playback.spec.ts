import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import crypto from 'node:crypto';

const database = {
  host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 55433),
  database: process.env.PGDATABASE || 'kinolike_playback_e2e', user: process.env.PGUSER || 'kinolike_e2e', password: process.env.PGPASSWORD || 'kinolike_e2e_only',
};
const movieId = 990001; const seriesId = 990002;
const movieTitle = 'KinoLike Test Movie (2024)'; const seriesTitle = 'KinoLike Test Series';
let pool: Pool;

function cacheHash(params: Record<string, unknown>) { return crypto.createHash('md5').update(JSON.stringify(Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))))).digest('hex'); }
async function seedMetadata() {
  const movie = { id: movieId, title: movieTitle, original_title: movieTitle, release_date: '2024-01-01', runtime: 10, vote_average: 8, vote_count: 1, genres: [], overview: 'Synthetic legal HLS video.', credits: { cast: [] }, external_ids: {} };
  const series = { id: seriesId, name: seriesTitle, original_name: seriesTitle, first_air_date: '2024-01-01', number_of_seasons: 2, number_of_episodes: 5, vote_average: 8, vote_count: 1, genres: [], overview: 'Synthetic legal HLS series.', credits: { cast: [] }, external_ids: {} };
  for (const [id, type, data] of [[movieId, 'movie', movie], [seriesId, 'tv', series]] as const) await pool.query(`INSERT INTO media_metadata (tmdb_id,media_type,data,locale,fetched_at) VALUES ($1,$2,$3::jsonb,'ru-RU',CURRENT_TIMESTAMP) ON CONFLICT (tmdb_id,media_type) DO UPDATE SET data=EXCLUDED.data,locale=EXCLUDED.locale,fetched_at=CURRENT_TIMESTAMP`, [id, type, JSON.stringify(data)]);
  const list = { page: 1, results: [{ id: movieId, title: movieTitle, original_title: movieTitle, release_date: '2024-01-01', vote_average: 8, vote_count: 1, genre_ids: [], overview: movie.overview }], total_pages: 1, total_results: 1 };
  for (const [endpoint, params] of [['/trending/movie/week', { language: 'ru-RU' }], ['/movie/popular', { language: 'ru-RU', page: 1 }]] as const) await pool.query(`INSERT INTO tmdb_cache (endpoint,params_hash,response,expires_at) VALUES ($1,$2,$3::jsonb,'9999-12-31') ON CONFLICT (endpoint,params_hash) DO UPDATE SET response=EXCLUDED.response,expires_at=EXCLUDED.expires_at`, [endpoint, cacheHash(params), JSON.stringify(list)]);
}
async function register(page: Page, email: string) {
  await page.goto('/register');
  await page.getByPlaceholder('Имя пользователя').fill(`online${Math.random().toString(36).slice(2, 8)}`);
  await page.getByPlaceholder('Email').fill(email); await page.getByPlaceholder('Пароль').fill('test-password-123');
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click(); await expect(page).toHaveURL(/\/$/);
  const row = await pool.query('SELECT id FROM users WHERE email=$1', [email]); return Number(row.rows[0].id);
}
async function login(page: Page, email: string) {
  await page.goto('/login'); await page.getByPlaceholder('Email').fill(email); await page.getByPlaceholder('Пароль').fill('test-password-123');
  await page.getByRole('button', { name: 'Войти' }).click(); await expect(page).toHaveURL(/\/$/);
}
function online(page: Page) { return page.locator('.jellyfin-availability').filter({ hasText: 'ОНЛАЙН' }); }
async function openOnlineMovie(page: Page) {
  await page.goto(`/movie/${movieId}`); await expect(page.getByRole('heading', { name: movieTitle })).toBeVisible();
  const panel = online(page); await panel.getByRole('button', { name: 'Проверить онлайн' }).click(); await expect(panel.getByText('Фильм найден')).toBeVisible();
  const playback = page.waitForResponse(response => response.url().includes('/api/streaming/phantom/playback') && response.status() === 200);
  await panel.getByRole('button', { name: 'Смотреть онлайн' }).click(); await playback;
  await expect(page.getByRole('dialog', { name: `Онлайн-просмотр: ${movieTitle}`, exact: true })).toBeVisible();
  const video = page.locator('.jellyfin-player-dialog video'); await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  if (await video.evaluate(element => element.paused)) await video.click({ position: { x: 20, y: 20 } });
  return video;
}
async function openOnlineEpisode(page: Page) {
  await page.goto(`/tv/${seriesId}`); await expect(page.getByRole('heading', { name: seriesTitle })).toBeVisible();
  const panel = online(page); await panel.getByRole('button', { name: 'Проверить онлайн' }).click(); await expect(panel.getByText('Сериал найден')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Смотреть онлайн' })).toBeEnabled(); await panel.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect(page.getByRole('dialog', { name: `Онлайн-просмотр: ${seriesTitle}`, exact: true })).toBeVisible();
  const video = page.locator('.jellyfin-player-dialog video'); await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2); return video;
}
async function openJellyfinMovie(page: Page) {
  await page.goto(`/movie/${movieId}`); const panel = page.locator('.jellyfin-availability').filter({ hasText: 'JELLYFIN' }); await panel.getByRole('button', { name: 'Проверить в Jellyfin' }).click(); await expect(panel.getByText('Фильм найден')).toBeVisible();
  await panel.getByRole('button', { name: 'Смотреть' }).click(); await expect(page.getByRole('dialog', { name: `Просмотр: ${movieTitle}`, exact: true })).toBeVisible(); const video = page.locator('.jellyfin-player-dialog video'); await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2); return video;
}
async function position(userId: number, id = movieId, season = 0, episode = 0) {
  const result = await pool.query(`SELECT position_seconds,duration_seconds,completed_at,ownership_revision,active_session_id FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type=$3 AND season=$4 AND episode=$5`, [userId, id, id === movieId ? 'movie' : 'tv', season, episode]);
  expect(result.rows).toHaveLength(1); return result.rows[0];
}
async function close(page: Page) { await page.getByRole('button', { name: 'Закрыть' }).click(); await expect(page.getByRole('dialog', { name: /Просмотр:/ })).toBeHidden(); }

test.beforeAll(async () => { if (database.database !== 'kinolike_playback_e2e' || database.user !== 'kinolike_e2e') throw new Error('Refusing browser E2E outside isolated playback DB'); pool = new Pool(database); await seedMetadata(); });
test.afterAll(async () => { await pool.query("DELETE FROM users WHERE email LIKE 'online-e2e-%@example.test'"); await pool.end(); });

test('real browser: Phantom HLS saves, resumes, appears once in Continue and keeps the source', async ({ page }) => {
  test.setTimeout(70_000); const email = `online-e2e-${Date.now()}@example.test`; const userId = await register(page, email);
  const video = await openOnlineMovie(page); await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);
  // Phantom intentionally does not create a Continue entry at <=5 seconds.
  await video.evaluate(element => { element.currentTime = 6; }); await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(6);
  await video.click({ position: { x: 20, y: 20 } }); await expect.poll(() => video.evaluate(element => element.paused), { timeout: 5_000 }).toBe(true); await close(page);
  await expect.poll(async () => Number((await position(userId)).position_seconds), { timeout: 15_000 }).toBeGreaterThan(5);
  const saved = await position(userId); expect(saved.completed_at).toBeNull();
  const continued = await page.request.get('/api/streaming/progress/continue'); const body = await continued.json();
  expect(body.items.filter((item: { tmdbId: number }) => item.tmdbId === movieId)).toHaveLength(1); expect(body.items.find((item: { tmdbId: number }) => item.tmdbId === movieId).source).toBe('phantom');
  await page.goto('/'); const card = page.getByRole('region', { name: 'Продолжить просмотр' }).getByRole('button', { name: `Продолжить: ${movieTitle}`, exact: true }); await expect(card).toBeVisible(); await card.click();
  await expect(page).toHaveURL(new RegExp(`/movie/${movieId}$`)); await expect(page.getByRole('dialog', { name: `Онлайн-просмотр: ${movieTitle}`, exact: true })).toBeVisible();
  const resumed = page.locator('.jellyfin-player-dialog video'); await expect.poll(() => resumed.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThanOrEqual(5);
  console.log('Phantom Continue', JSON.stringify({ saved, resumed: await resumed.evaluate(element => element.currentTime) }));
});

test('real browser: VideoHUB HLS is selected and plays through KinoLike proxy', async ({ page }) => {
  test.setTimeout(50_000); const email = `online-e2e-${Date.now()}@example.test`; const userId = await register(page, email); await pool.query("UPDATE users SET preferred_streaming_source='videohub' WHERE id=$1", [userId]);
  const video = await openOnlineMovie(page); await expect(page.getByRole('dialog', { name: `Онлайн-просмотр: ${movieTitle}`, exact: true })).toContainText('VIDEOHUB'); await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5); expect(await video.evaluate(element => element.error === null)).toBe(true); await close(page);
});

test('real browser: Phantom ownership handoff rejects a stale browser close', async ({ browser }) => {
  test.setTimeout(70_000); const email = `online-e2e-${Date.now()}@example.test`; const first = await browser.newContext(); const second = await browser.newContext(); const pageA = await first.newPage(); const userId = await register(pageA, email); const pageB = await second.newPage(); await login(pageB, email);
  const a = await openOnlineMovie(pageA); await expect.poll(() => a.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);
  const b = await openOnlineMovie(pageB); await b.evaluate(element => { element.currentTime = 6; }); await expect.poll(() => b.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(6); await b.click({ position: { x: 20, y: 20 } }); await expect.poll(() => b.evaluate(element => element.paused), { timeout: 5_000 }).toBe(true); await close(pageB);
  await expect.poll(async () => Number((await position(userId)).position_seconds), { timeout: 15_000 }).toBeGreaterThan(5); const current = await position(userId); await close(pageA); await expect.poll(async () => position(userId), { timeout: 10_000 }).toMatchObject({ active_session_id: current.active_session_id }); const after = await position(userId);
  expect(Number(after.position_seconds)).toBeGreaterThanOrEqual(Number(current.position_seconds)); await first.close(); await second.close();
});

test('real browser: Phantom series selection switches to the exact next episode and creates an independent claim', async ({ page }) => {
  test.setTimeout(55_000); const email = `online-e2e-${Date.now()}@example.test`; const userId = await register(page, email); const first = await openOnlineEpisode(page);
  await expect.poll(() => first.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.25);
  await page.getByRole('button', { name: 'Следующая серия' }).click();
  await expect(page.locator('.jellyfin-current-episode')).toContainText('Сезон 1, серия 2', { timeout: 15_000 }); const second = page.locator('.jellyfin-player-dialog video'); await expect.poll(() => second.evaluate(element => element.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => Number((await pool.query(`SELECT COUNT(*)::int AS count FROM playback_progress_claims WHERE user_id=$1 AND tmdb_id=$2 AND media_type='tv' AND season=1 AND episode=2`, [userId, seriesId])).rows[0].count), { timeout: 15_000 }).toBeGreaterThan(0);
  const wrong = await pool.query(`SELECT COUNT(*)::int AS count FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type='tv' AND season=1 AND episode=1 AND active_session_id=(SELECT active_session_id FROM phantom_watch_positions WHERE user_id=$1 AND tmdb_id=$2 AND media_type='tv' AND season=1 AND episode=2)`, [userId, seriesId]); expect(Number(wrong.rows[0].count)).toBe(0); await close(page);
});

test('real browser: Phantom natural completion is excluded from Continue', async ({ page }) => {
  test.setTimeout(55_000); const email = `online-e2e-${Date.now()}@example.test`; const userId = await register(page, email); const video = await openOnlineMovie(page); await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);
  await expect.poll(async () => Boolean((await position(userId)).completed_at), { timeout: 20_000 }).toBe(true); const completed = await position(userId); expect(Number(completed.position_seconds)).toBe(0);
  await page.goto('/'); await expect(page.getByRole('region', { name: 'Продолжить просмотр' }).getByRole('button', { name: `Продолжить: ${movieTitle}`, exact: true })).toHaveCount(0);
});

test('real browser: combined Continue deduplicates a Jellyfin and newer Phantom position for one user', async ({ page }) => {
  test.setTimeout(70_000); const email = `online-e2e-${Date.now()}@example.test`; const userId = await register(page, email); await pool.query('UPDATE users SET jellyfin_enabled=TRUE WHERE id=$1', [userId]);
  const jellyfin = await openJellyfinMovie(page); await jellyfin.evaluate(element => { element.currentTime = 6; }); await expect.poll(() => jellyfin.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(6); await jellyfin.click({ position: { x: 20, y: 20 } }); await close(page);
  const phantom = await openOnlineMovie(page); await phantom.evaluate(element => { element.currentTime = 7; }); await expect.poll(() => phantom.evaluate(element => element.currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(7); await phantom.click({ position: { x: 20, y: 20 } }); await close(page);
  const response = await page.request.get('/api/streaming/progress/continue'); const body = await response.json(); const movies = body.items.filter((item: { tmdbId: number; mediaType: string }) => item.tmdbId === movieId && item.mediaType === 'movie'); expect(movies).toHaveLength(1); expect(movies[0].source).toBe('phantom'); expect(Number(movies[0].position)).toBeGreaterThan(6);
});
