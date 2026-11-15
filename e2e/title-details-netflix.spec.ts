import { expect, test, type Page } from '@playwright/test';

const film = { id: 550, title: 'Пределы ночи', original_title: 'The Edge of Night', release_date: '2024-05-11', runtime: 128, vote_average: 8.4, vote_count: 10425, overview: 'После неожиданной встречи двое незнакомцев отправляются через ночной город, где каждый поворот меняет их представление о прошлом и будущем.', genres: [{ name: 'Драма' }, { name: 'Триллер' }], backdrop_path: '/movie-backdrop.jpg', poster_path: '/movie-poster.jpg', credits: { cast: [{ id: 11, name: 'Алексей Миронов', character: 'Илья', profile_path: '/actor-a.jpg' }, { id: 12, name: 'Мария Волкова', character: 'Анна', profile_path: '/actor-b.jpg' }], crew: [{ id: 13, name: 'Ирина Соколова', job: 'Director' }, { id: 14, name: 'Денис Лебедев', job: 'Writer' }] }, similar: { results: [{ id: 551, title: 'Тихий берег', release_date: '2023-01-01', poster_path: '/similar-a.jpg', vote_average: 7.6 }, { id: 552, title: 'Красная линия', release_date: '2022-01-01', poster_path: '/similar-b.jpg', vote_average: 7.2 }] } };
const show = { id: 1399, name: 'Северная линия', original_name: 'Northern Line', first_air_date: '2023-02-03', number_of_seasons: 3, number_of_episodes: 24, episode_run_time: [48], vote_average: 8.9, vote_count: 2460, overview: 'В маленьком северном городе исчезновение поезда становится началом истории о памяти, доверии и выборе, который определит судьбу каждого героя.', genres: [{ name: 'Драма' }, { name: 'Детектив' }], backdrop_path: '/show-backdrop.jpg', poster_path: '/show-poster.jpg', credits: { cast: [{ id: 21, name: 'Елена Березина', character: 'Лена', profile_path: '/actor-c.jpg' }, { id: 22, name: 'Павел Орлов', character: 'Михаил', profile_path: '/actor-d.jpg' }], crew: [{ id: 23, name: 'Олег Ветров', job: 'Creator' }] }, similar: { results: [{ id: 1400, name: 'Зимний путь', first_air_date: '2022-01-01', poster_path: '/similar-c.jpg', vote_average: 7.9 }] } };
const user = { id: 1, username: 'viewer', email: 'viewer@example.test', is_admin: false, jellyfin_enabled: true, preferred_streaming_source: 'phantom' };

function art(path: string) {
  const portrait = path.includes('poster') || path.includes('actor') || path.includes('similar');
  const w = portrait ? 480 : 1280; const h = portrait ? 700 : 720;
  const showColor = path.includes('show') || path.includes('actor-c');
  const base = showColor ? '#243947' : '#3c2836'; const accent = showColor ? '#a7c0c8' : '#d6957a';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${base}"/><stop offset=".58" stop-color="#151c25"/><stop offset="1" stop-color="#0a0d12"/></linearGradient><radialGradient id="glow"><stop stop-color="${accent}" stop-opacity=".7"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><ellipse cx="${w*.68}" cy="${h*.23}" rx="${w*.35}" ry="${h*.55}" fill="url(#glow)"/><path d="M0 ${h*.85} Q${w*.35} ${h*.51} ${w*.63} ${h*.75} Q${w*.8} ${h*.35} ${w} ${h*.52}V${h}H0Z" fill="#10131a" opacity=".7"/><path d="M${w*.54} ${h*.89}q${w*.04}-${h*.35} ${w*.08}-${h*.37}q${w*.06}-${h*.04} ${w*.1} ${h*.07}l${w*.07} ${h*.3}Z" fill="#090c11" opacity=".8"/><circle cx="${w*.63}" cy="${h*.4}" r="${Math.min(w,h)*.048}" fill="#0a0d12"/></svg>`;
}

