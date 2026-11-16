import { expect, test, type Page } from '@playwright/test';

const user = { id: 1, username: 'viewer', email: 'viewer@example.test', is_admin: false, jellyfin_enabled: false };
const movie = { tmdb_id: 550, media_type: 'movie', recommendation_id: 701, title: 'Город после дождя', release_date: '2022-04-11', poster_path: '/movie.jpg', vote_average: 8.1, reason: 'Совпадает настроение и указан режиссёр.', score: 0.91 };
const series = { tmdb_id: 720, media_type: 'tv', recommendation_id: 702, name: 'Северный ветер', first_air_date: '2024-03-02', poster_path: '/series.jpg', vote_average: 7.7, reason: 'Научная фантастика после 2020 года.', score: 0.87 };
const matches = { query: 'Фильмы Гая Ричи', recommendations: [movie, series], filters: ['Режиссёр: Гай Ричи', 'После 2020 года'] };

function art(path: string) {
  const base = path.includes('series') ? '#425a73' : '#81564a';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" viewBox="0 0 500 750"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${base}"/><stop offset="1" stop-color="#171a20"/></linearGradient></defs><rect width="500" height="750" fill="url(#g)"/><circle cx="265" cy="230" r="68" fill="#cba795"/><path d="M65 750Q112 470 264 455Q407 473 472 750Z" fill="#242934"/></svg>`;
}

async function mock(page: Page, onAsk: (query: string) => Promise<{ query: string; recommendations: unknown[]; filters: string[] }> | { query: string; recommendations: unknown[]; filters: string[] } = async () => matches, feedback?: (body: Record<string, unknown>) => void) {
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: art(url.searchParams.get('path') || '') });
    if (path === '/api/auth/me') return json({ user });
    if (path === '/api/recommendations' && request.method() === 'GET') return json({ recommendations: [movie, series] });
    if (path === '/api/recommendations/collections') return json({ collections: [{ key: 'cinema', title: 'Кино на вечер', items: [movie] }] });
    if (path === '/api/recommendations/ask') return json(await onAsk(request.postDataJSON().query));
    if (path === '/api/recommendations/more') return json({ ...matches, recommendations: [movie] });
    if (path === '/api/recommendations/feedback') { feedback?.(request.postDataJSON()); return json({ feedback: { id: 1 } }, 201); }
    if (path.startsWith('/api/lists/item/')) return json({ item: null });
    if (path.startsWith('/api/streaming/link/')) return json({ link: null });
    if (path === '/api/streaming/progress/continue') return json({ items: [] });
    return json({});
  });
}

for (const [name, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]] as const) {
  test(`${name} recommendations show real API fields, reasons and filters`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'dark'));
    const queries: string[] = [];
    await mock(page, query => { queries.push(query); return matches; });
    await page.goto('/recommendations');
    await expect(page.locator('.recommendations-results .movie-card')).toHaveCount(2);
    await page.getByRole('button', { name: 'Фильмы Гая Ричи' }).click();
    const input = page.getByRole('textbox', { name: 'Запрос для AI-подбора' });
    await expect(input).toHaveValue('Фильмы Гая Ричи');
    expect(queries).toHaveLength(0);
    await page.getByRole('button', { name: 'Подобрать' }).click();
    await expect(page.getByLabel('Условия запроса')).toContainText('Режиссёр: Гай Ричи');
    await expect(page.locator('.recommendations-results .movie-card')).toHaveCount(2);
    expect(queries).toEqual(['Фильмы Гая Ричи']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `docs/screenshots/recommendations-netflix-${name}.png`, fullPage: true, animations: 'disabled' });
    await page.getByRole('button', { name: 'Сериалы', exact: true }).click();
    await expect(page.locator('.recommendations-results .movie-card')).toHaveCount(1);
    await expect(page.locator('.recommendations-results .movie-card h3')).toHaveText('Северный ветер');
  });
}

test('existing feedback and reason picker preserve action payloads', async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await mock(page, undefined, body => sent.push(body));
  await page.goto('/recommendations');
  const film = page.locator('.recommendation-card-wrap').filter({ hasText: 'Город после дождя' });
  await film.getByRole('button', { name: 'Подходит', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ tmdb_id: 550, media_type: 'movie', recommendation_id: 701, action: 'relevant' });
  await expect(film.getByRole('button', { name: 'Подходит', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await film.getByRole('button', { name: 'Не подходит', exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ tmdb_id: 550, action: 'irrelevant' });
  await expect(film.getByRole('button', { name: 'Не подходит', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await film.getByRole('button', { name: 'Хочу' }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toMatchObject({ tmdb_id: 550, media_type: 'movie', recommendation_id: 701, action: 'want_to_watch' });
  await film.getByRole('button', { name: 'Не интересно' }).click();
  await expect(page.getByRole('dialog', { name: 'Почему не подходит?' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Не нравится жанр' }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toMatchObject({ tmdb_id: 550, action: 'not_interested', reason: 'disliked_genre' });
  await expect(film).toHaveCount(0);
});

test('unsupported quality feedback shows an error without marking the card', async ({ page }) => {
  await mock(page);
  await page.route('**/api/recommendations/feedback', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Некорректное действие' }) }));
  await page.goto('/recommendations');
  const film = page.locator('.recommendation-card-wrap').filter({ hasText: 'Город после дождя' });
  await film.getByRole('button', { name: 'Подходит', exact: true }).click();
  await expect(film.getByRole('alert')).toContainText('Некорректное действие');
  await expect(film.getByRole('button', { name: 'Подходит', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('timeout and empty result keep prompt editable and offer retry', async ({ page }) => {
  let calls = 0;
  await mock(page, async query => { calls += 1; return { query, recommendations: [], filters: ['Тип: сериал'] }; });
  await page.route('**/api/recommendations/ask', async route => {
    calls += 1;
    if (calls === 1) return route.fulfill({ status: 504, contentType: 'application/json', body: JSON.stringify({ error: 'recommendations_timeout' }) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ query: 'Научная фантастика после 2020 года', recommendations: [], filters: ['Тип: сериал'] }) });
  });
  await page.goto('/recommendations');
  await page.getByRole('textbox', { name: 'Запрос для AI-подбора' }).fill('Научная фантастика после 2020 года');
  await page.getByRole('button', { name: 'Подобрать' }).click();
  await expect(page.getByRole('alert')).toContainText('Время ожидания истекло');
  await expect(page.getByRole('textbox', { name: 'Запрос для AI-подбора' })).toBeEnabled();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('heading', { name: 'Подходящих тайтлов не найдено' })).toBeVisible();
  await expect(page.getByLabel('Условия запроса')).toContainText('Тип: сериал');
});

test('late response after stopping wait does not replace a newer query', async ({ page }) => {
  const queries: string[] = [];
  await mock(page, async query => {
    queries.push(query);
    if (query === 'Старый запрос') await new Promise(resolve => setTimeout(resolve, 900));
    return { query, recommendations: query === 'Старый запрос' ? [movie] : [series], filters: [] };
  });
  await page.goto('/recommendations');
  const input = page.getByRole('textbox', { name: 'Запрос для AI-подбора' });
  await input.fill('Старый запрос');
  await page.getByRole('button', { name: 'Подобрать' }).click();
  await expect(page.getByText('Проверяем условия и ищем совпадения…')).toBeVisible();
  await page.getByRole('button', { name: 'Отменить ожидание' }).click();
  await input.fill('Новый запрос');
  await page.getByRole('button', { name: 'Подобрать' }).click();
  await expect(page.locator('.recommendations-results .movie-card h3')).toHaveText('Северный ветер');
  await page.waitForTimeout(950);
  await expect(page.locator('.recommendations-results .movie-card h3')).toHaveText('Северный ветер');
  expect(queries).toEqual(['Старый запрос', 'Новый запрос']);
});

test('long phrase and results fit 320px light theme', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'light'));
  await mock(page);
  await page.goto('/recommendations');
  const input = page.getByRole('textbox', { name: 'Запрос для AI-подбора' });
  await input.fill('Научная фантастика после 2020 года с длинным описанием настроения и места действия '.repeat(5).slice(0, 490));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Подобрать' }).click();
  await expect(page.locator('.recommendations-results .movie-card')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'docs/screenshots/recommendations-netflix-light-320.png', fullPage: true, animations: 'disabled' });
});
