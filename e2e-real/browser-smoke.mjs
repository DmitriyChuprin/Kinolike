import { chromium } from 'playwright';
import { Pool } from 'pg';
import { mkdir } from 'node:fs/promises';
import console from 'node:console';
import process from 'node:process';

const db = new Pool({ host: '127.0.0.1', port: 55433, database: 'kinolike_playback_e2e', user: 'kinolike_e2e', password: 'kinolike_e2e_only' });
const stamp = Date.now();
const email = `browser-e2e-smoke-${stamp}@example.test`;
let browser;
let userId;

try {
  const movie = { id: 990001, title: 'KinoLike Test Movie', original_title: 'KinoLike Test Movie', release_date: '2024-01-01', runtime: 18, vote_average: 8, vote_count: 1, genres: [], overview: 'Synthetic legal test video.', credits: { cast: [] }, external_ids: {} };
  await db.query(`INSERT INTO media_metadata (tmdb_id,media_type,data,locale,fetched_at)
    VALUES (990001,'movie',$1::jsonb,'ru-RU',CURRENT_TIMESTAMP)
    ON CONFLICT (tmdb_id,media_type) DO UPDATE SET data=EXCLUDED.data,locale=EXCLUDED.locale,fetched_at=CURRENT_TIMESTAMP`, [JSON.stringify(movie)]);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.on('console', message => console.log(`[browser:${message.type()}] ${message.text()}`));
  await page.goto('http://localhost:53001/register');
  await page.getByPlaceholder('Имя пользователя').fill(`smoke${stamp}`);
  await page.getByPlaceholder('Email').fill(email);
  await page.getByPlaceholder('Пароль').fill('test-password-123');
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.getByText(`smoke${stamp}`).first().waitFor({ timeout: 15_000 });
  userId = Number((await db.query('SELECT id FROM users WHERE email=$1', [email])).rows[0].id);
  await db.query('UPDATE users SET jellyfin_enabled=TRUE WHERE id=$1', [userId]);
  await db.query(`INSERT INTO streaming_links (user_id,tmdb_id,media_type,title,poster,hash,stream_url)
    VALUES ($1,990001,'movie','KinoLike Test Movie','',$2,'http://test.invalid/movie')`, [userId, `browser-smoke-${stamp}`]);
  console.log('checkpoint: authenticated');
  await page.goto('http://localhost:53001/movie/990001');
  await page.getByRole('heading', { name: 'KinoLike Test Movie' }).waitFor({ timeout: 15_000 });
  console.log('checkpoint: detail-open');
  await page.getByRole('button', { name: 'Проверить в Jellyfin' }).click();
  await page.getByText('Фильм найден').waitFor({ timeout: 15_000 });
  console.log('checkpoint: jellyfin-resolved');
  const playback = page.waitForResponse(response => response.url().includes('/api/streaming/jellyfin/playback/') && response.status() === 200, { timeout: 20_000 });
  await page.locator('.jellyfin-watch').click();
  await playback;
  await page.getByRole('dialog', { name: /Просмотр: KinoLike Test Movie/ }).waitFor({ timeout: 20_000 });
  await page.locator('.jellyfin-playback-debug').getByText('Режим: HLS').waitFor({ timeout: 20_000 });
  const video = page.locator('.jellyfin-player-dialog video');
  await video.waitFor({ state: 'attached', timeout: 10_000 });
  console.log(`checkpoint: artplayer-hls video-readyState=${await video.evaluate(element => element.readyState)}`);
  console.log('✓ browser smoke: real auth, detail UI, Jellyfin PlaybackInfo and Artplayer HLS dialog');
} catch (error) {
  await mkdir('test-results/real-playback', { recursive: true });
  if (browser) {
    const pages = browser.contexts().flatMap(context => context.pages());
    await pages[0]?.screenshot({ path: 'test-results/real-playback/browser-smoke-failure.png', fullPage: true }).catch(() => {});
  }
  console.error(`browser smoke failed: ${error.stack || error.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (userId) await db.query('DELETE FROM users WHERE id=$1', [userId]).catch(() => {});
  await db.end();
}