async function mockTitle(page: Page, options: { empty?: boolean; detailError?: boolean; similarError?: boolean; signedOut?: boolean; emptyEpisodesSeason?: number; delayedEpisodesSeason?: number; onlineError?: boolean; brokenBackdrop?: boolean; continueSource?: 'phantom' | 'videohub' } = {}) {
  const requests: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    const body = request.postData() ? request.postDataJSON() as Record<string, unknown> : null;
    requests.push({ path, method: request.method(), body });
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/tmdb/image') {
      if (options.brokenBackdrop && url.searchParams.get('path') === '/movie-backdrop.jpg') return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ contentType: 'image/svg+xml', body: art(url.searchParams.get('path') || '') });
    }
    if (path === '/api/auth/me') return json(options.signedOut ? { error: 'Гость' } : { user }, options.signedOut ? 401 : 200);
    if (path === '/api/tmdb/movie/550' || path === '/api/tmdb/tv/1399') return json(options.detailError ? { error: 'Ошибка TMDB' } : options.empty ? { id: path.includes('/tv/') ? 1399 : 550, title: path.includes('/tv/') ? undefined : 'Без метаданных', name: path.includes('/tv/') ? 'Без метаданных' : undefined } : path.includes('/tv/') ? show : film, options.detailError ? 502 : 200);
    if (path.endsWith('/similar')) return json(options.similarError ? { error: 'Ошибка' } : { results: [] }, options.similarError ? 502 : 200);
    if (path.startsWith('/api/lists/item/')) return json({ item: null });
    if (path === '/api/lists' && request.method() === 'POST') return json({ item: { id: 31, tmdb_id: Number(body?.tmdb_id), media_type: body?.media_type, status: body?.status, details: Number(body?.tmdb_id) === 550 ? film : show } });
    if (path.startsWith('/api/streaming/link/')) return json({ link: null });
    if (path === '/api/streaming/progress/continue') return json({ items: options.continueSource ? [{ tmdbId: 550, mediaType: 'movie', season: null, episode: null, position: 900, duration: 3600, translationId: 'voice-1', updatedAt: '2026-11-15T00:00:00Z', source: options.continueSource }] : [] });
    if (path === '/api/streaming/phantom/check') return json(options.onlineError ? { error: 'Провайдер недоступен' } : { available: true, source: 'phantom', type: 'series', seasons: [1, 2, 3], voices: [{ id: 'voice-1', name: 'Оригинал' }] }, options.onlineError ? 502 : 200);
    if (path === '/api/streaming/phantom/voices') return json({ available: true, source: 'phantom', voices: [{ id: 'voice-1', name: 'Оригинал' }] });
    if (path === '/api/streaming/phantom/playback') return json({ url: '/api/streaming/phantom/hls/fixture', type: 'm3u8', source: body?.source || 'phantom' });
    if (path === '/api/streaming/phantom/episodes') { const season = Number(url.searchParams.get('season')); if (season === options.delayedEpisodesSeason) await new Promise(resolve => setTimeout(resolve, 500)); return json({ available: true, source: 'phantom', episodes: season === options.emptyEpisodesSeason ? [] : [1, 2, 3].map(episode => ({ episode, name: `Эпизод ${episode} · ${season} сезон` })) }); }
    if (path === '/api/streaming/progress') { const episode = Number(url.searchParams.get('episode')); return json({ position: episode === 2 ? 3600 : episode === 3 ? 900 : 0, duration: 3600, revision: 1, completed: episode === 2, translationId: null }); }
    if (path === '/api/streaming/jellyfin/check') return json({ found: true, itemId: url.searchParams.get('media_type') === 'tv' ? 'series-1399' : 'movie-550', title: 'Jellyfin' });
    if (path === '/api/streaming/jellyfin/series/series-1399/seasons') return json({ seasons: [1, 2, 3].map(number => ({ id: `season-${number}`, number, name: `Сезон ${number}` })) });
    if (path.includes('/api/streaming/jellyfin/series/series-1399/seasons/')) { const season = Number(path.match(/season-(\d+)/)?.[1] || 1); return json({ episodes: [1, 2, 3].map(episode => ({ id: `s${season}e${episode}`, season, episode, seasonId: `season-${season}`, name: `Серия ${episode} · ${season} сезон` })) }); }
    if (path.startsWith('/api/trailers/')) return json({ found: false, trailer: null });
    return json({});
  });
  return requests;
}

