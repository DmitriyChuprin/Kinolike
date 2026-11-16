import { expect, test, type Page } from '@playwright/test';

const longName = 'Александра Евгеньевна Сверхдлинная-Фамилия-Которую-Нужно-Корректно-Разместить';
const biography = 'Актёрская работа и творческая биография. '.repeat(24);
const film = { id: 550, title: 'Город после дождя', release_date: '2022-01-01', overview: 'История о городе.', vote_average: 8.1, poster_path: '/film.jpg', backdrop_path: '/film-wide.jpg', credits: { cast: [{ id: 11, name: 'Мария Светлова', character: 'Нина', profile_path: '/actor.jpg' }, { id: 12, name: 'Алексей Невский', character: 'Дмитрий', profile_path: null }] }, similar: { results: [] } };
const nextFilm = { ...film, id: 551, title: 'Путь домой', credits: { cast: [] } };
const person = { name: 'Мария Светлова', profile_path: '/actor.jpg', birthday: '1988-03-12', place_of_birth: 'Казань, Россия', known_for_department: 'Acting', biography, imdb_id: 'nm1234567', filmography: [
  { tmdb_id: 551, media_type: 'movie', imdb_title_id: 'tt001', title: 'Путь домой', year: 2018, poster_path: '/poster-a.jpg', characters: 'Нина', work_score: 90, can_add: true, status: null, list_id: null },
  { tmdb_id: 552, media_type: 'tv', imdb_title_id: 'tt002', title: 'Северный ветер', year: 2024, poster_path: '/poster-b.jpg', characters: 'Мария', work_score: 70, can_add: true, status: null, list_id: null },
  { tmdb_id: 551, media_type: 'movie', imdb_title_id: 'tt001', title: 'Путь домой', year: 2018, poster_path: null, characters: null, work_score: 20, can_add: true, status: null, list_id: null },
  { tmdb_id: 553, media_type: 'movie', imdb_title_id: 'tt003', title: 'Тихий берег', year: 2023, poster_path: '/poster-c.jpg', characters: 'София', work_score: 10, can_add: true, status: null, list_id: null },
] };

function art(path: string) {
  const portrait = path.includes('actor');
  const w = portrait ? 600 : 900; const h = portrait ? 800 : 1250;
  const base = portrait ? '#484258' : path.includes('wide') ? '#3b4755' : '#55423d';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${base}"/><stop offset="1" stop-color="#14171d"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * .54}" cy="${h * .33}" r="${w * .13}" fill="#d1a994"/><path d="M${w * .18} ${h}Q${w * .25} ${h * .55} ${w * .55} ${h * .54}Q${w * .82} ${h * .55} ${w * .88} ${h}Z" fill="#222733"/></svg>`;
}

async function mock(page: Page, options: { empty?: boolean; noPhoto?: boolean; longName?: boolean; failOnce?: boolean; brokenPhoto?: boolean } = {}) {
  let attempts = 0;
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/tmdb/image') return options.brokenPhoto && url.searchParams.get('path') === '/actor.jpg' ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/svg+xml', body: art(url.searchParams.get('path') || '') });
    if (path === '/api/auth/me') return json({ error: 'Гость' }, 401);
    if (path === '/api/tmdb/person/11') {
      attempts += 1;
      if (options.failOnce && attempts === 1) return json({ error: 'TMDB недоступен' }, 502);
      return json({ ...person, name: options.longName ? longName : person.name, profile_path: options.noPhoto ? null : person.profile_path, biography: options.empty ? '' : person.biography, filmography: options.empty ? [] : person.filmography });
    }
    if (path === '/api/tmdb/movie/550') return json(options.noPhoto ? { ...film, credits: { cast: film.credits.cast.map(actor => ({ ...actor, profile_path: null })) } } : film);
    if (path === '/api/tmdb/movie/551') return json(nextFilm);
    if (path.endsWith('/similar')) return json({ results: [] });
    if (path.startsWith('/api/lists/item/')) return json({ item: null });
    if (path.startsWith('/api/streaming/link/')) return json({ link: null });
    if (path === '/api/streaming/progress/continue') return json({ items: [] });
    return json({});
  });
}

for (const [size, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]] as const) {
  test(`${size} person page and actor cards screenshots`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'dark'));
    await mock(page);
    await page.goto('/person/11');
    await expect(page.getByRole('heading', { name: person.name, level: 1 })).toBeVisible();
    await expect(page.locator('.person-portrait img')).toBeVisible();
    await expect(page.getByText('Возраст:')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Читать полностью' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `docs/screenshots/person-details-${size}.png`, fullPage: true, animations: 'disabled' });
    await page.goto('/movie/550');
    await expect(page.getByRole('link', { name: 'Мария Светлова — Нина' })).toBeVisible();
    await expect(page.locator('.title-cast-card')).toHaveCount(2);
    await page.locator('.title-people').screenshot({ path: `docs/screenshots/person-cards-${size}.png`, animations: 'disabled' });
  });
}

test('film → actor → film keeps routes, removes duplicate credits, and preserves filtering and sorting', async ({ page }) => {
  await mock(page);
  await page.goto('/movie/550');
  await page.getByRole('link', { name: 'Мария Светлова — Нина' }).click();
  await expect(page).toHaveURL(/\/person\/11$/);
  await expect(page.locator('.person-work-card .movie-card-link[href="/movie/551"]')).toHaveCount(1);
  await page.getByLabel('Сортировка').selectOption('new');
  await expect(page.locator('.person-work-card .movie-card-link').first()).toHaveAttribute('href', '/tv/552');
  await page.getByRole('button', { name: 'Фильмы', exact: true }).click();
  await expect(page.locator('.person-work-card .movie-card-link')).toHaveCount(2);
  await expect(page.locator('.person-work-card .movie-card-link').first()).toHaveAttribute('href', '/movie/553');
  await page.locator('.person-work-card .movie-card-link[href="/movie/551"]').click();
  await expect(page).toHaveURL(/\/movie\/551$/);
  await expect(page.getByRole('heading', { name: 'Путь домой' })).toBeVisible();
});

test('320px light theme handles a long name, empty biography, and missing photos', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'light'));
  await mock(page, { empty: true, noPhoto: true, longName: true });
  await page.goto('/person/11');
  await expect(page.getByRole('heading', { name: longName })).toBeVisible();
  await expect(page.getByText('Биография пока недоступна.')).toBeVisible();
  await expect(page.getByText('Фильмография пока не заполнена.').last()).toBeVisible();
  await expect(page.locator('.person-portrait svg')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const titleBox = await page.locator('.person-hero h1').boundingBox();
  const navBox = await page.locator('.mobile-bottom-nav').boundingBox();
  expect(titleBox && navBox && titleBox.y + titleBox.height <= navBox.y).toBe(true);
  await page.screenshot({ path: 'docs/screenshots/person-details-light-320.png', fullPage: true, animations: 'disabled' });
  await page.goto('/movie/550');
  await expect(page.locator('.title-cast-photo svg').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('broken portrait falls back and API error offers retry', async ({ page }) => {
  await mock(page, { brokenPhoto: true, failOnce: true });
  await page.goto('/person/11');
  await expect(page.getByRole('heading', { name: 'Персона недоступна' })).toBeVisible();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('heading', { name: person.name })).toBeVisible();
  await expect(page.locator('.person-portrait svg')).toBeVisible();
});
