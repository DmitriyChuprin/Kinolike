import { expect, test, type Page } from '@playwright/test';

const movie = { id: 550, media_type: 'movie', title: 'Город после дождя', release_date: '2022-05-12', vote_average: 8.1, poster_path: '/movie.jpg', backdrop_path: '/movie-wide.jpg', overview: 'История города.', credits: { cast: [] }, similar: { results: [] } };
const series = { id: 720, media_type: 'tv', name: 'Северный ветер', first_air_date: '2024-01-02', vote_average: 7.8, poster_path: '/series.jpg', backdrop_path: '/series-wide.jpg', overview: 'История путешествия.', credits: { cast: [] }, similar: { results: [] } };
const person = { id: 19, media_type: 'person', name: 'Мария Светлова', profile_path: '/person.jpg', known_for_department: 'Acting', birthday: '1988-03-12', biography: 'Биография актрисы.', filmography: [] };

function artwork(path: string) {
  const personImage = path.includes('person');
  const width = 500; const height = personImage ? 690 : 750;
  const base = path.includes('movie') ? '#795043' : path.includes('series') ? '#445c74' : '#6b5369';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${base}"/><stop offset="1" stop-color="#151920"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/><circle cx="${width * .55}" cy="${height * .3}" r="${width * .13}" fill="#d0a998"/><path d="M70 ${height} Q100 ${height * .58} 280 ${height * .53} Q430 ${height * .58} 470 ${height}Z" fill="#242a35"/></svg>`;
}

async function mock(page: Page, search: (url: URL) => Promise<{ results: unknown[]; total_pages: number; total_results: number }> | { results: unknown[]; total_pages: number; total_results: number }) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (url.pathname === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: artwork(url.searchParams.get('path') || '') });
    if (url.pathname === '/api/auth/me') return json({ error: 'Гость' }, 401);
    if (url.pathname === '/api/tmdb/search') return json(await search(url));
    if (url.pathname === '/api/tmdb/movie/550') return json(movie);
    if (url.pathname === '/api/tmdb/tv/720') return json(series);
    if (url.pathname === '/api/tmdb/person/19') return json(person);
    if (url.pathname.endsWith('/similar')) return json({ results: [] });
    if (url.pathname.startsWith('/api/lists/item/')) return json({ item: null });
    if (url.pathname.startsWith('/api/streaming/link/')) return json({ link: null });
    if (url.pathname === '/api/streaming/progress/continue') return json({ items: [] });
    return json({});
  });
}

