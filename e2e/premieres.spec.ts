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
    if (path === '/api/home/featured') return json({ results: [], viewerId: user.id });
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

test('home requests each premiere section once after authentication and defers player code', async ({ page }) => {
  const premiereRequests: string[] = [];
  const playerChunks: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/home/premieres/')) premiereRequests.push(path);
    if (/\/assets\/(?:hls|artplayer|PhantomPlayer|JellyfinPlayer)-/.test(path)) playerChunks.push(path);
  });
  await mock(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Новые фильмы' })).toBeVisible();
  await expect.poll(() => premiereRequests.length).toBe(4);
  await page.waitForTimeout(150);
  expect(new Set(premiereRequests).size).toBe(4);
  expect(playerChunks).toEqual([]);
});

async function mockPersistedWatchlist(page: Page, options: { delayFirstList?: boolean; failAdd?: boolean; failRemove?: boolean } = {}) {
  let saved = false;
  let listReads = 0;
  let listResponses = 0;
  let releaseFirstList = () => {};
  const firstListGate = new Promise<void>(resolve => { releaseFirstList = resolve; });
  const item = { id: 91, tmdb_id: future.id, media_type: 'movie', status: 'want_to_watch', added_at: '2026-11-25T10:00:00Z', details: future };
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: image });
    if (path === '/api/auth/me') return json({ user });
    if (path === '/api/home/premieres/upcoming') return json({ items: [future] });
    if (path.startsWith('/api/home/premieres/')) return json({ items: [] });
    if (path === '/api/lists' && method === 'GET') {
      const snapshot = saved;
      listReads += 1;
      if (options.delayFirstList && listReads === 1) await firstListGate;
      await json({ items: snapshot ? [item] : [], statusCounts: {} });
      listResponses += 1;
      return;
    }
    if (path === '/api/lists' && method === 'POST') {
      if (options.failAdd) return json({ error: 'Save failed' }, 500);
      saved = true;
      return json({ item });
    }
    if (path === '/api/lists/91' && method === 'DELETE') {
      if (options.failRemove) return json({ error: 'Delete failed' }, 500);
      saved = false;
      return json({ message: 'Removed' });
    }
    if (path === '/api/streaming/progress/continue') return json({ items: [] });
    return json({});
  });
  return { releaseFirstList, get reads() { return listReads; }, get responses() { return listResponses; }, get saved() { return saved; } };
}

test('watchlist state survives reload, navigation, and removal across carousel and calendar', async ({ page }) => {
  const store = await mockPersistedWatchlist(page);
  await page.goto('/premieres');
  const row = page.getByRole('region', { name: 'Скоро выйдут' });
  const calendar = page.getByRole('region', { name: 'Календарь премьер' });
  await row.getByRole('button', { name: 'Добавить' }).click();
  await expect(row.getByRole('button', { name: 'В списке' })).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'В списке' })).toBeVisible();
  await page.reload();
  await expect(row.getByRole('button', { name: 'В списке' })).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'В списке' })).toBeVisible();
  await page.goto('/want');
  await expect(page.getByRole('heading', { name: 'Хочу посмотреть' })).toBeVisible();
  await page.getByRole('button', { name: 'Удалить Будущая премьера из списка' }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByText('Список пока пуст')).toBeVisible();
  await page.goto('/premieres');
  await expect(row.getByRole('button', { name: 'Добавить' })).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'Добавить' })).toBeVisible();
  expect(store.saved).toBe(false);
});

test('a stale list response cannot undo optimistic add in either view', async ({ page }) => {
  const store = await mockPersistedWatchlist(page, { delayFirstList: true });
  await page.goto('/premieres');
  await expect.poll(() => store.reads).toBe(1);
  const row = page.getByRole('region', { name: 'Скоро выйдут' });
  const calendar = page.getByRole('region', { name: 'Календарь премьер' });
  await row.getByRole('button', { name: 'Добавить' }).click();
  await expect(row.getByRole('button', { name: 'В списке' })).toBeVisible();
  store.releaseFirstList();
  await expect.poll(() => store.responses).toBe(1);
  await expect(row.getByRole('button', { name: 'В списке' })).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'В списке' })).toBeVisible();
});

test('failed add rolls back both views', async ({ page }) => {
  let alertSeen = false;
  page.on('dialog', dialog => { alertSeen = true; void dialog.accept(); });
  await mockPersistedWatchlist(page, { failAdd: true });
  await page.goto('/premieres');
  const row = page.getByRole('region', { name: 'Скоро выйдут' });
  const calendar = page.getByRole('region', { name: 'Календарь премьер' });
  await row.getByRole('button', { name: 'Добавить' }).click();
  await expect.poll(() => alertSeen).toBe(true);
  await expect(row.getByRole('button', { name: 'Добавить' })).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'Добавить' })).toBeVisible();
});

test('failed removal leaves the title in the persisted list', async ({ page }) => {
  const store = await mockPersistedWatchlist(page, { failRemove: true });
  await page.goto('/premieres');
  const row = page.getByRole('region', { name: 'Скоро выйдут' });
  await row.getByRole('button', { name: 'Добавить' }).click();
  await page.goto('/want');
  await page.getByRole('button', { name: 'Удалить Будущая премьера из списка' }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByRole('alert').getByText('Delete failed')).toBeVisible();
  expect(store.saved).toBe(true);
  await page.goto('/premieres');
  await expect(row.getByRole('button', { name: 'В списке' })).toBeVisible();
});
