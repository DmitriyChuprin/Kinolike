import { expect, test, type Page } from '@playwright/test';

const movies = [
  { id: 157336, title: 'Интерстеллар', release_date: '2014-11-05', vote_average: 8.6, vote_count: 35000, overview: 'Путешествие за пределы известного мира в поисках нового дома для человечества.', poster_path: '/interstellar.jpg', backdrop_path: '/interstellar-wide.jpg', genres: [{ id: 878, name: 'Фантастика' }, { id: 18, name: 'Драма' }] },
  { id: 872585, title: 'Оппенгеймер', release_date: '2023-07-19', vote_average: 8.1, poster_path: '/oppenheimer.jpg', backdrop_path: '/oppenheimer-wide.jpg' },
  { id: 438631, title: 'Дюна', release_date: '2021-09-15', vote_average: 7.8, poster_path: '/dune.jpg', backdrop_path: '/dune-wide.jpg' },
  { id: 550, title: 'Бойцовский клуб', release_date: '1999-10-15', vote_average: 8.4, poster_path: '/fight-club.jpg', backdrop_path: '/fight-club-wide.jpg' },
];
const tv = { id: 1399, name: 'Игра престолов', first_air_date: '2011-04-17', vote_average: 8.4, poster_path: '/thrones.jpg', backdrop_path: '/thrones-wide.jpg', number_of_seasons: 8 };
const user = { id: 1, username: 'tester', email: 'test@example.com', is_admin: false, jellyfin_enabled: false, preferred_streaming_source: 'phantom' };

