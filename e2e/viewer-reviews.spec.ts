import { expect, test, type Page, type Route } from '@playwright/test';

const movie = { id: 550, title: 'Пределы ночи', release_date: '2024-05-11', overview: 'История о выборе и доверии.', poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', vote_average: 8.4, genres: [{ name: 'Драма' }], credits: { cast: [], crew: [] }, similar: { results: [] } };
const series = { id: 1399, name: 'Северная линия', first_air_date: '2023-02-03', overview: 'История северного города.', poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', vote_average: 8.1, genres: [{ name: 'Детектив' }], credits: { cast: [], crew: [] }, similar: { results: [] } };
const review = (sourceId: string, content = `Текст ${sourceId}`, originalUrl = `https://www.themoviedb.org/review/${sourceId}`) => ({ sourceId, author: `Автор ${sourceId}`, createdAt: '2024-01-02T00:00:00Z', rating: sourceId === 'a' ? 8 : null, content, originalUrl, spoiler: sourceId === 'a' ? true : null });
const reviewPage = (page: number, ids: string[], totalPages = 1) => ({ source: 'tmdb', language: 'en-US', page, totalPages, totalResults: 4, reviews: ids.map(id => review(id)) });
type ReviewHandler = (route: Route, path: string, url: URL) => Promise<void>;

async function setup(page: Page, options: { enabled?: boolean; reviews?: ReviewHandler; watched?: boolean } = {}) {
  const calls: string[] = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()); const path = url.pathname;
    calls.push(`${path}${url.search}`);
    const json = (value: unknown, status = 200, headers?: Record<string, string>) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/auth/me') return json({ user: { id: 1, username: 'viewer', email: 'viewer@example.test', jellyfin_enabled: true } });
    if (path === '/api/tmdb/reviews-feed/status') return json({ enabled: options.enabled ?? true });
    if (path.endsWith('/reviews')) {
      if (options.reviews) return options.reviews(route, path, url);
      return json(reviewPage(Number(url.searchParams.get('page') || 1), ['a', 'b']));
    }
    if (path === '/api/tmdb/movie/550' || path === '/api/tmdb/movie/551') return json({ ...movie, id: path.endsWith('551') ? 551 : 550 });
    if (path === '/api/tmdb/tv/1399') return json(series);
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="#25313d"/><circle cx="850" cy="260" r="220" fill="#715258"/></svg>' });
    if (path.startsWith('/api/lists/item/')) return json({ item: options.watched ? { id: 10, tmdb_id: 550, media_type: 'movie', status: 'watched', details: movie, user_rating: 8 } : null });
    if (path === '/api/streaming/progress/continue') return json({ items: [] });
    if (path.startsWith('/api/streaming/link/')) return json({ link: null });
    if (path.endsWith('/similar')) return json({ results: [] });
    return json({});
  });
  return calls;
}

test('movie: hidden text, safe links, page dedupe and independent personal controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await setup(page, { watched: true, reviews: async (route, _path, url) => {
    const number = Number(url.searchParams.get('page') || 1);
    const ids = number === 1 ? ['a', 'b'] : number === 2 ? ['a', 'b'] : ['c'];
    const reviews = ids.map(id => id === 'b' ? review(id, '<script>alert(1)</script>', 'https://www.themoviedb.org.evil.test/review/b') : review(id));
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...reviewPage(number, ids, 3), reviews }) });
  } });
  await page.goto('/movie/550');
  const section = page.getByRole('region', { name: 'Отзывы зрителей' });
  await expect(section).toBeVisible();
  await expect(page.getByRole('button', { name: 'Смотреть', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ваша оценка и отзыв' })).toBeVisible();
  await expect(section.locator('.viewer-review-card')).toHaveCount(2);
  await expect(section.getByText('Текст a')).toHaveCount(0);
  await page.screenshot({ path: 'docs/screenshots/kl16-reviews-desktop.png', fullPage: true, animations: 'disabled' });
  await section.getByRole('button', { name: 'Показать отзыв' }).first().click();
  await expect(section.getByText('Текст a')).toBeVisible();
  await section.getByRole('button', { name: 'Скрыть отзыв' }).click();
  await expect(section.getByText('Текст a')).toHaveCount(0);
  await expect(section.getByRole('link', { name: /Оригинал/ })).toHaveCount(1);
  await section.getByRole('button', { name: 'Загрузить ещё' }).click();
  await expect(section.locator('.viewer-review-card')).toHaveCount(2);
  await section.getByRole('button', { name: 'Загрузить ещё' }).click();
  await expect(section.locator('.viewer-review-card')).toHaveCount(3);
  await expect(section.getByText('Все отзывы загружены')).toBeVisible();
  expect(calls.filter(call => call.includes('/reviews?'))).toHaveLength(3);
  expect(calls.filter(call => call.includes('/reviews?')).slice(1).every(call => call.includes('language=en-US'))).toBe(true);
  await section.getByRole('button', { name: 'Показать отзыв' }).nth(1).click();
  await expect(section.getByText('<script>alert(1)</script>')).toBeVisible();
  expect(await section.locator('script').count()).toBe(0);
});

test('series: mobile grid and attribution', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, { reviews: async (route, _path, url) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(reviewPage(Number(url.searchParams.get('page') || 1), ['a'])) }) });
  await page.goto('/tv/1399');
  const section = page.getByRole('region', { name: 'Отзывы зрителей' });
  await expect(section.locator('.viewer-review-card')).toHaveCount(1);
  expect(await section.locator('.viewer-reviews-grid').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(1);
  await expect(section.getByRole('link', { name: 'TMDB', exact: true })).toHaveAttribute('href', 'https://www.themoviedb.org');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'docs/screenshots/kl16-reviews-mobile.png', fullPage: true, animations: 'disabled' });
});

