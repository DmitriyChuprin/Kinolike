import { expect, test, type Page } from '@playwright/test';

const user = { id: 1, username: 'viewer', email: 'viewer@example.test', is_admin: false, jellyfin_enabled: true, preferred_streaming_source: 'phantom' };
const movie = { id: 11, tmdb_id: 550, media_type: 'movie', status: 'want_to_watch', added_at: '2026-01-02T10:00:00Z', details: { id: 550, title: 'Звёздная дорога', release_date: '2024-01-01', poster_path: '/space.jpg', vote_average: 7.5 } };
const series = { id: 12, tmdb_id: 1399, media_type: 'tv', status: 'want_to_watch', added_at: '2026-01-03T10:00:00Z', details: { id: 1399, name: 'Северный берег', first_air_date: '2023-01-01', poster_path: '/north.jpg', vote_average: 8.4 } };
const older = { id: 13, tmdb_id: 551, media_type: 'movie', status: 'want_to_watch', added_at: '2025-12-01T10:00:00Z', details: { id: 551, title: 'Тихий дом', release_date: '2022-01-01', poster_path: '/house.jpg', vote_average: 9.2 } };
const watched = { ...movie, id: 21, status: 'watched', rating: 9, watched_at: '2026-01-04T10:00:00Z', notes: 'Хороший фильм' };

function artwork(path: string) {
  const color = path.includes('north') ? '#506575' : path.includes('house') ? '#726553' : '#675570';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="700"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${color}"/><stop offset="1" stop-color="#16191f"/></linearGradient></defs><rect width="480" height="700" fill="url(#g)"/><circle cx="320" cy="230" r="100" fill="#e4bd9d" opacity=".6"/><path d="M0 700Q120 390 260 490T480 430V700Z" fill="#181e28"/></svg>`;
}

async function mock(page: Page, options: { empty?: boolean; failOnce?: boolean } = {}) {
  let want = options.empty ? [] : [movie, series, older];
  let seen = options.empty ? [] : [watched];
  let reads = 0;
  const mutations: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    const body = request.postData() ? request.postDataJSON() as Record<string, unknown> : undefined;
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: artwork(url.searchParams.get('path') || '') });
    if (path === '/api/auth/me') return json({ user });
    if (path === '/api/streaming/progress/continue') return json({ items: [{ tmdbId: 1399, mediaType: 'tv', season: 2, episode: 3, position: 900, duration: 3600, source: 'jellyfin' }] });
    if (path === '/api/lists' && request.method() === 'GET') {
      reads += 1;
      if (options.failOnce && reads === 1) return json({ error: 'Список недоступен' }, 503);
      return json({ items: want });
    }
    if (path === '/api/watched' && request.method() === 'GET') return json({ items: seen });
    if (path === '/api/lists' && request.method() === 'POST') {
      mutations.push({ method: 'POST', path, body });
      const item = { ...movie, id: 99, tmdb_id: Number(body?.tmdb_id), media_type: body?.media_type, status: body?.status };
      want = [...want, item];
      return json({ item });
    }
    if (path.startsWith('/api/lists/') && request.method() === 'DELETE') {
      mutations.push({ method: 'DELETE', path });
      const id = Number(path.split('/').pop());
      want = want.filter(item => item.id !== id);
      seen = seen.filter(item => item.id !== id);
      return json({ message: 'Удалено' });
    }
    if (path.startsWith('/api/lists/') && request.method() === 'PUT') {
      mutations.push({ method: 'PUT', path, body });
      const id = Number(path.split('/').pop());
      const item = want.find(row => row.id === id);
      if (item) { want = want.filter(row => row.id !== id); seen = [...seen, { ...item, status: 'watched' }]; }
      return json({ item: { ...item, ...body } });
    }
    if (path.startsWith('/api/lists/item/')) return json({ item: null });
    if (path === '/api/tmdb/movie/550') return json({ id: 550, title: movie.details.title, release_date: movie.details.release_date, poster_path: movie.details.poster_path, vote_average: 7.5, genres: [] });
    if (path.endsWith('/similar')) return json({ results: [] });
    if (path.startsWith('/api/streaming/link/')) return json({ link: null });
    return json({});
  });
  return { mutations, getWant: () => want };
}