function artwork(name: string) {
  const palette = name.includes('interstellar') ? ['#1d3b51', '#7597a2', '#d4b88d'] : name.includes('dune') ? ['#442c24', '#bb7853', '#f0c396'] : name.includes('oppenheimer') ? ['#251e20', '#a14d30', '#e4ad70'] : ['#19232c', '#516d76', '#ad9b83'];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700"><defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="${palette[0]}"/><stop offset=".55" stop-color="${palette[1]}"/><stop offset="1" stop-color="${palette[2]}"/></linearGradient><radialGradient id="glow"><stop stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="1200" height="700" fill="url(#sky)"/><circle cx="850" cy="220" r="270" fill="url(#glow)"/><path d="M0 520 Q180 430 360 520 T720 500 T1200 490 V700 H0" fill="#11171d" opacity=".55"/><path d="M0 620 Q230 510 470 620 T960 560 T1200 610 V700 H0" fill="#0a0e13" opacity=".6"/><circle cx="775" cy="415" r="52" fill="#0c1118" opacity=".65"/><path d="M715 700 Q720 470 775 465 Q850 475 865 700" fill="#0c1118" opacity=".65"/></svg>`;
}

async function mockHome(page: Page, options: { empty?: boolean; fail?: boolean; coreFail?: boolean; continueItem?: boolean; newEpisodes?: boolean; streamUnavailable?: boolean; forYou?: boolean; recommendationsFail?: boolean; heroItems?: Record<string, unknown>[] } = {}) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const response = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: artwork(url.searchParams.get('path') || '') });
    if (path === '/api/auth/me') return response({ user });
    if (path === '/api/home/featured') {
      return response({ results: options.empty || options.fail ? [] : options.heroItems || movies.slice(0, 1), viewerId: user.id });
    }
    if (path === '/api/home/new-episodes') return response({ items: options.newEpisodes ? [
      { tmdbId: 1399, title: 'Игра престолов', posterPath: '/thrones.jpg', backdropPath: '/thrones-wide.jpg', season: 2, episode: 4, episodeTitle: 'Новая глава', airDate: '2026-11-22', source: 'phantom', translationId: 'voice-1' },
      { tmdbId: 1399, title: 'Игра престолов', posterPath: '/thrones.jpg', backdropPath: '/thrones-wide.jpg', season: 2, episode: 5, episodeTitle: 'Следующая глава', airDate: '2026-11-23', source: 'phantom', translationId: 'voice-1' },
    ] : [] });
    if (path === '/api/tmdb/trending/movie/week' || path === '/api/tmdb/movie/popular') return options.fail || options.coreFail ? response({ error: 'Каталог недоступен' }, 503) : response({ results: options.empty ? [] : movies });
    if (path === '/api/tmdb/trending/tv/week') return response({ results: options.empty ? [] : [tv] });
    if (path === '/api/tmdb/movie/now_playing' || path === '/api/tmdb/movie/top_rated' || path === '/api/tmdb/movie/upcoming') return response({ results: options.empty ? [] : movies.slice(1) });
    if (path === '/api/home/russian-new') return response({ results: [] });
    if (path === '/api/tmdb/genres') return response({ movie: [], tv: [] });
    if (path === '/api/trending/streaming') return response({ service: 'kion', items: [] });
    if (path === '/api/recommendations') return options.recommendationsFail ? response({ error: 'Недоступно' }, 503) : response({ recommendations: options.forYou ? [
      { tmdb_id: 872585, media_type: 'movie', title: 'Оппенгеймер', release_date: '2023-07-19', genres: [{ id: 18, name: 'Драма' }], vote_average: 8.1, vote_count: 5000, poster_path: '/oppenheimer.jpg', reason: 'Высокие оценки зрителей.' },
      { tmdb_id: 1399, media_type: 'tv', title: 'Игра престолов', first_air_date: '2011-04-17', genres: [{ id: 18, name: 'Драма' }], vote_average: 8.4, poster_path: '/thrones.jpg', reason: 'Рекомендуем посмотреть' },
      { tmdb_id: 438631, media_type: 'movie', title: 'Дюна', release_date: '2021-09-15', genres: [{ id: 878, name: 'Фантастика' }], vote_average: 7.8, poster_path: '/dune.jpg', reason: 'Рекомендуем посмотреть' },
    ] : [] });
    if (path === '/api/lists') return response({ items: [] });
    if (path === '/api/streaming/progress/continue') return response({ items: options.continueItem ? [{ tmdbId: 1399, mediaType: 'tv', season: 2, episode: 3, position: 1200, duration: 3600, translationId: 'voice-1', updatedAt: '2026-11-15T00:00:00Z', source: 'phantom' }] : [] });
    if (path === '/api/tmdb/movie/157336') return response(movies[0]);
    if (path === '/api/tmdb/tv/1399') return response(tv);
    if (path === '/api/streaming/phantom/check') return response({ available: true, seasons: [2], source: url.searchParams.get('source') || 'phantom' });
    if (path === '/api/streaming/phantom/episodes') return response({ available: true, source: url.searchParams.get('source') || 'phantom', episodes: [{ episode: 3, name: 'Серия 3' }, { episode: 4, name: 'Серия 4' }, { episode: 5, name: 'Серия 5' }] });
    if (path === '/api/streaming/phantom/playback') return options.streamUnavailable ? response({ error: 'Поток недоступен' }, 404) : response({ url: '/api/streaming/phantom/hls/fixture', type: 'm3u8', source: 'phantom' });
    if (path === '/api/tmdb/search') return response({ results: [movies[0]], total_pages: 1, total_results: 1 });
    return response({});
  });
}