test('slow and failed review requests leave playback and personal rating usable', async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let count = 0;
  await setup(page, { watched: true, reviews: async route => {
    count += 1;
    if (count === 1) { await delayed; return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Сервис отзывов недоступен' }) }); }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(reviewPage(1, [], 1)) });
  } });
  await page.goto('/movie/550');
  const section = page.getByRole('region', { name: 'Отзывы зрителей' });
  await expect(section.getByRole('status', { name: 'Загружаем отзывы' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Смотреть', exact: true })).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Ваша оценка и отзыв' })).toBeVisible();
  release();
  await expect(section.getByRole('alert')).toContainText('Сервис отзывов недоступен');
  await section.getByRole('button', { name: 'Повторить' }).click();
  await expect(section.getByText('Отзывов пока нет.')).toBeVisible();
});

test('rapid load-more clicks make one request for the same page', async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let secondPageRequests = 0;
  await setup(page, { reviews: async (route, _path, url) => {
    const number = Number(url.searchParams.get('page') || 1);
    if (number === 2) { secondPageRequests += 1; await delayed; }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(reviewPage(number, [number === 1 ? 'a' : 'b'], 2)) });
  } });
  await page.goto('/movie/550');
  const section = page.getByRole('region', { name: 'Отзывы зрителей' });
  const more = section.locator('.viewer-reviews-more');
  await more.click();
  await more.dispatchEvent('click');
  await more.dispatchEvent('click');
  expect(secondPageRequests).toBe(1);
  release();
  await expect(section.locator('.viewer-review-card')).toHaveCount(2);
});

test('disabled flag leaves no review section or external review request', async ({ page }) => {
  const calls = await setup(page, { enabled: false });
  await page.goto('/movie/550');
  await expect(page.getByRole('heading', { name: 'О фильме' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Отзывы зрителей' })).toHaveCount(0);
  expect(calls.filter(call => call.includes('/reviews?'))).toHaveLength(0);
});

test('429 respects Retry-After, then retries; stale response cannot enter the next title', async ({ page }) => {
  let count = 0;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await setup(page, { reviews: async (route, path) => {
    count += 1;
    if (count === 1) return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, contentType: 'application/json', body: JSON.stringify({ error: 'rate limited' }) });
    if (path.includes('/movie/550/')) { await delayed; return route.fulfill({ contentType: 'application/json', body: JSON.stringify(reviewPage(1, ['old'])) }).catch(() => undefined); }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(reviewPage(1, ['new'])) });
  } });
  await page.goto('/movie/550');
  const section = page.getByRole('region', { name: 'Отзывы зрителей' });
  await expect(section.getByRole('alert')).toContainText('TMDB ограничил');
  await expect(section.getByRole('button', { name: 'Повторить' })).toBeDisabled();
  await expect(section.getByRole('button', { name: 'Повторить' })).toBeEnabled({ timeout: 2500 });
  await section.getByRole('button', { name: 'Повторить' }).click();
  await page.goto('/tv/1399');
  release();
  const next = page.getByRole('region', { name: 'Отзывы зрителей' });
  await expect(next.getByText('Автор new')).toBeVisible();
  await expect(next.getByText('Автор old')).toHaveCount(0);
});
