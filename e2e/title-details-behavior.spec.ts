import { expect, test, type Page } from '@playwright/test';

type ContinueItem = { tmdbId: number; mediaType: 'movie' | 'tv'; season: number | null; episode: number | null; position: number; duration: number; translationId: string | null; source: 'jellyfin' | 'phantom' | 'videohub' };
const movie = { id: 550, title: 'Фильм для проверки', release_date: '2024-01-01', vote_average: 8, poster_path: '/movie.jpg', backdrop_path: '/movie-wide.jpg', credits: { cast: [] } };
const series = { id: 1399, name: 'Сериал для проверки', first_air_date: '2024-01-01', number_of_seasons: 3, poster_path: '/series.jpg', backdrop_path: '/series-wide.jpg', credits: { cast: [] } };
const user = { id: 1, username: 'viewer', email: 'viewer@example.test', is_admin: false, jellyfin_enabled: true, preferred_streaming_source: 'phantom' };
const episode = { id: 'episode-00000025', name: 'Пятая серия', season: 2, episode: 5, seasonId: 'season-00000002' };

async function mockCatalog(page: Page, initial: ContinueItem[], options: { jellyfinFound?: boolean } = {}) {
  let items = [...initial];
  const requests: { path: string; method: string; body: Record<string, unknown> | null; query: string }[] = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = request.postDataJSON?.() as Record<string, unknown> | null;
    requests.push({ path, method: request.method(), body, query: url.search });
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#482b37"/></svg>' });
    if (path === '/api/auth/me') return json({ user });
    if (path === '/api/home/featured') return json({ results: [movie], viewerId: user.id });
    if (path === '/api/tmdb/trending/movie/week' || path === '/api/tmdb/movie/popular') return json({ results: [movie] });
    if (path === '/api/tmdb/trending/tv/week') return json({ results: [series] });
    if (path === '/api/tmdb/movie/now_playing' || path === '/api/tmdb/movie/upcoming' || path === '/api/tmdb/movie/top_rated') return json({ results: [] });
    if (path === '/api/home/russian-new') return json({ results: [] });
    if (path === '/api/tmdb/genres') return json({ movie: [], tv: [] });
    if (path === '/api/trending/streaming') return json({ service: 'kion', items: [] });
    if (path === '/api/recommendations') return json({ recommendations: [] });
    if (path === '/api/lists') return json({ items: [] });
    if (path.startsWith('/api/lists/item/')) return json({ item: null });
    if (path.startsWith('/api/streaming/link/')) return json({ link: null });
    if (path === '/api/streaming/progress/continue' && request.method() === 'GET') return json({ items });
    if (path === '/api/streaming/progress/continue' && request.method() === 'DELETE') {
      const id = Number(url.searchParams.get('tmdbId'));
      const season = Number(url.searchParams.get('season') || 0);
      const number = Number(url.searchParams.get('episode') || 0);
      items = items.filter(item => item.tmdbId !== id || (item.season || 0) !== season || (item.episode || 0) !== number);
      return json({ ok: true });
    }
    if (path === '/api/tmdb/movie/550') return json(movie);
    if (path === '/api/tmdb/tv/1399') return json(series);
    if (path === '/api/streaming/jellyfin/check') return json(options.jellyfinFound === false ? { found: false } : { found: true, itemId: url.searchParams.get('media_type') === 'tv' ? 'series-00001399' : 'movie-00000550', itemType: url.searchParams.get('media_type') === 'tv' ? 'Series' : 'Movie' });
    if (path === '/api/streaming/jellyfin/series/series-00001399/episodes') return json({ episodes: [{ id: 'episode-00000024', name: 'Четвёртая серия', season: 2, episode: 4, seasonId: 'season-00000002' }, episode] });
    if (path.startsWith('/api/streaming/jellyfin/progress/')) return json({ position: path.endsWith(episode.id) ? 900 : 1200, duration: 3600 });
    if (path.startsWith('/api/streaming/jellyfin/playback/')) return json({ url: '/api/streaming/jellyfin/proxy?fixture=1', type: 'm3u8', mediaSourceId: 'source-00000001', playSessionId: 'session-00000001', startSeconds: Number(body?.startTimeTicks || 0) / 10_000_000, runtimeSeconds: 3600, audioStreamIndex: null, subtitleStreamIndex: -1, audioTracks: [], subtitleTracks: [], subtitleUrl: null, diagnostics: { item: '', browser: '', container: '', video: '', audio: '', videoMode: '', audioMode: '', protocol: '', reasons: [] } });
    if (path === '/api/streaming/phantom/check') return json({ available: true, source: url.searchParams.get('source') || 'phantom', seasons: [2], voices: [{ id: 'saved-voice', name: 'Сохранённая' }] });
    if (path === '/api/streaming/phantom/episodes') return json({ available: true, source: url.searchParams.get('source') || 'phantom', episodes: [{ episode: 5, name: 'Пятая серия' }, { episode: 6, name: 'Шестая серия' }] });
    if (path === '/api/streaming/phantom/playback') return json({ url: '/api/streaming/phantom/hls/fixture', type: 'm3u8', source: body?.source || 'phantom' });
    if (path === '/api/streaming/progress') return json({ position: 900, duration: 3600, revision: 1, completed: false, translationId: 'saved-voice' });
    return json({});
  });
  return requests;
}

