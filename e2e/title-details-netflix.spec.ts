import { devices, expect, test, type Page } from '@playwright/test';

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

async function mockTitle(page: Page, options: { empty?: boolean; detailError?: boolean; similarError?: boolean; signedOut?: boolean; emptyEpisodesSeason?: number; delayedEpisodesSeason?: number; onlineError?: boolean; brokenBackdrop?: boolean; continueSource?: 'phantom' | 'videohub' | 'rezka'; playable?: boolean; segments?: boolean; savedPosition?: number; jellyfinPlaybackError?: boolean } = {}) {
  const requests: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  let jellyfinPlaybackAttempts = 0;
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    const body = request.postData() ? request.postDataJSON() as Record<string, unknown> : null;
    requests.push({ path, method: request.method(), body });
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (options.playable && (path === '/api/streaming/phantom/hls/fixture' || path === '/api/streaming/jellyfin/proxy')) return route.fulfill({ path: 'e2e/fixtures/player/stream.m3u8', contentType: 'application/vnd.apple.mpegurl' });
    if (options.playable && path.endsWith('/segment0.m2ts')) return route.fulfill({ path: 'e2e/fixtures/player/segment0.m2ts', contentType: 'video/mp2t' });
    if (options.playable && path.endsWith('/subtitle.vtt')) return route.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n00:00:00.500 --> 00:00:02.000\nLocal English subtitle\n' });
    if (options.segments && path === '/api/streaming/segments') return json({ intro: { start: 0, end: 2 }, credits: { start: 3, end: 4 } });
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
    if (path === '/api/streaming/phantom/playback') return json({ url: '/api/streaming/phantom/hls/fixture', type: 'm3u8', source: body?.source || 'phantom', ...(options.playable ? { subtitle: { url: '/api/streaming/phantom/subtitle.vtt' } } : {}) });
    if (path === '/api/streaming/phantom/episodes') { const season = Number(url.searchParams.get('season')); if (season === options.delayedEpisodesSeason) await new Promise(resolve => setTimeout(resolve, 500)); return json({ available: true, source: 'phantom', episodes: season === options.emptyEpisodesSeason ? [] : [1, 2, 3].map(episode => ({ episode, name: `Эпизод ${episode} · ${season} сезон` })) }); }
    if (path === '/api/streaming/progress') { const episode = Number(url.searchParams.get('episode')); return json({ position: options.savedPosition ?? (episode === 2 ? 3600 : episode === 3 ? 900 : 0), duration: options.savedPosition ? 12 : 3600, revision: 1, completed: options.savedPosition ? false : episode === 2, translationId: null }); }
    if (path === '/api/streaming/jellyfin/check') return json({ found: true, itemId: url.searchParams.get('media_type') === 'tv' ? 'series-1399' : 'movie-550', title: 'Jellyfin' });
    if (path === '/api/streaming/jellyfin/series/series-1399/seasons') return json({ seasons: [1, 2, 3].map(number => ({ id: `season-${number}`, number, name: `Сезон ${number}` })) });
    if (path.includes('/api/streaming/jellyfin/series/series-1399/seasons/')) { const season = Number(path.match(/season-(\d+)/)?.[1] || 1); return json({ episodes: [1, 2, 3].map(episode => ({ id: `s${season}e${episode}`, season, episode, seasonId: `season-${season}`, name: `Серия ${episode} · ${season} сезон` })) }); }
    if (path === '/api/streaming/jellyfin/series/series-1399/episodes') return json({ episodes: [1, 2, 3].flatMap(season => [1, 2, 3].map(episode => ({ id: `s${season}e${episode}`, season, episode, seasonId: `season-${season}`, name: `Серия ${episode} · ${season} сезон` }))) });
    if (path.startsWith('/api/streaming/jellyfin/progress/')) return json({ position: 60, duration: 240 });
    if (path.startsWith('/api/streaming/jellyfin/playback/')) { if (options.jellyfinPlaybackError && ++jellyfinPlaybackAttempts === 1) return json({ error: 'Jellyfin временно недоступен' }, 502); return json({ url: '/api/streaming/jellyfin/proxy?fixture=1', type: 'm3u8', mediaSourceId: 'source-1', playSessionId: `session-${path.split('/').at(-1)}`, startSeconds: Number(body?.startTimeTicks || 0) / 10_000_000, runtimeSeconds: 240, audioStreamIndex: 0, subtitleStreamIndex: -1, audioTracks: [{ index: 0, label: 'Original', codec: 'aac' }], subtitleTracks: [{ index: 1, label: 'English', codec: 'srt', language: 'eng' }], subtitleUrl: null, diagnostics: { item: '', browser: '', container: '', video: '', videoMode: '', audioMode: '', protocol: 'HLS', reasons: [] } }); }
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
        await expect(page.locator('.title-episode-section')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Смотреть онлайн' })).toBeEnabled();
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
  await expect(page.locator('.title-episode-section, .jellyfin-selectors select:has(option:text-is("Сезон 1"))')).toHaveCount(0);
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect(page.getByRole('dialog', { name: /Онлайн-просмотр/ })).toBeVisible();
  await page.getByRole('button', { name: 'Серии' }).click();
  await expect(page.getByRole('button', { name: /Серия 2.*Эпизод 2/ })).toBeVisible();
  await page.getByRole('button', { name: /Серия 2.*Эпизод 2/ }).click();
  await expect.poll(() => requests.filter(item => item.path === '/api/streaming/phantom/playback').at(-1)?.body).toMatchObject({ source: 'phantom', strict_source: true, season: 1, episode: 2 });
  await expect(page.getByText(/Сезон 1, серия 2/)).toBeVisible();
  await page.getByRole('button', { name: 'Следующая серия' }).click();
  await expect.poll(() => requests.filter(item => item.path === '/api/streaming/phantom/playback').at(-1)?.body).toMatchObject({ source: 'phantom', strict_source: true, season: 1, episode: 3 });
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

test('empty first season opens the first available episode and menu reports empty seasons', async ({ page }) => {
  const requests = await mockTitle(page, { emptyEpisodesSeason: 1 });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect.poll(() => requests.find(item => item.path === '/api/streaming/phantom/playback')?.body).toMatchObject({ season: 2, episode: 1 });
  await page.getByRole('button', { name: 'Серии' }).click();
  await page.getByRole('button', { name: 'Сезон 1' }).click();
  await expect(page.getByText('Серий для этого сезона пока нет.')).toBeVisible();
  await expect(page.locator('.title-episode-section')).toHaveCount(0);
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

test('Jellyfin switches season and episode inside the player without opening an online source', async ({ page }) => {
  const requests = await mockTitle(page, { playable: true });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить в Jellyfin' }).click();
  const jellyfin = page.locator('.jellyfin-availability').filter({ hasText: 'JELLYFIN' });
  await expect(jellyfin.getByText('Сериал найден')).toBeVisible();
  await expect(jellyfin.locator('.jellyfin-watch')).toBeEnabled();
  await jellyfin.locator('.jellyfin-watch').click();
  await expect(page.getByRole('dialog', { name: /Просмотр:/ })).toBeVisible();
  await page.getByRole('button', { name: 'Серии' }).click();
  await page.getByRole('button', { name: 'Сезон 2' }).click();
  await page.getByRole('button', { name: /Серия 3.*Серия 3/ }).click();
  await expect.poll(() => requests.find(item => item.path === '/api/streaming/jellyfin/playback/s2e3')?.body).toMatchObject({ season: 2, episode: 3 });
  await page.getByRole('button', { name: 'Настройки' }).click();
  await page.getByRole('button', { name: 'English' }).click();
  await expect.poll(() => requests.filter(item => item.path === '/api/streaming/jellyfin/playback/s2e3').at(-1)?.body?.subtitleStreamIndex).toBe(1);
  expect(requests.some(item => item.path === '/api/streaming/phantom/playback')).toBe(false);
  await expect(page.locator('.title-episode-section')).toHaveCount(0);
});

test('online stream error offers retry of the same provider', async ({ page }) => {
  const requests = await mockTitle(page);
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось воспроизвести поток' })).toBeVisible();
  const before = requests.filter(item => item.path === '/api/streaming/phantom/playback').length;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect.poll(() => requests.filter(item => item.path === '/api/streaming/phantom/playback').length).toBeGreaterThan(before);
  const latest = requests.filter(item => item.path === '/api/streaming/phantom/playback').at(-1);
  expect(latest?.body).toMatchObject({ source: 'phantom', strict_source: true, season: 1, episode: 1 });
});

test('Jellyfin PlaybackInfo error retries the same item and saved position', async ({ page }) => {
  // JellyfinPlayer is loaded only after Watch is pressed. Keep the chunk in
  // flight longer than the ordinary assertion timeout to cover that boundary.
  let playerChunkRequests = 0;
  await page.route(/\/assets\/JellyfinPlayer-[^/]+\.js(?:\?.*)?$/, async route => {
    playerChunkRequests += 1;
    await new Promise(resolve => setTimeout(resolve, 6_000));
    await route.continue();
  });
  const requests = await mockTitle(page, { playable: true, jellyfinPlaybackError: true });
  await page.goto('/movie/550');
  const jellyfin = page.locator('.jellyfin-availability').filter({ hasText: 'JELLYFIN' });
  await jellyfin.getByRole('button', { name: 'Проверить в Jellyfin' }).click();
  await expect(jellyfin.getByText('Фильм найден')).toBeVisible();
  await jellyfin.getByRole('button', { name: 'Смотреть', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Загружаем плеер' })).toBeVisible();
  await expect.poll(() => playerChunkRequests).toBe(1);
  // The explicit six-second network delay proves that this asynchronous
  // loading phase cannot be judged by the default five-second alert timeout.
  await expect(page.getByRole('status').filter({ hasText: 'Загружаем плеер' })).toBeHidden({ timeout: 12_000 });
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось начать воспроизведение' })).toBeVisible();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect.poll(() => requests.filter(item => item.path === '/api/streaming/jellyfin/playback/movie-550').length).toBe(2);
  const attempts = requests.filter(item => item.path === '/api/streaming/jellyfin/playback/movie-550');
  expect(attempts[1].body).toMatchObject({ tmdbId: 550, mediaType: 'movie', startTimeTicks: 600_000_000 });
  expect(requests.some(item => item.path === '/api/streaming/phantom/playback')).toBe(false);
});

test('online episode resumes from its saved position without changing provider', async ({ page }) => {
  const requests = await mockTitle(page, { playable: true, savedPosition: 7 });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(6);
  const playback = requests.find(item => item.path === '/api/streaming/phantom/playback');
  expect(playback?.body).toMatchObject({ source: 'phantom', season: 1, episode: 1 });
  expect(requests.some(item => item.path.startsWith('/api/streaming/jellyfin/playback/'))).toBe(false);
});

for (const source of ['phantom', 'videohub', 'rezka'] as const) {
  test(`${source} hides desktop controls only during idle playback`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockTitle(page, { playable: true, continueSource: source });
    await page.goto('/movie/550');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
    const video = dialog.locator('video');
    await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await video.evaluate(async element => { const media = element as HTMLVideoElement; media.muted = true; await media.play(); });
    await expect.poll(() => video.evaluate(element => !(element as HTMLVideoElement).paused)).toBe(true);
    await dialog.dispatchEvent('pointermove');
    await expect(dialog).toHaveClass(/controls-visible/);
    if (source === 'phantom') await dialog.screenshot({ path: 'docs/screenshots/kl15-4-controls-visible.png', animations: 'disabled' });
    await expect(dialog).toHaveClass(/controls-hidden/, { timeout: 5000 });
    await expect.poll(() => dialog.locator('.art-bottom').evaluate(element => getComputedStyle(element).opacity)).toBe('0');
    await expect.poll(() => dialog.locator('.player-netflix-heading').evaluate(element => getComputedStyle(element).opacity)).toBe('0');
    await expect.poll(() => dialog.locator('.player-netflix-toolbar').evaluate(element => getComputedStyle(element).opacity)).toBe('0');
    expect(await video.evaluate(element => getComputedStyle(element).cursor)).toBe('none');
    if (source === 'phantom') await dialog.screenshot({ path: 'docs/screenshots/kl15-4-controls-hidden.png', animations: 'disabled' });
    const stage = await dialog.locator('.jellyfin-player-stage').boundingBox();
    if (!stage) throw new Error('Player stage is missing');
    await page.mouse.move(stage.x + stage.width * .4, stage.y + stage.height * .4);
    await expect(dialog).toHaveClass(/controls-visible/);
    await expect.poll(() => dialog.locator('.player-netflix-heading').evaluate(element => getComputedStyle(element).opacity)).toBe('1');
    await expect(dialog.locator('.art-bottom').getByRole('button', { name: 'Полный экран' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(dialog).toHaveClass(/controls-visible/);
    await video.evaluate(element => (element as HTMLVideoElement).pause());
    await expect(dialog).toHaveClass(/controls-visible/);
    await page.waitForTimeout(3200);
    await expect(dialog).toHaveClass(/controls-visible/);
    await dialog.getByRole('button', { name: 'Настройки' }).click();
    await video.evaluate(async element => { const media = element as HTMLVideoElement; await media.play(); });
    await page.waitForTimeout(3200);
    await expect(dialog.getByRole('complementary', { name: 'Настройки воспроизведения' })).toBeVisible();
    await expect(dialog).toHaveClass(/controls-visible/);
  });
}

test('Jellyfin hides desktop controls in fullscreen and restores them on keyboard activity', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockTitle(page, { playable: true });
  await page.goto('/movie/550');
  const jellyfin = page.locator('.jellyfin-availability').filter({ hasText: 'JELLYFIN' });
  await jellyfin.getByRole('button', { name: 'Проверить в Jellyfin' }).click();
  await jellyfin.getByRole('button', { name: 'Смотреть', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Просмотр:/ });
  const video = dialog.locator('video');
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await video.evaluate(async element => { const media = element as HTMLVideoElement; media.muted = true; await media.play(); });
  await dialog.getByRole('button', { name: 'Полный экран' }).click();
  await expect.poll(() => dialog.evaluate(element => document.fullscreenElement === element || element.classList.contains('player-fullscreen-fallback'))).toBe(true);
  await expect(dialog).toHaveClass(/controls-hidden/, { timeout: 5000 });
  await page.keyboard.press('ArrowRight');
  await expect(dialog).toHaveClass(/controls-visible/);
  await video.evaluate(element => (element as HTMLVideoElement).pause());
  await page.waitForTimeout(3200);
  await expect(dialog).toHaveClass(/controls-visible/);
});

test('touch playback and the episode menu keep controls available', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  try {
    await mockTitle(page, { playable: true });
    await page.goto('/tv/1399');
    await page.getByRole('button', { name: 'Проверить онлайн' }).tap();
    await page.getByRole('button', { name: 'Смотреть онлайн' }).tap();
    const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
    const video = dialog.locator('video');
    await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await video.evaluate(async element => { const media = element as HTMLVideoElement; media.muted = true; await media.play(); });
    await page.waitForTimeout(3200);
    await expect(dialog).toHaveClass(/controls-visible/);
    await dialog.getByRole('button', { name: 'Серии' }).tap();
    await page.waitForTimeout(3200);
    await expect(dialog.getByRole('complementary', { name: 'Выбор серии' })).toBeVisible();
    await expect(dialog).toHaveClass(/controls-visible/);
  } finally { await context.close(); }
});

test('Escape closes a menu before the player and restores focus', async ({ page }) => {
  await mockTitle(page, { playable: true });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  const watch = page.getByRole('button', { name: 'Смотреть онлайн' });
  await watch.click();
  const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
  await expect(dialog.getByRole('button', { name: 'Закрыть плеер' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Серии' }).click();
  await expect(dialog.getByRole('button', { name: 'Закрыть меню' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: 'Серии' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Закрыть меню' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(watch).toBeFocused();
});

for (const [name, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844], ['mobile-320', 320, 568]] as const) {
  test(`player ${name} layout and screenshot with local HLS`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await mockTitle(page, { playable: true });
    await page.goto('/tv/1399');
    await page.getByRole('button', { name: 'Проверить онлайн' }).click();
    await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
    const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
    await expect(dialog).toBeVisible();
    await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await page.locator('video').evaluate(video => (video as HTMLVideoElement).pause());
    await dialog.getByRole('button', { name: 'Настройки' }).click();
    await dialog.getByLabel('Скорость').selectOption('1.25');
    await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).playbackRate)).toBe(1.25);
    await expect(dialog.getByRole('button', { name: 'English' })).toBeVisible();
    await dialog.getByRole('button', { name: 'English' }).click();
    await expect(dialog.locator('video track[srclang="en"]')).toHaveCount(1);
    await expect.poll(() => dialog.locator('video track[srclang="en"]').evaluate(track => (track as HTMLTrackElement).track.mode)).toBe('showing');
    await dialog.getByRole('button', { name: 'Закрыть меню' }).click();
    await dialog.getByRole('button', { name: 'Серии' }).click();
    await expect(dialog.getByRole('button', { name: /Серия 1.*Эпизод 1/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `docs/screenshots/player-netflix-${name}.png`, animations: 'disabled' });
  });
}

test('fullscreen keeps title and episode controls visible and first Escape exits only fullscreen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockTitle(page, { playable: true });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
  await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await page.locator('video').evaluate(video => (video as HTMLVideoElement).pause());
  await expect(dialog.locator('.art-bottom').getByRole('button', { name: 'Полный экран' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Полный экран' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement) || Boolean(document.querySelector('.player-fullscreen-fallback')))).toBe(true);
  await expect(dialog.getByRole('heading', { name: 'Северная линия' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Серии' })).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/player-netflix-fullscreen.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement) || Boolean(document.querySelector('.player-fullscreen-fallback')))).toBe(false);
});

test('iPhone portrait fullscreen rotates the inline player and keeps episode controls touchable', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  try {
    const requests = await mockTitle(page, { playable: true });
    await page.goto('/tv/1399');
    await page.getByRole('button', { name: 'Проверить онлайн' }).tap();
    await page.getByRole('button', { name: 'Смотреть онлайн' }).tap();
    const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
    const video = dialog.locator('video');
    await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).readyState)).toBeGreaterThan(0);

    await expect(dialog.locator('.art-bottom').getByRole('button', { name: 'Полный экран' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Полный экран' }).tap();
    await expect(dialog).toHaveClass(/player-ios-landscape.*player-ios-rotated/);
    const viewport = page.viewportSize()!;
    const rect = await dialog.boundingBox();
    expect(rect).not.toBeNull();
    expect(Math.abs(rect!.width - viewport.width)).toBeLessThan(2);
    expect(Math.abs(rect!.height - viewport.height)).toBeLessThan(2);
    expect(Math.abs(rect!.x)).toBeLessThan(2);
    expect(Math.abs(rect!.y)).toBeLessThan(2);
    expect(await video.evaluate(element => getComputedStyle(element).objectFit)).toBe('contain');
    expect(await video.evaluate(element => (element as HTMLVideoElement).videoWidth)).toBeGreaterThan(0);
    await dialog.getByRole('button', { name: 'Настройки' }).tap();
    await dialog.getByLabel('Формат кадра').selectOption('16:9');
    await dialog.getByRole('button', { name: 'English' }).tap();
    await expect(dialog.locator('video track[srclang="en"]')).toHaveCount(1);
    await expect.poll(() => dialog.locator('video track[srclang="en"]').evaluate(track => (track as HTMLTrackElement).track.mode)).toBe('showing');
    await dialog.getByRole('button', { name: 'Закрыть меню' }).tap();
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();

    await dialog.getByRole('button', { name: 'Серии' }).tap();
    await expect(dialog.getByRole('complementary', { name: 'Выбор серии' })).toBeVisible();
    await dialog.getByRole('button', { name: /Серия 2.*Эпизод 2/ }).tap();
    await expect.poll(() => requests.filter(item => item.path === '/api/streaming/phantom/playback').at(-1)?.body).toMatchObject({ season: 1, episode: 2 });
    await expect(dialog.getByText(/Сезон 1, серия 2/)).toBeVisible();

    // An actual device rotation must remove the CSS transform while keeping
    // the custom fullscreen controls available in the wider visual viewport.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(dialog).toHaveClass(/player-ios-landscape/);
    await expect(dialog).not.toHaveClass(/player-ios-rotated/);
    await page.setViewportSize({ width: 390, height: 664 });
    await expect(dialog).toHaveClass(/player-ios-rotated/);
    await dialog.getByRole('button', { name: 'Выйти из полноэкранного режима' }).tap();
    await expect(dialog).not.toHaveClass(/player-ios-landscape/);
    expect(await dialog.evaluate(element => getComputedStyle(element).transform)).toBe('none');
    await expect(video).toBeVisible();
  } finally { await context.close(); }
});

test('iPhone Safari uses native video fullscreen when available and restores the Artplayer button on exit', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => {
      const video = HTMLVideoElement.prototype as HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitExitFullscreen?: () => void };
      video.webkitEnterFullscreen = function () {
        document.documentElement.dataset.nativeVideoFullscreen = 'entered';
        this.dispatchEvent(new Event('webkitbeginfullscreen'));
      };
      video.webkitExitFullscreen = function () {
        document.documentElement.dataset.nativeVideoFullscreen = 'exited';
        this.dispatchEvent(new Event('webkitendfullscreen'));
      };
    });
    await mockTitle(page, { playable: true });
    await page.goto('/movie/550');
    await page.getByRole('button', { name: 'Проверить онлайн' }).tap();
    await page.getByRole('button', { name: 'Смотреть онлайн' }).tap();
    const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
    const button = dialog.locator('.art-bottom .player-art-fullscreen');
    await expect(button).toBeVisible();
    await button.tap();
    await expect(page.locator('html')).toHaveAttribute('data-native-video-fullscreen', 'entered');
    await expect(dialog).not.toHaveClass(/player-ios-landscape/);
    await expect(button).toHaveAttribute('aria-label', 'Выйти из полноэкранного режима');
    await dialog.locator('video').evaluate(video => video.dispatchEvent(new Event('webkitendfullscreen')));
    await expect(button).toHaveAttribute('aria-label', 'Полный экран');
  } finally { await context.close(); }
});

test('iPhone Jellyfin player uses the same touchable landscape dialog', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  try {
    await mockTitle(page, { playable: true });
    await page.goto('/tv/1399');
    const panel = page.locator('.jellyfin-availability').filter({ hasText: 'JELLYFIN' });
    await panel.getByRole('button', { name: 'Проверить в Jellyfin' }).tap();
    await panel.getByRole('button', { name: 'Смотреть', exact: true }).tap();
    const dialog = page.getByRole('dialog', { name: 'Просмотр: Северная линия' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.art-bottom').getByRole('button', { name: 'Полный экран' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Полный экран' }).tap();
    await expect(dialog).toHaveClass(/player-ios-landscape.*player-ios-rotated/);
    await dialog.getByRole('button', { name: 'Серии' }).tap();
    await expect(dialog.getByRole('complementary', { name: 'Выбор серии' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Закрыть меню' }).tap();
    await dialog.getByRole('button', { name: 'Выйти из полноэкранного режима' }).tap();
    await expect(dialog).not.toHaveClass(/player-ios-landscape/);
    await expect(dialog.locator('video')).toBeVisible();
  } finally { await context.close(); }
});

test('Android TV keeps native dialog fullscreen', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    userAgent: 'Mozilla/5.0 (Linux; Android 11; Android TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();
  try {
    await mockTitle(page, { playable: true });
    await page.goto('/tv/1399');
    await page.getByRole('button', { name: 'Проверить онлайн' }).click();
    await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
    const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
    await dialog.getByRole('button', { name: 'Полный экран' }).click();
    await expect.poll(() => dialog.evaluate(element => document.fullscreenElement === element)).toBe(true);
    await expect(dialog).not.toHaveClass(/player-ios-landscape/);
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  } finally { await context.close(); }
});

test('real Kino API segment markers produce usable skip controls inside Artplayer', async ({ page }) => {
  const requests = await mockTitle(page, { playable: true, segments: true });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await page.locator('video').evaluate(video => { const media = video as HTMLVideoElement; media.pause(); media.currentTime = 0.5; });
  await expect(page.getByRole('button', { name: 'Пропустить заставку' })).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/player-netflix-skip.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Пропустить заставку' }).click();
  await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(1.8);
  expect(requests.some(item => item.path === '/api/streaming/segments')).toBe(true);
});

test('skip control remains reachable at 320px without covering episode navigation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await mockTitle(page, { playable: true, segments: true });
  await page.goto('/tv/1399');
  await page.getByRole('button', { name: 'Проверить онлайн' }).click();
  await page.getByRole('button', { name: 'Смотреть онлайн' }).click();
  await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await page.locator('video').evaluate(video => { const media = video as HTMLVideoElement; media.pause(); media.currentTime = 0.5; });
  const skip = page.getByRole('button', { name: 'Пропустить заставку' });
  await expect(skip).toBeVisible();
  await expect(page.getByRole('button', { name: 'Серии' })).toBeVisible();
  const skipBox = await skip.boundingBox();
  const navigationBox = await page.getByRole('button', { name: 'Серии' }).boundingBox();
  await page.screenshot({ path: 'docs/screenshots/player-netflix-skip-mobile.png', animations: 'disabled' });
  expect(skipBox && navigationBox && (skipBox.y + skipBox.height <= navigationBox.y || navigationBox.y + navigationBox.height <= skipBox.y)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