test('desktop lists render progress, sorting, filters and screenshots', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'dark'));
  await mock(page);
  await page.goto('/want');
  const cards = page.locator('.lists-grid .movie-card h3');
  await expect(cards).toHaveText(['Северный берег', 'Звёздная дорога', 'Тихий дом']);
  await expect(page.getByRole('progressbar', { name: /Северный берег/ })).toHaveAttribute('aria-valuenow', '25');
  await expect(page.getByText('2 сезон · 3 серия · 25% просмотрено')).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/lists-netflix-want-desktop.png', fullPage: true, animations: 'disabled' });
  await page.getByLabel('Сортировка').selectOption('rating');
  await expect(cards).toHaveText(['Тихий дом', 'Северный берег', 'Звёздная дорога']);
  await page.getByLabel('Сортировка').selectOption('title');
  await expect(cards).toHaveText(['Звёздная дорога', 'Северный берег', 'Тихий дом']);
  await page.getByRole('group', { name: 'Тип контента' }).getByRole('button', { name: 'Сериалы' }).click();
  await expect(cards).toHaveText(['Северный берег']);
  await page.getByRole('group', { name: 'Тип контента' }).getByRole('button', { name: 'Все' }).click();
  await page.getByRole('textbox', { name: 'Поиск в списке' }).fill('Тихий');
  await expect(cards).toHaveText(['Тихий дом']);
  await page.getByRole('textbox', { name: 'Поиск в списке' }).fill('');
  await page.getByRole('textbox', { name: 'Год выпуска' }).fill('2024');
  await expect(cards).toHaveText(['Звёздная дорога']);
});

test('watched page keeps rating, review, removal and reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'dark'));
  const data = await mock(page);
  await page.goto('/watched');
  await expect(page.locator('.lists-grid .movie-card')).toHaveCount(1);
  await expect(page.getByText('★ 9/10')).toBeVisible();
  await page.getByText('Заметка / отзыв').click();
  await expect(page.getByText('Хороший фильм')).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/lists-netflix-watched-desktop.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Удалить Звёздная дорога из списка' }).click();
  await expect(page.getByRole('dialog', { name: 'Удалить из списка?' })).toBeVisible();
  expect(data.mutations).toHaveLength(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Пока ничего не просмотрено' })).toBeVisible();
  expect(data.mutations).toEqual([{ method: 'DELETE', path: '/api/lists/21' }]);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Пока ничего не просмотрено' })).toBeVisible();
});

test('want list removal confirms, survives refresh, and status update uses existing API', async ({ page }) => {
  const data = await mock(page);
  await page.goto('/want');
  await page.getByRole('button', { name: 'Удалить Тихий дом из списка' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Отмена' }).click();
  expect(data.mutations).toHaveLength(0);
  await page.getByRole('button', { name: 'Удалить Тихий дом из списка' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.locator('.lists-grid .movie-card h3').filter({ hasText: 'Тихий дом' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.lists-grid .movie-card h3').filter({ hasText: 'Тихий дом' })).toHaveCount(0);
  expect(data.getWant().some(item => item.id === 13)).toBe(false);
  await page.locator('.list-card-wrap').filter({ hasText: 'Звёздная дорога' }).getByRole('button', { name: 'Просмотрено' }).click();
  await expect(page.locator('.lists-grid .movie-card h3').filter({ hasText: 'Звёздная дорога' })).toHaveCount(0);
  expect(data.mutations.find(item => item.method === 'PUT')).toMatchObject({ path: '/api/lists/11', body: { status: 'watched' } });
});

test('empty, filtered empty, loading error and retry are usable', async ({ page }) => {
  await mock(page, { empty: true, failOnce: true });
  await page.goto('/want');
  await expect(page.getByRole('heading', { name: 'Не удалось загрузить список' })).toBeVisible();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('heading', { name: 'Список пока пуст' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Поиск в списке' }).fill('несуществующий');
  await expect(page.getByRole('heading', { name: 'Совпадений не найдено' })).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(page.getByRole('heading', { name: 'Список пока пуст' })).toBeVisible();
});

for (const route of ['/want', '/watched'] as const) {
  test(`${route} works at 320px in light theme`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'light'));
    await mock(page);
    await page.goto(route);
    await expect(page.locator('.lists-grid .movie-card').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `docs/screenshots/lists-netflix-${route === '/want' ? 'want' : 'watched'}-mobile.png`, fullPage: true, animations: 'disabled' });
  });
}

test('adding from a title reaches the want list with the same item', async ({ page }) => {
  const data = await mock(page, { empty: true });
  await page.goto('/movie/550');
  await page.getByRole('button', { name: 'В избранное' }).click();
  await expect.poll(() => data.mutations.length).toBe(1);
  expect(data.mutations[0]).toMatchObject({ method: 'POST', body: { tmdb_id: 550, media_type: 'movie', status: 'want_to_watch' } });
  await page.goto('/want');
  await expect(page.locator('.lists-grid .movie-card h3')).toHaveText('Звёздная дорога');
});