function saved(mediaType: 'movie' | 'tv', source: ContinueItem['source']): ContinueItem {
  return { tmdbId: mediaType === 'movie' ? 550 : 1399, mediaType, season: mediaType === 'tv' ? 2 : null, episode: mediaType === 'tv' ? 5 : null, position: 900, duration: 3600, translationId: source === 'jellyfin' ? null : 'saved-voice', source };
}

test('Jellyfin movie Continue opens its item at its saved position without online lookup', async ({ page }) => {
  const requests = await mockCatalog(page, [saved('movie', 'jellyfin')]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Продолжить: Фильм для проверки' }).click();
  await expect(page).toHaveURL(/\/movie\/550$/);
  await expect.poll(() => requests.find(item => item.path === '/api/streaming/jellyfin/playback/movie-00000550')?.body?.startTimeTicks).toBe(12_000_000_000);
  expect(requests.some(item => item.path.startsWith('/api/streaming/phantom/'))).toBe(false);
});

test('Jellyfin series Continue resolves exact S02E05 and restores that episode position', async ({ page }) => {
  const requests = await mockCatalog(page, [saved('tv', 'jellyfin')]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Продолжить: Сериал для проверки, 2 сезон · 5 серия' }).click();
  await expect(page).toHaveURL(/\/tv\/1399$/);
  await expect.poll(() => requests.find(item => item.path === `/api/streaming/jellyfin/playback/${episode.id}`)?.body?.startTimeTicks).toBe(9_000_000_000);
  const playback = requests.find(item => item.path === `/api/streaming/jellyfin/playback/${episode.id}`)?.body;
  expect(playback).toMatchObject({ tmdbId: 1399, mediaType: 'tv', season: 2, episode: 5 });
  expect(requests.some(item => item.path.startsWith('/api/streaming/phantom/'))).toBe(false);
});

test('unavailable Jellyfin stays on Jellyfin and presents source choice', async ({ page }) => {
  const requests = await mockCatalog(page, [saved('tv', 'jellyfin')], { jellyfinFound: false });
  await page.goto('/');
  await page.getByRole('button', { name: 'Продолжить: Сериал для проверки, 2 сезон · 5 серия' }).click();
  await expect(page.getByRole('alert')).toContainText('Не удалось открыть сохранённый поток');
  expect(requests.some(item => item.path.startsWith('/api/streaming/phantom/'))).toBe(false);
});

test('removing Jellyfin Continue survives reload and does not touch its catalog', async ({ page }) => {
  const requests = await mockCatalog(page, [saved('tv', 'jellyfin')]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Убрать «Сериал для проверки» из продолжения просмотра' }).click();
  await expect(page.getByText('Здесь появятся фильмы и сериалы')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Здесь появятся фильмы и сериалы')).toBeVisible();
  const removal = requests.find(item => item.path === '/api/streaming/progress/continue' && item.method === 'DELETE');
  expect(removal?.query).toContain('season=2');
  expect(removal?.query).toContain('episode=5');
  expect(requests.some(item => item.path.includes('/streaming/link/') && item.method === 'DELETE')).toBe(false);
});

for (const source of ['phantom', 'videohub'] as const) {
  test(`${source} Continue keeps provider, voice and episode without fallback`, async ({ page }) => {
    const requests = await mockCatalog(page, [saved('tv', source)]);
    await page.goto('/');
    await page.getByRole('button', { name: 'Продолжить: Сериал для проверки, 2 сезон · 5 серия' }).click();
    await expect.poll(() => requests.find(item => item.path === '/api/streaming/phantom/playback')?.body).toMatchObject({ source, strict_source: true, season: 2, episode: 5, translation_id: 'saved-voice' });
    for (const path of ['/api/streaming/phantom/check', '/api/streaming/phantom/episodes']) {
      const query = new URLSearchParams(requests.find(item => item.path === path)?.query);
      expect(query.get('source')).toBe(source);
      expect(query.get('strict_source')).toBe('1');
    }
    expect(requests.some(item => item.path.startsWith('/api/streaming/jellyfin/'))).toBe(false);
  });
}

test('VideoHUB Continue keeps the provider and voice after in-player episode selection', async ({ page }) => {
  const requests = await mockCatalog(page, [saved('tv', 'videohub')]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Продолжить: Сериал для проверки, 2 сезон · 5 серия' }).click();
  const dialog = page.getByRole('dialog', { name: /Онлайн-просмотр/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Серии' }).click();
  await dialog.getByRole('button', { name: /Серия 6.*Шестая серия/ }).click();
  await expect.poll(() => requests.filter(item => item.path === '/api/streaming/phantom/playback').at(-1)?.body).toMatchObject({ source: 'videohub', strict_source: true, season: 2, episode: 6, translation_id: 'saved-voice' });
  expect(requests.some(item => item.path.startsWith('/api/streaming/jellyfin/playback/'))).toBe(false);
});
