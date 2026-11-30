import { expect, test, type Page } from '@playwright/test';

type Viewer = { id: number; username: string; email: string } | null;
const users = {
  a: { id: 1, username: 'User A', email: 'a@example.test' },
  b: { id: 2, username: 'User B', email: 'b@example.test' },
  c: { id: 3, username: 'User C', email: 'c@example.test' },
};
const title = (owner: string) => `PRIVATE ${owner}`;
const movie = (owner: string) => ({ id: owner === 'A' ? 101 : owner === 'B' ? 102 : owner === 'C' ? 103 : 104,
  title: title(owner), release_date: '2026-11-20', backdrop_path: `/${owner}.jpg`, poster_path: `/${owner}.jpg` });

async function fixture(page: Page, initial: Viewer, options: { delayedFirstOwner?: string; holdFirstOwner?: boolean; slowAuthMs?: number; rejectRecommendation?: boolean; wrongFirstOwner?: boolean; delayedPersonal?: boolean; delayedProfile?: boolean; rejectProfile?: boolean; failLogout?: boolean } = {}) {
  let viewer = initial;
  let featuredRequests = 0;
  const initialId = initial?.id ?? null;
  if (options.delayedFirstOwner) {
    // This synthetic fetch ignores AbortSignal to prove the response guard works on its own.
    await page.addInitScript(({ owner, viewerId, hold }) => {
      const original = window.fetch.bind(window);
      let first = true;
      window.fetch = (input, init) => {
        if (first && String(input).includes('/api/home/featured')) {
          first = false;
          init?.signal?.addEventListener('abort', () => {
            const state = window as typeof window & { __featuredAborts?: number };
            state.__featuredAborts = (state.__featuredAborts || 0) + 1;
          });
          return new Promise<Response>(resolve => {
            const release = () => resolve(new Response(JSON.stringify({
              results: [{ id: owner === 'A' ? 101 : 104, title: `PRIVATE ${owner}`, release_date: '2026-11-20', backdrop_path: `/${owner}.jpg` }], viewerId,
            }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
            if (hold) (window as typeof window & { __releaseFeatured?: () => void }).__releaseFeatured = release;
            else setTimeout(release, 1400);
          });
        }
        return original(input, init);
      };
    }, { owner: options.delayedFirstOwner, viewerId: initialId, hold: options.holdFirstOwner });
  }
  if (initial) await page.addInitScript(() => localStorage.setItem('authToken', 'fixture-token'));
  await page.addInitScript(() => {
    (window as typeof window & { __privacyViolations?: string[] }).__privacyViolations = [];
    const check = () => {
      const text = document.body?.textContent || '';
      const current = document.querySelector('.profile-name')?.textContent || (document.querySelector('.topbar-login') ? 'guest' : 'loading');
      for (const owner of ['A', 'B', 'C', 'GUEST']) {
        if (text.includes(`PRIVATE ${owner}`) && current !== `User ${owner}` && !(owner === 'GUEST' && current === 'guest')) {
          (window as typeof window & { __privacyViolations: string[] }).__privacyViolations.push(`${current}:${owner}`);
        }
      }
    };
    const observe = () => {
      if (!document.documentElement) { setTimeout(observe, 0); return; }
      new MutationObserver(check).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      check();
    };
    observe();
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'private, no-store' }, body: JSON.stringify(body) });
    if (path === '/api/auth/me') {
      if (options.slowAuthMs) await new Promise(resolve => setTimeout(resolve, options.slowAuthMs));
      return viewer ? json({ user: viewer }) : json({ error: 'No session' }, 401);
    }
    if (path === '/api/auth/logout') {
      if (options.failLogout) return json({ error: 'Service unavailable' }, 503);
      viewer = null; return json({ message: 'ok' });
    }
    if (path === '/api/auth/profile' && options.rejectProfile) return json({ code: 'INVALID_TOKEN', error: 'Session expired' }, 401);
    if (path === '/api/auth/profile' && options.delayedProfile) {
      await new Promise(resolve => setTimeout(resolve, 1200));
      return json({ user: users.a });
    }
    if (path === '/api/auth/login') {
      const email = route.request().postDataJSON().email;
      viewer = email === users.b.email ? users.b : users.c;
      return json({ user: viewer });
    }
    if (path === '/api/home/featured') {
      featuredRequests += 1;
      if (options.wrongFirstOwner && featuredRequests === 1) return json({ results: [movie('A')], viewerId: 1 });
      const owner = viewer ? viewer.username.slice(-1) : 'GUEST';
      return json({ results: [movie(owner)], viewerId: viewer?.id ?? null });
    }
    if (path === '/api/recommendations' && options.rejectRecommendation && viewer?.id === 1) {
      await new Promise(resolve => setTimeout(resolve, 500));
      return json({ code: 'INVALID_TOKEN', error: 'Expired' }, 401);
    }
    if (path === '/api/tmdb/image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' });
    if (path === '/api/tmdb/genres') return json({ movie: [], tv: [] });
    if (options.delayedPersonal && /^\/api\/(recommendations|lists|home\/premieres\/movies|streaming\/progress\/continue)/.test(path)) {
      const owner = viewer ? viewer.username.slice(-1) : 'GUEST';
      if (owner === 'A') await new Promise(resolve => setTimeout(resolve, 1100));
      if (path === '/api/recommendations') return json({ recommendations: [{ tmdb_id: movie(owner).id, media_type: 'movie', ...movie(owner) }] });
      if (path === '/api/lists') return json({ items: [{ id: 901, tmdb_id: movie(owner).id, media_type: 'movie', status: 'want_to_watch', details: movie(owner) }] });
      if (path === '/api/home/premieres/movies') return json({ items: [{ ...movie(owner), media_type: 'movie', _premiere_country: 'foreign', _premiere_source: 'kino' }] });
      return json({ items: [{ tmdbId: movie(owner).id, mediaType: 'movie', season: null, episode: null, position: 10, duration: 100, translationId: null, source: 'phantom', updatedAt: '2026-11-20T00:00:00Z' }] });
    }
    if (path === '/api/home/new-episodes' || path === '/api/streaming/progress/continue' || path === '/api/trending/streaming' || path === '/api/lists') return json({ items: [] });
    if (path === '/api/recommendations') return json({ recommendations: [] });
    if (/^\/api\/tmdb\/movie\/10[1-4]$/.test(path)) return json(movie(viewer ? viewer.username.slice(-1) : 'GUEST'));
    return json({ results: [], items: [] });
  });
  return { featuredRequests: () => featuredRequests };
}