test('desktop and mobile layouts render real catalog fields without overflow', async ({ page }) => {
  await mockHome(page, { continueItem: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toHaveCount(0);
  await expect(page.getByText('2 сезон · 3 серия')).toBeVisible();
  await expect.poll(() => page.locator('.continue-image img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await page.locator('.hero-movie').evaluate(el => getComputedStyle(el).backgroundSize)).toBe('cover');
  expect(await page.locator('.hero-movie').evaluate(el => getComputedStyle(el).backgroundImage)).toContain('/api/tmdb/image?path=');
  await page.screenshot({ path: 'screenshots/netflix-desktop.png', fullPage: false });
  await page.screenshot({ path: 'screenshots/netflix-desktop-full.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Открыть меню' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'screenshots/netflix-mobile.png', fullPage: false });
  await page.screenshot({ path: 'screenshots/netflix-mobile-full.png', fullPage: true });
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Открыть меню' })).toBeVisible();
});

test('For You shows movie and series metadata, reasons, and mobile carousel without changing the home layout', async ({ page }) => {
  await mockHome(page, { forYou: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const row = page.getByRole('region', { name: 'Для вас', exact: true });
  await expect(row).toBeVisible();
  await expect(row.getByRole('link', { name: /Оппенгеймер/ })).toHaveAttribute('href', '/movie/872585');
  await expect(row.getByRole('link', { name: /Игра престолов/ })).toHaveAttribute('href', '/tv/1399');
  await expect(row.getByText('Высокие оценки зрителей.')).toBeVisible();
  await expect(row.getByText('Рекомендуем посмотреть').first()).toBeVisible();
  await expect(row.getByText('Драма').first()).toBeVisible();
  await expect(row.getByText('2023')).toBeVisible();
  await page.screenshot({ path: 'screenshots/kl-08-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await row.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 200));
  await page.screenshot({ path: 'screenshots/kl-08-mobile.png', fullPage: false });
  const track = row.getByRole('region', { name: 'Фильмы и сериалы: Для вас' });
  await track.evaluate(element => { element.scrollLeft = 100; });
  await expect.poll(() => track.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
});

test('recommendation outage does not block the home page', async ({ page }) => {
  await mockHome(page, { recommendationsFail: true });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Для вас', exact: true })).toHaveCount(0);
});

test('new episodes carousel opens the exact episode and offers source choice when its stream is unavailable', async ({ page }) => {
  const progressMutations: string[] = [];
  await mockHome(page, { newEpisodes: true, streamUnavailable: true });
  page.on('request', request => { if (/\/api\/streaming\/progress/.test(request.url()) && request.method() !== 'GET') progressMutations.push(request.url()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const rail = page.getByRole('region', { name: 'Новые серии' });
  await expect(rail).toBeVisible();
  await expect(rail.getByText('Сезон 2 · Серия 4')).toBeVisible();
  await page.screenshot({ path: 'screenshots/kl-07-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await rail.locator('.new-episodes-track').evaluate(element => { element.scrollLeft = 120; });
  await expect.poll(() => rail.locator('.new-episodes-track').evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await rail.locator('.new-episodes-track').evaluate(element => { element.style.scrollBehavior = 'auto'; element.scrollLeft = 0; });
  await rail.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 260));
  await page.screenshot({ path: 'screenshots/kl-07-mobile.png', fullPage: false });
  const playbackRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/streaming/phantom/playback');
  await rail.getByRole('button', { name: /Игра престолов, сезон 2, серия 4/ }).click();
  await expect(page).toHaveURL(/\/tv\/1399$/);
  const body = (await playbackRequest).postDataJSON();
  expect(body.season).toBe(2);
  expect(body.episode).toBe(4);
  await expect(page.getByRole('alert').getByText(/Поток для сезона 2, серии 4 недоступен/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'VideoHUB' })).toBeVisible();
  const selectedSource = page.waitForRequest(request => new URL(request.url()).pathname === '/api/streaming/phantom/check' && new URL(request.url()).searchParams.get('source') === 'videohub');
  await page.getByRole('button', { name: 'VideoHUB' }).click();
  expect(new URL((await selectedSource).url()).searchParams.get('strict_source')).toBe('1');
  expect(progressMutations).toEqual([]);
});

test('continue opens the saved series and episode', async ({ page }) => {
  await mockHome(page, { continueItem: true });
  await page.goto('/');
  const episodeRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/streaming/phantom/episodes');
  await page.getByRole('button', { name: 'Продолжить: Игра престолов, 2 сезон · 3 серия' }).click();
  await expect(page).toHaveURL(/\/tv\/1399$/);
  await expect(page.getByRole('heading', { name: 'Игра престолов' })).toBeVisible();
  const params = new URL((await episodeRequest).url()).searchParams;
  expect(params.get('season')).toBe('2');
  expect(params.get('translation_id')).toBe('voice-1');
});

test('empty featured collection hides only the banner', async ({ page }) => {
  await mockHome(page, { empty: true, continueItem: true, newEpisodes: true, forYou: true });
  await page.goto('/');
  await expect(page.getByRole('status').getByText('Пока нет подборок.')).toBeVisible();
  await expect(page.locator('.hero-carousel')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Для вас', exact: true })).toBeVisible();
});

test('cold outage hides only the banner and preserves desktop and iPhone rows', async ({ page }) => {
  await mockHome(page, { fail: true, continueItem: true, newEpisodes: true, forYou: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('status').getByText('Новинки временно недоступны.')).toBeVisible();
  await expect(page.locator('.hero-carousel, .netflix-home-loading')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Каталог временно недоступен' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Для вас', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Что посмотреть сегодня/ })).toBeVisible();
  expect((await page.locator('.continue-section').boundingBox())?.y).toBeLessThan(200);
  await page.screenshot({ path: 'screenshots/kl-10-no-hero-desktop.png', fullPage: false, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await page.locator('.continue-section').boundingBox())?.y).toBeLessThan(180);
  await page.screenshot({ path: 'screenshots/kl-10-no-hero-mobile.png', fullPage: false, animations: 'disabled' });
});

test('saved featured collection remains visible when live hero sources fail', async ({ page }) => {
  await mockHome(page, { coreFail: true, heroItems: [movies[0], tv], continueItem: true, newEpisodes: true });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Выбор фильма' }).getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
  await expect(page.locator('.netflix-home-hero-status')).toHaveCount(0);
});

test('an independent recommendation error does not hide available home rows', async ({ page }) => {
  await mockHome(page, { fail: true, continueItem: true, newEpisodes: true, recommendationsFail: true });
  await page.goto('/');
  await expect(page.getByRole('status').getByText('Новинки временно недоступны.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Для вас', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
});

test('authentication failure keeps the guest boundary when the banner is unavailable', async ({ page }) => {
  await mockHome(page, { fail: true, continueItem: true, newEpisodes: true, forYou: true });
  await page.route('**/api/auth/me', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'INVALID_TOKEN' }) }));
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Войти' })).toBeVisible();
  await expect(page.getByRole('status').getByText('Новинки временно недоступны.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Новые серии' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Для вас', exact: true })).toHaveCount(0);
});

test('slow featured request leaves independently loaded content usable', async ({ page }) => {
  await mockHome(page, { coreFail: true, continueItem: true, newEpisodes: true, forYou: true });
  let requestStarted = () => {};
  let releaseFeatured = () => {};
  const started = new Promise<void>(resolve => { requestStarted = resolve; });
  const pending = new Promise<void>(resolve => { releaseFeatured = resolve; });
  await page.route('**/api/home/featured', async route => {
    requestStarted();
    await pending;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [movies[0]], viewerId: user.id }) });
  });
  await page.goto('/');
  await started;
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Для вас', exact: true })).toBeVisible();
  await expect(page.locator('.hero-carousel')).toHaveCount(0);
  releaseFeatured();
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
});

test('banner returns after its source recovers and the user retries', async ({ page }) => {
  await mockHome(page, { coreFail: true, continueItem: true, newEpisodes: true });
  const independentRequests: string[] = [];
  page.on('request', request => { if (/\/api\/(home\/new-episodes|recommendations|streaming\/progress\/continue)/.test(request.url())) independentRequests.push(request.url()); });
  let available = false;
  await page.route('**/api/home/featured', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: available ? [movies[0]] : [], viewerId: user.id }) }));
  await page.goto('/');
  await expect(page.getByRole('status').getByText('Новинки временно недоступны.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
  const beforeRetry = independentRequests.length;
  available = true;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Продолжить просмотр' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Новые серии' })).toBeVisible();
  expect(independentRequests).toHaveLength(beforeRetry);
});


test('top navigation, search, and cards keep their routes', async ({ page }) => {
  await mockHome(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Фильмы', exact: true }).click();
  await expect(page).toHaveURL(/\/catalog\?type=movie$/);
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Поиск' }).fill('Интерстеллар');
  await page.getByRole('combobox', { name: 'Поиск' }).press('Enter');
  await expect(page).toHaveURL(/\/search\?q=/);
  await page.goto('/');
  await page.getByRole('region', { name: 'Фильмы: Популярное сейчас' }).getByRole('link', { name: /Интерстеллар/ }).click();
  await expect(page).toHaveURL(/\/movie\/157336$/);
});

test('loading state is visible while catalog requests are pending', async ({ page }) => {
  await mockHome(page);
  const delayed = ['/api/home/featured', '/api/tmdb/trending/movie/week', '/api/tmdb/movie/popular'];
  for (const path of delayed) {
    await page.route(`**${path}`, async route => {
      await new Promise(resolve => setTimeout(resolve, 900));
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: movies }) });
    });
  }
  await page.goto('/');
  await expect(page.getByRole('status').getByText('Загружаем каталог…')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
});

test('dynamic hero rotates every 12 seconds and pauses after manual interaction', async ({ page }) => {
  let featuredRequests = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/home/featured') featuredRequests += 1; });
  await page.clock.install();
  await mockHome(page, { heroItems: [movies[0], movies[1], tv] });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
  expect(featuredRequests).toBe(1);
  await expect(page.locator('.hero-movie')).not.toHaveClass(/hero-transition/);
  await page.clock.fastForward(12_000);
  await expect(page.getByRole('heading', { name: 'Оппенгеймер', level: 1 })).toBeVisible();
  await expect(page.locator('.hero-movie')).toHaveClass(/hero-transition/);
  await page.getByRole('button', { name: 'Следующий фильм' }).click();
  await expect(page.getByRole('heading', { name: 'Игра престолов', level: 1 })).toBeVisible();
  await page.mouse.move(1000, 880);
  await page.clock.fastForward(12_000);
  await expect(page.getByRole('heading', { name: 'Игра престолов', level: 1 })).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
});

test('dynamic hero preserves Netflix layout on desktop and iPhone and respects reduced motion', async ({ page }) => {
  await page.clock.install();
  const heroes = [movies[0], movies[1], tv, movies[2], movies[3],
    { ...movies[0], id: 1200, title: 'Новая история' }, { ...movies[1], id: 1201, title: 'Другой фильм' }];
  await mockHome(page, { heroItems: heroes, continueItem: true, newEpisodes: true, forYou: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('tablist', { name: 'Выбор фильма' }).getByRole('tab')).toHaveCount(7);
  await expect(page.getByRole('link', { name: 'Смотреть', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Подробнее', exact: true })).toBeVisible();
  await page.clock.fastForward(24_000);
  await expect(page.getByRole('heading', { name: 'Интерстеллар', level: 1 })).toBeVisible();
  await page.screenshot({ path: 'screenshots/kl-10-desktop.png', fullPage: false, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'screenshots/kl-10-mobile.png', fullPage: false, animations: 'disabled' });
  await page.getByRole('tab', { name: 'Показать: Игра престолов' }).click();
  await expect(page.getByRole('heading', { name: 'Игра престолов', level: 1 })).toBeVisible();
});

test('hero Watch opens source selection without assuming a premiere has a stream', async ({ page }) => {
  await mockHome(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Смотреть', exact: true }).click();
  await expect(page).toHaveURL(/\/movie\/157336$/);
  await expect(page.getByRole('heading', { name: 'Источники просмотра' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Проверить онлайн' })).toBeFocused();
});
