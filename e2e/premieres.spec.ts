import { expect, test, type Page } from '@playwright/test';

const user = { id: 11, username: 'premiere-user', email: 'premiere@example.test', is_admin: false, jellyfin_enabled: false, preferred_streaming_source: 'phantom' };
const movie = { id: 1001, media_type: 'movie', title: 'Новый фильм', release_date: '2026-11-20', poster_path: '/movie.jpg', vote_average: 7.8, _premiere_country: 'foreign', _premiere_source: 'kino' };
const series = { id: 1002, media_type: 'tv', name: 'Новый сериал', first_air_date: '2026-11-21', poster_path: '/series.jpg', vote_average: 8.1, _premiere_country: 'foreign', _premiere_source: 'kino' };
const russian = { id: 1003, media_type: 'movie', title: 'Российская премьера', release_date: '2026-11-22', poster_path: '/russian.jpg', vote_average: 7.5, _premiere_country: 'ru', _premiere_source: 'kino' };
const future = { id: 1004, media_type: 'movie', title: 'Будущая премьера', release_date: '2026-12-11', poster_path: '/future.jpg', vote_average: 0, _premiere_country: 'foreign', _premiere_source: 'kino' };
const futureSeries = { id: 1005, media_type: 'tv', name: 'Будущий сериал', first_air_date: '2026-12-11', poster_path: '/future-tv.jpg', vote_average: 0, _premiere_country: 'ru', _premiere_source: 'kino' };
const collection: Record<string, unknown[]> = { movies: [movie, russian], series: [series], russian: [russian], upcoming: [future, futureSeries] };
const image = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560"><rect width="400" height="560" fill="#232d3d"/><path d="M0 400L400 180V560H0" fill="#93504b"/></svg>';

async function mock(page: Page, unavailable: string[] = []) {
  const added: { tmdb_id: number; media_type: string; status: string }[] = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: image });
    if (path === '/api/auth/me') return json({ user });
    if (path.startsWith('/api/home/premieres/')) {
      const section = path.split('/').at(-1)!;
      return unavailable.includes(section) ? json({ error: 'unavailable' }, 503) : json({ items: collection[section] || [] });
    }
    if (path === '/api/lists' && route.request().method() === 'POST') {
      const data = route.request().postDataJSON();
      added.push(data);
      return json({ item: { id: 1, ...data } }, 201);
    }
    if (path === '/api/lists') return json({ items: [] });
    if (path === '/api/home/featured') return json({ results: [] });
    if (path === '/api/tmdb/trending/movie/week' || path === '/api/tmdb/movie/popular') return json({ error: 'unavailable' }, 503);
    if (path === '/api/tmdb/trending/tv/week' || path === '/api/tmdb/movie/now_playing' || path === '/api/tmdb/movie/top_rated' || path === '/api/tmdb/movie/upcoming') return json({ results: [] });
    if (path === '/api/home/new-episodes' || path === '/api/streaming/progress/continue') return json({ items: [] });
    if (path === '/api/recommendations') return json({ recommendations: [] });
    if (path === '/api/trending/streaming') return json({ items: [] });
    return json({});
  });
  return added;
}

test('premiere page shows movies, series, Russian releases, calendar and watchlist action on desktop and mobile', async ({ page }) => {
  const added = await mock(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/premieres');
  await expect(page.getByRole('heading', { name: 'Новинки и премьеры' })).toBeVisible();
  for (const title of ['Новые фильмы', 'Новые сериалы', 'Российские новинки', 'Скоро выйдут', 'Календарь премьер']) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  await expect(page.getByText('11 декабря 2026 г.').first()).toBeVisible();
  await page.screenshot({ path: 'screenshots/kl-11-premieres-desktop.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('region', { name: 'Скоро выйдут' }).getByRole('button', { name: /Добавить/ }).first().click();
  expect(added).toEqual([{ tmdb_id: 1004, media_type: 'movie', status: 'want_to_watch' }]);
  await expect(page.getByRole('region', { name: 'Скоро выйдут' }).getByRole('button', { name: /В списке/ }).first()).toBeVisible();
  await page.getByRole('combobox', { name: 'Тип контента' }).selectOption('tv');
  await expect(page.getByRole('heading', { name: 'Новые фильмы' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Новые сериалы' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Тип контента' }).selectOption('all');
  await page.getByRole('combobox', { name: 'Страна' }).selectOption('ru');
  await expect(page.getByRole('heading', { name: 'Российские новинки' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Скоро выйдут' }).getByRole('link', { name: /Будущий сериал/ })).toBeVisible();
  await page.getByRole('combobox', { name: 'Страна' }).selectOption('all');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await page.locator('.premiere-upcoming-row .movie-card').first().boundingBox())?.width).toBeGreaterThan(190);
  await page.screenshot({ path: 'screenshots/kl-11-premieres-mobile.png', fullPage: true, animations: 'disabled' });
});

test('a failed premiere section disappears without hiding independent sections or the home page', async ({ page }) => {
  await mock(page, ['movies', 'upcoming']);
  await page.goto('/premieres');
  await expect(page.getByRole('heading', { name: 'Новые сериалы' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Российские новинки' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Новые фильмы' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Календарь премьер' })).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Новые сериалы' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Российские новинки' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Новые фильмы' })).toHaveCount(0);
});

test('both providers unavailable yield one usable empty state with retry', async ({ page }) => {
  await mock(page, ['movies', 'series', 'russian', 'upcoming']);
  await page.goto('/premieres');
  await expect(page.getByRole('status').getByText('Сейчас нет доступных подборок по выбранным фильтрам.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Повторить загрузку' })).toBeVisible();
});

test('home uses compact premiere carousels with links to the full page', async ({ page }) => {
  await mock(page);
  await page.goto('/');
  for (const title of ['Новые фильмы', 'Новые сериалы', 'Российские новинки', 'Скоро выйдут']) {
    const row = page.getByRole('region', { name: title, exact: true });
    await expect(row).toBeVisible();
    await expect(row.getByRole('link', { name: 'Смотреть все' })).toHaveAttribute('href', '/premieres');
  }
  await expect(page.getByRole('region', { name: 'Скоро выйдут', exact: true }).getByText('11 декабря 2026 г.').first()).toBeVisible();
});