async function logout(page: Page) {
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.locator('.topbar-login')).toBeVisible();
}
async function login(page: Page, user: Viewer) {
  if (!user) throw new Error('Expected user');
  await page.locator('.topbar-login').click();
  await page.getByPlaceholder('Email').fill(user.email);
  await page.getByPlaceholder('Пароль').fill('fixture-password');
  await page.getByRole('button', { name: /Войти/ }).click();
  await expect(page.locator('.profile-name')).toHaveText(user.username);
}
async function noLeak(page: Page) {
  expect(await page.evaluate(() => (window as typeof window & { __privacyViolations?: string[] }).__privacyViolations || [])).toEqual([]);
}

test('A logout discards a delayed personalized preload even when abort is ignored', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { delayedFirstOwner: 'A', holdFirstOwner: true });
  await page.goto('/');
  await expect(page.locator('.profile-name')).toHaveText('User A');
  await expect.poll(() => page.evaluate(() => Boolean((window as typeof window & { __releaseFeatured?: () => void }).__releaseFeatured))).toBe(true);
  await logout(page);
  expect(await page.evaluate(() => (window as typeof window & { __featuredAborts?: number }).__featuredAborts || 0)).toBe(1);
  await page.evaluate(() => (window as typeof window & { __releaseFeatured?: () => void }).__releaseFeatured?.());
  await expect(page.getByRole('heading', { name: title('GUEST') })).toBeVisible();
  await expect(page.getByText(title('A'))).toHaveCount(0);
  await noLeak(page);
});