for (const [size, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]] as const) {
  test(`${size} search renders movies, series and people without overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'dark'));
    await mock(page, url => {
      const type = url.searchParams.get('type') || 'multi';
      const results = [movie, series, person].filter(item => type === 'multi' || item.media_type === type);
      return { results, total_pages: 1, total_results: results.length };
    });
    await page.goto('/search?q=история');
    await expect(page.locator('.search-results .movie-card')).toHaveCount(2);
    await expect(page.locator('.search-results .person-search-card')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `docs/screenshots/search-netflix-${size}.png`, fullPage: true, animations: 'disabled' });
    await page.screenshot({ path: `screenshots/kl-09-${size}.png`, fullPage: true, animations: 'disabled' });
    await page.getByRole('button', { name: 'Фильмы', exact: true }).click();
    await expect(page).toHaveURL(/type=movie/);
    await expect(page.locator('.search-results .movie-card')).toHaveCount(1);
    await page.getByRole('textbox', { name: 'Год выхода' }).fill('2022');
    await expect(page).toHaveURL(/year=2022/);
    await page.getByRole('combobox', { name: 'Сортировка' }).selectOption('popularity');
    await expect(page).toHaveURL(/sort=popularity/);
    await page.getByRole('button', { name: 'Сериалы', exact: true }).click();
    await expect(page).toHaveURL(/type=tv/);
    await expect(page.locator('.search-results .movie-card')).toHaveCount(1);
    await page.getByRole('button', { name: 'Персоны', exact: true }).click();
    await expect(page).toHaveURL(/type=person/);
    await expect(page.getByRole('button', { name: 'Персоны', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.search-results .person-search-card')).toHaveCount(1);
    await expect(page).not.toHaveURL(/year=|sort=popularity/);
  });
}

test('search results navigate to movie, series and person details', async ({ page }) => {
  await mock(page, () => ({ results: [movie, series, person], total_pages: 1, total_results: 3 }));
  await page.goto('/search?q=история');
  await page.locator('.search-results .movie-card-link[href="/movie/550"]').click();
  await expect(page).toHaveURL(/\/movie\/550$/);
  await page.goto('/search?q=история');
  await page.locator('.search-results .movie-card-link[href="/tv/720"]').click();
  await expect(page).toHaveURL(/\/tv\/720$/);
  await page.goto('/search?q=история');
  await page.locator('.search-results .person-search-card[href="/person/19"]').click();
  await expect(page).toHaveURL(/\/person\/19$/);
  await expect(page.getByRole('heading', { name: person.name, level: 1 })).toBeVisible();
});

test('topbar suggestions prioritize exact matches and support keyboard navigation', async ({ page }) => {
  await mock(page, () => ({ results: [
    { ...movie, title: 'Брат' }, { ...movie, id: 551, title: 'Братство' }, { ...movie, title: 'Брат' },
  ], total_pages: 1, total_results: 3 }));
  await page.goto('/person/19');
  const input = page.getByRole('combobox', { name: 'Поиск' });
  const startedAt = Date.now();
  await input.fill('Брат');
  const options = page.getByRole('listbox', { name: '' }).getByRole('option');
  await expect(options).toHaveCount(2);
  console.log(`KL-09 mocked suggestion visible in ${Date.now() - startedAt}ms (includes 300ms debounce)`);
  await expect(options.first()).toContainText('Брат');
  await page.screenshot({ path: 'screenshots/kl-09-topbar-desktop.png', animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'screenshots/kl-09-topbar-mobile.png', animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await input.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/movie\/550$/);
});

test('topbar cancels stale requests and shows recent queries only to their owner', async ({ page }) => {
  const queries: string[] = [];
  let userId = 1;
  await mock(page, async url => {
    const query = url.searchParams.get('query') || '';
    queries.push(query);
    if (query === 'старый запрос') await new Promise(resolve => setTimeout(resolve, 800));
    return { results: [{ ...movie, title: query }], total_pages: 1, total_results: 1 };
  });
  await page.route('**/api/auth/me', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ user: { id: userId, username: `user-${userId}`, email: `user-${userId}@example.test` } }) }));
  await page.goto('/person/19');
  const input = page.getByRole('combobox', { name: 'Поиск' });
  await input.fill('старый запрос');
  await expect.poll(() => queries.includes('старый запрос')).toBe(true);
  await input.fill('новый запрос');
  await expect(page.getByRole('option', { name: /новый запрос/ })).toBeVisible();
  await page.waitForTimeout(850);
  await expect(page.getByRole('option', { name: /старый запрос/ })).toHaveCount(0);
  expect(queries.filter(query => query === 'новый запрос')).toHaveLength(1);
  await input.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=/);
  await page.goto('/search');
  await expect(page.getByRole('button', { name: 'новый запрос' })).toBeVisible();
  userId = 2;
  await page.reload();
  await expect(page.getByRole('button', { name: 'новый запрос' })).toHaveCount(0);
  userId = 1;
  await page.reload();
  await page.getByRole('button', { name: 'Очистить историю' }).click();
  await expect(page.getByRole('button', { name: 'новый запрос' })).toHaveCount(0);
});

test('debounced phrase search ignores late results and clear is immediate', async ({ page }) => {
  const requests: string[] = [];
  await mock(page, async url => {
    const query = url.searchParams.get('query') || '';
    requests.push(query);
    if (query === 'старый запрос') await new Promise(resolve => setTimeout(resolve, 850));
    return { results: query === 'старый запрос' ? [movie] : [series], total_pages: 1, total_results: 1 };
  });
  await page.goto('/search');
  const input = page.getByRole('textbox', { name: 'Поисковый запрос' });
  await input.fill('старый запрос');
  await expect(page).toHaveURL(/q=%D1%81%D1%82%D0%B0%D1%80%D1%8B%D0%B9/);
  await input.fill('новый запрос');
  await expect(page.locator('.search-results .movie-card')).toHaveCount(0);
  await expect(page.locator('.search-results .movie-card')).toHaveCount(1);
  await expect(page.locator('.search-results .movie-card h3')).toHaveText(series.name);
  await page.waitForTimeout(900);
  await expect(page.locator('.search-results .movie-card h3')).toHaveText(series.name);
  expect(requests.filter(query => query === 'новый запрос')).toHaveLength(1);
  await page.getByRole('button', { name: 'Очистить поиск' }).click();
  await expect(input).toHaveValue('');
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.locator('.search-results .movie-card')).toHaveCount(0);
  await input.press('Control+k');
  await expect(input).toBeFocused();
});

test('error, retry and empty results are clear at 320px in light theme', async ({ page }) => {
  let failures = 0;
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'light'));
  await mock(page, () => ({ results: [], total_pages: 0, total_results: 0 }));
  await page.route('**/api/tmdb/search?**', async route => {
    failures += 1;
    const results = new URL(route.request().url()).searchParams.get('query') === 'история' ? [movie, series, { ...person, profile_path: null }] : [];
    await route.fulfill({ status: failures === 1 ? 502 : 200, contentType: 'application/json', body: JSON.stringify(failures === 1 ? { error: 'TMDB недоступен' } : { results, total_pages: results.length ? 1 : 0, total_results: results.length }) });
  });
  await page.goto('/search?q=неизвестное');
  await expect(page.getByRole('alert')).toContainText('TMDB недоступен');
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'docs/screenshots/search-netflix-light-320.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('textbox', { name: 'Поисковый запрос' }).fill('история');
  await expect(page.locator('.search-results .movie-card')).toHaveCount(2);
  await expect(page.locator('.person-search-photo .poster-placeholder')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