for (const [kind, route] of [['movie', '/movie/550'], ['tv', '/tv/1399']] as const) {
  for (const [size, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]] as const) {
    test(`${kind} ${size}: cinematic layout and screenshot`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await mockTitle(page);
      await page.goto(route);
      await expect(page.locator('.title-hero h1')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Смотреть', exact: true })).toBeVisible();
      if (size === 'mobile') {
        const button = await page.getByRole('button', { name: 'Смотреть', exact: true }).boundingBox();
        expect(button && button.y + button.height).toBeLessThan(height);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (kind === 'tv') {
        await page.getByRole('button', { name: 'Проверить онлайн' }).click();
        await expect(page.getByRole('button', { name: /СЕРИЯ 2.*Эпизод 2/ })).toBeVisible();
        await expect(page.getByRole('button', { name: /СЕРИЯ 2.*Эпизод 2/ })).toContainText('Просмотрено');
      }
      await page.screenshot({ path: `docs/screenshots/title-details-${kind}-${size}.png`, fullPage: true, animations: 'disabled' });
    });
  }
}

test('mobile 320px keeps play control above the fold and supports light theme', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'light'));
  await mockTitle(page);
  await page.goto('/movie/550');
  const button = page.getByRole('button', { name: 'Смотреть', exact: true });
  const box = await button.boundingBox();
  expect(box && box.y + box.height).toBeLessThan(568);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('.title-backdrop')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('hero Watch reaches source selection and Favorite uses existing list action', async ({ page }) => {
  const requests = await mockTitle(page);
  await page.goto('/movie/550');
  await page.getByRole('button', { name: 'Смотреть', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Проверить в Jellyfin' })).toBeFocused();
  await page.getByRole('button', { name: 'В избранное' }).click();
  await expect(page.getByRole('button', { name: 'В избранном' })).toHaveAttribute('aria-pressed', 'true');
  expect(requests.find(item => item.path === '/api/lists' && item.method === 'POST')?.body).toMatchObject({ status: 'want_to_watch', tmdb_id: 550 });
});

test('hero Continue retains the saved VideoHUB source', async ({ page }) => {
  const requests = await mockTitle(page, { continueSource: 'videohub' });
  await page.goto('/movie/550');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect.poll(() => requests.find(item => item.path === '/api/streaming/phantom/playback')?.body).toMatchObject({ source: 'videohub', strict_source: true, translation_id: 'voice-1' });
});

test('online series keeps the selected source and episode without a previous action', async ({ page }) => {
  const requests = await mockTitle(page);
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: /СЕРИЯ 2.*Эпизод 2/ }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect(page.getByRole('dialog', { name: /Онлайн-просмотр/ })).toBeVisible();
  await expect(page.locator('button[aria-label="Предыдущая серия"]:enabled')).toHaveCount(0);
  await expect.poll(() => requests.find(item => item.path === '/api/streaming/phantom/playback')?.body).toMatchObject({ source: 'phantom', season: 1, episode: 2 });
});

test('missing TMDB fields and similar results render honest empty states', async ({ page }) => {
  await mockTitle(page, { empty: true, similarError: true });
  await page.goto('/tv/1399');
  await expect(page.getByText('Описание пока недоступно.').first()).toBeVisible();
  await expect(page.getByText('Информация об актёрах пока недоступна.')).toBeVisible();
  await expect(page.getByText('Не удалось загрузить похожие произведения.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('TMDB error presents a usable retry state for a series', async ({ page }) => {
  await mockTitle(page, { detailError: true });
  await page.goto('/tv/1399');
  await expect(page.getByRole('heading', { name: 'Сериал недоступен' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
});

test('empty season disables playback and delayed prior season cannot replace current episodes', async ({ page }) => {
  await mockTitle(page, { emptyEpisodesSeason: 1, delayedEpisodesSeason: 2 });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await expect(page.getByText('Серий для этого сезона пока нет.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Смотреть онлайн' })).toBeDisabled();
  const season = page.locator('.jellyfin-availability select').first();
  await season.selectOption('2');
  await season.selectOption('3');
  await expect(page.getByRole('button', { name: /СЕРИЯ 3.*3 сезон/ })).toBeVisible();
  await page.waitForTimeout(650);
  await expect(page.getByRole('button', { name: /СЕРИЯ 3.*3 сезон/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /2 сезон/ })).toHaveCount(0);
});

test('source error offers retry and a broken backdrop keeps readable hero', async ({ page }) => {
  await mockTitle(page, { onlineError: true, brokenBackdrop: true });
  await page.goto('/movie/550');
  await expect(page.locator('.title-backdrop')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Пределы ночи' })).toBeVisible();
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await expect(page.getByText('Phantom, VideoHUB и Rezka временно недоступны')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
});