test('personalized preload never appears before the account is confirmed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { delayedFirstOwner: 'A', slowAuthMs: 4000 });
  await page.goto('/');
  await page.waitForTimeout(2100);
  await noLeak(page);
  await expect(page.getByText(title('A'))).toHaveCount(0);
  await expect(page.locator('.profile-name')).toHaveText('User A');
  await expect(page.getByRole('heading', { name: title('A') })).toBeVisible();
  await noLeak(page);
});

test('A to B to C never reuses earlier account data or the guest preload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await fixture(page, users.a, { delayedFirstOwner: 'A' });
  await page.goto('/');
  await logout(page);
  await login(page, users.b);
  await expect(page.getByRole('heading', { name: title('B'), level: 1 })).toBeVisible();
  await page.waitForTimeout(1600);
  await logout(page);
  await login(page, users.c);
  await expect(page.getByRole('heading', { name: title('C') })).toBeVisible();
  await expect(page.getByText(title('A'))).toHaveCount(0);
  await expect(page.getByText(title('B'))).toHaveCount(0);
  expect(state.featuredRequests()).toBeGreaterThanOrEqual(3);
  await noLeak(page);
});

test('guest preload cannot replace the banner after login', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, null, { delayedFirstOwner: 'GUEST' });
  await page.goto('/');
  await expect(page.locator('.topbar-login')).toBeVisible();
  await login(page, users.b);
  await expect(page.getByRole('heading', { name: title('B'), level: 1 })).toBeVisible();
  await page.waitForTimeout(1700);
  await expect(page.getByText(title('GUEST'))).toHaveCount(0);
  await noLeak(page);
});

test('HTTP 401 clears visible account data and does not restore it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { rejectRecommendation: true });
  await page.goto('/');
  await expect(page.locator('.topbar-login')).toBeVisible();
  await expect(page.getByText(title('A'))).toHaveCount(0);
  await page.waitForTimeout(600);
  await noLeak(page);
});

test('matching preload is consumed once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await fixture(page, users.a);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: title('A') })).toBeVisible();
  expect(state.featuredRequests()).toBe(1);
  await noLeak(page);
});

test('preload with a different viewer is rejected and refetched without a visible flash', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await fixture(page, users.b, { wrongFirstOwner: true });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: title('B'), level: 1 })).toBeVisible();
  expect(state.featuredRequests()).toBe(2);
  await expect(page.getByText(title('A'))).toHaveCount(0);
  await noLeak(page);
});

test('delayed recommendations, progress, premieres and lists cannot enter the next account', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { delayedPersonal: true });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: title('A') })).toBeVisible();
  await logout(page);
  await login(page, users.b);
  await expect(page.getByRole('heading', { name: title('B'), level: 1 })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByText(title('A'))).toHaveCount(0);
  await noLeak(page);
});

test('a delayed profile save cannot restore a user after logout', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { delayedProfile: true });
  await page.goto('/profile');
  await expect(page.locator('.profile-name')).toHaveText('User A');
  await page.getByRole('button', { name: 'Редактировать' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.waitForTimeout(1500);
  await expect(page.getByRole('heading', { name: 'С возвращением' })).toBeVisible();
  await expect(page.locator('.profile-name')).toHaveCount(0);
  await noLeak(page);
});

test('failed logout keeps the authenticated session and never shows private data as a guest', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { failLogout: true });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: title('A'), level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.locator('.profile-name')).toHaveText('User A');
  await expect(page.getByRole('heading', { name: title('A'), level: 1 })).toBeVisible();
  await noLeak(page);
});

test('profile HTTP 401 expires the session without restoring private data', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, users.a, { rejectProfile: true });
  await page.goto('/profile');
  await expect(page.locator('.profile-name')).toHaveText('User A');
  await page.getByRole('button', { name: 'Редактировать' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator('.profile-name')).toHaveCount(0);
  await noLeak(page);
});
