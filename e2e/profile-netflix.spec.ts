import { expect, test, type Page } from '@playwright/test';

type MockUser = { id: number; username: string; email: string; avatar_url: string | null; is_admin: boolean; jellyfin_enabled: boolean; preferred_streaming_source: 'phantom' | 'videohub' | 'rezka'; english_subtitles_enabled: boolean };
const ordinary: MockUser = { id: 1, username: 'Александр Киновед', email: 'viewer@example.test', avatar_url: null, is_admin: false, jellyfin_enabled: false, preferred_streaming_source: 'phantom', english_subtitles_enabled: false };
const admin: MockUser = { ...ordinary, id: 2, username: 'Администратор', is_admin: true, jellyfin_enabled: true };

async function mockProfile(page: Page, options: { user?: MockUser; statsError?: boolean; statsEmpty?: boolean; saveError?: boolean } = {}) {
  let user = { ...(options.user || ordinary) };
  let statsError = Boolean(options.statsError);
  let saveError = Boolean(options.saveError);
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body = request.postData() ? request.postDataJSON() as Record<string, unknown> : {};
    const json = (value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/auth/me') return json({ user });
    if (path === '/api/watched/stats') return statsError ? json({ error: 'Статистика недоступна' }, 503) : json(options.statsEmpty ? { total: 0, movies: 0, tv: 0, avgRating: 0 } : { total: 9, movies: 6, tv: 3, avgRating: 8.4 });
    if (path === '/api/auth/profile' && request.method() === 'PUT') {
      writes.push({ path, body });
      if (saveError) return json({ error: 'Не удалось сохранить' }, 503);
      user = { ...user, ...body };
      return json({ user });
    }
    if (path === '/api/auth/password' && request.method() === 'PUT') { writes.push({ path, body }); return json({ message: 'Пароль изменён' }); }
    if (path === '/api/lists/export') return json([]);
    if (path === '/api/lists/import') { writes.push({ path, body: { items: body } }); return json({ count: 2 }); }
    if (path === '/api/auth/logout') return json({ message: 'Вы вышли' });
    return json({});
  });
  return { writes, getUser: () => user, retryStats: () => { statsError = false; }, allowSave: () => { saveError = false; } };
}

test('desktop profile shows real watched counts and saves preferences', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'dark'));
  const data = await mockProfile(page);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: ordinary.username })).toBeVisible();
  await expect(page.getByText('6', { exact: true })).toBeVisible();
  await expect(page.getByText('3', { exact: true })).toBeVisible();
  await expect(page.getByText('8.4', { exact: true })).toBeVisible();
  await expect(page.getByText('Jellyfin', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'docs/screenshots/profile-netflix-desktop.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('radio', { name: /VideoHUB/ }).check();
  await expect(page.getByRole('radio', { name: /VideoHUB/ })).toBeChecked();
  await page.getByRole('checkbox', { name: /English subtitles/ }).check();
  await expect(page.getByRole('checkbox', { name: /English subtitles/ })).toBeChecked();
  expect(data.writes.map(item => item.body)).toEqual([{ preferred_streaming_source: 'videohub' }, { english_subtitles_enabled: true }]);
  await page.reload();
  await expect(page.getByRole('radio', { name: /VideoHUB/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /English subtitles/ })).toBeChecked();
});

test('account edit, password, import, export and theme keep existing actions', async ({ page }) => {
  const data = await mockProfile(page);
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Редактировать профиль' }).click();
  await page.getByRole('textbox', { name: 'Имя' }).fill('Новое имя');
  await page.getByRole('textbox', { name: 'Email' }).fill('new@example.test');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('heading', { name: 'Новое имя' })).toBeVisible();
  await page.getByLabel('Текущий пароль').fill('old-pass');
  await page.getByLabel('Новый пароль').fill('new-pass-123');
  await page.getByRole('button', { name: 'Изменить пароль' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Пароль изменён' })).toBeVisible();
  await page.getByRole('radio', { name: 'Светлая' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Экспорт данных' }).click();
  await page.locator('.profile-import input').setInputFiles({ name: 'list.json', mimeType: 'application/json', buffer: Buffer.from('[{},{}]') });
  await expect(page.getByRole('status').filter({ hasText: 'Импортировано 2 записи' })).toBeVisible();
  expect(data.writes.some(item => item.path === '/api/auth/password')).toBe(true);
  expect(data.writes.some(item => item.path === '/api/lists/import')).toBe(true);
});

test('admin sees Jellyfin permission and admin link, without a self-enable toggle', async ({ page }) => {
  await mockProfile(page, { user: admin });
  await page.goto('/profile');
  await expect(page.getByText('Доступ разрешён для вашего аккаунта')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Управление доступом пользователей' })).toHaveAttribute('href', '/admin/users');
  await expect(page.getByRole('checkbox', { name: /Jellyfin/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Включить Jellyfin/ })).toHaveCount(0);
});

test('admin with disabled Jellyfin sees access state without a self-enable control', async ({ page }) => {
  await mockProfile(page, { user: { ...admin, jellyfin_enabled: false } });
  await page.goto('/profile');
  await expect(page.getByText('Доступ для вашего аккаунта отключён')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Jellyfin/ })).toHaveCount(0);
});

test('empty watched statistics show real zero counts and no invented rating', async ({ page }) => {
  await mockProfile(page, { statsEmpty: true });
  await page.goto('/profile');
  await expect(page.locator('.profile-stats-grid strong')).toHaveText(['0', '0', '—']);
});

test('statistics and profile API errors are visible and retryable', async ({ page }) => {
  const data = await mockProfile(page, { statsError: true, saveError: true });
  await page.goto('/profile');
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось загрузить статистику' })).toBeVisible();
  await expect(page.locator('.profile-stats-grid')).toHaveCount(0);
  data.retryStats();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('.profile-stats-grid')).toBeVisible();
  await page.getByRole('radio', { name: /VideoHUB/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось сохранить' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Phantom/ })).toBeChecked();
  data.allowSave();
  await page.getByRole('radio', { name: /VideoHUB/ }).check();
  await expect(page.getByRole('radio', { name: /VideoHUB/ })).toBeChecked();
});

for (const width of [390, 320]) {
  test(`profile fits ${width}px mobile in light theme`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.addInitScript(() => localStorage.setItem('kinolike-theme', 'light'));
    await mockProfile(page, { user: { ...ordinary, jellyfin_enabled: true, username: 'Александр Киновед с очень длинным именем' } });
    await page.goto('/profile');
    await expect(page.getByRole('heading', { name: /Александр Киновед/ })).toBeVisible();
    await expect(page.getByText('Доступ разрешён для вашего аккаунта')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 320) {
      await page.screenshot({ path: 'docs/screenshots/profile-netflix-mobile.png', animations: 'disabled' });
      await page.screenshot({ path: 'docs/screenshots/profile-netflix-mobile-full.png', fullPage: true, animations: 'disabled' });
    }
  });
}
