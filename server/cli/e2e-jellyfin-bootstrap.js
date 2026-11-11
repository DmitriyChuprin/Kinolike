const fs = require('fs');

const baseUrl = String(process.env.JELLYFIN_URL || '');
const username = String(process.env.E2E_JELLYFIN_USERNAME || '');
const password = String(process.env.E2E_JELLYFIN_PASSWORD || '');
const output = '/runtime/jellyfin.env';

if (!/^http:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(baseUrl) || !username || !password) {
  throw new Error('Invalid isolated Jellyfin bootstrap configuration');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clientHeader = 'MediaBrowser Client="KinoLike E2E", Device="Docker", DeviceId="kinolike-e2e-bootstrap", Version="1.0.0"';

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-Emby-Authorization': clientHeader, ...(options.headers || {}) },
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) throw new Error(`${path} returned ${response.status}: ${typeof body === 'string' ? body.slice(0, 160) : ''}`);
  return body;
}

async function waitForStartup() {
  let lastError;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { return await request('/Startup/Configuration'); } catch (error) {
      // A configured Jellyfin correctly protects the startup endpoint with
      // 401. It is nevertheless ready for AuthenticateByName, so this makes
      // the isolated bootstrap safely repeatable after an app-only restart.
      if (String(error.message || '').includes('returned 401')) return null;
      lastError = error; await sleep(1000);
    }
  }
  throw lastError || new Error('Jellyfin did not start');
}

async function authenticate() {
  return request('/Users/AuthenticateByName', {
    method: 'POST', body: JSON.stringify({ Username: username, Pw: password }),
  });
}

async function createLibraries(token) {
  const auth = { 'X-Emby-Token': token };
  const existing = await request('/Library/VirtualFolders', { headers: auth });
  const names = new Set((Array.isArray(existing) ? existing : existing?.VirtualFolders || []).map((item) => item.Name));
  for (const [name, type, mediaPath] of [
    ['KinoLike E2E Movies', 'movies', '/media/movies'],
    ['KinoLike E2E TV', 'tvshows', '/media/tv'],
  ]) {
    if (names.has(name)) continue;
    await request(`/Library/VirtualFolders?name=${encodeURIComponent(name)}&collectionType=${type}&paths=${encodeURIComponent(mediaPath)}&refreshLibrary=true`, {
      method: 'POST', headers: auth, body: '{}',
    });
  }
  await request('/Library/Refresh', { method: 'POST', headers: auth });
}

async function createApiKey(token) {
  try {
    const result = await request('/Auth/Keys?app=KinoLike%20E2E', { method: 'POST', headers: { 'X-Emby-Token': token } });
    const key = typeof result === 'string' ? result : result?.AccessToken || result?.Key;
    if (typeof key === 'string' && key) return key;
  } catch (_) { /* test user token below is a supported X-Emby-Token */ }
  return token;
}

(async () => {
  await waitForStartup();
  let authenticated;
  try {
    authenticated = await authenticate();
  } catch (_) {
    await request('/Startup/Configuration', {
      method: 'POST',
      body: JSON.stringify({ UICulture: 'en-US', MetadataCountryCode: 'US', PreferredMetadataLanguage: 'en' }),
    });
    await request('/Startup/User');
    try {
      await request('/Startup/User', { method: 'POST', body: JSON.stringify({ Name: username, Password: password }) });
    } catch (_) {
      await request('/Users/New', { method: 'POST', body: JSON.stringify({ Name: username, Password: password }) });
    }
    await request('/Startup/Complete', { method: 'POST', body: '{}' });
    authenticated = await authenticate();
  }
  if (!authenticated?.AccessToken) throw new Error('Jellyfin returned no test user token');
  await createLibraries(authenticated.AccessToken);
  const apiKey = await createApiKey(authenticated.AccessToken);
  fs.writeFileSync(output, `JELLYFIN_URL=${baseUrl}\nJELLYFIN_API_KEY=${apiKey}\nJELLYFIN_USER_TOKEN=${authenticated.AccessToken}\n`, { mode: 0o600 });
  console.log('Isolated Jellyfin bootstrap complete');
})().catch((error) => { console.error(`Jellyfin bootstrap failed: ${error.message}`); process.exitCode = 1; });
