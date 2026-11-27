const jwt = require('jsonwebtoken');
const db = require('../db/database');

function getJwtSecret() {
  const configured = String(process.env.JWT_SECRET || '').trim();
  if (configured) return configured;
  // A predictable secret is acceptable only for a developer's local server.
  // Production must fail before it can issue or accept any token.
  if (process.env.NODE_ENV !== 'production') return 'dev_secret';
  throw new Error('JWT_SECRET must be configured in production');
}

function assertJwtConfigured() {
  const secret = getJwtSecret();
  if (process.env.NODE_ENV === 'production' && (secret.length < 32 || /^replace[_-]/i.test(secret))) {
    throw new Error('JWT_SECRET must contain at least 32 random characters in production');
  }
}

// Express не добавляет res.cookie/res.clearCookie самостоятельно. Не тянем
// отдельную зависимость только ради одной cookie: JWT также возвращается в
// JSON и используется клиентом через Authorization: Bearer.
function setTokenCookie(res, token) {
  const parts = [
    `token=${encodeURIComponent(token)}`,
    'Max-Age=604800',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

function clearTokenCookie(res) {
  res.append('Set-Cookie', [
    'token=',
    'Max-Age=0',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ].join('; '));
}

async function authMiddleware(req, res, next) {
  // Ищем токен в cookie или Authorization header
  const cookie = req.headers.cookie || '';
  const cookieMatch = cookie.match(/token=([^;]+)/);
  const authHeader = req.headers.authorization;
  const bearerMatch = authHeader && authHeader.match(/^Bearer\s+(.+)$/);
  
  // Приоритет Authorization: клиент может иметь устаревшую cookie после миграции
  // или смены домена/пути cookie.
  const token = (bearerMatch && bearerMatch[1]) || (cookieMatch && cookieMatch[1]);
  
  if (!token) {
    return res.status(401).json({ error: 'Необходима авторизация' });
  }
  
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    const { rows } = await db.query('SELECT token_version FROM users WHERE id = $1', [decoded.id]);
    if (!rows[0] || Number(decoded.token_version || 0) !== Number(rows[0].token_version || 0)) throw new Error('token version mismatch');
    req.user = decoded;
    // Backward-compatible migration: an old client may only have the JWT in
    // localStorage. The first authenticated request upgrades it to HttpOnly.
    if (bearerMatch && (!cookieMatch || cookieMatch[1] !== token)) setTokenCookie(res, token);
    next();
  } catch (err) {
    // Токен может остаться у браузера после смены JWT_SECRET или переноса
    // приложения. Удаляем его, чтобы следующий вход создал новую сессию.
    clearTokenCookie(res);
    return res.status(401).json({ error: 'Сессия истекла. Войдите снова.', code: 'INVALID_TOKEN' });
  }
}

// Опциональная авторизация — если токен есть, добавляем user, если нет — пропускаем
async function optionalAuth(req, res, next) {
  const cookie = req.headers.cookie || '';
  const cookieMatch = cookie.match(/token=([^;]+)/);
  const authHeader = req.headers.authorization;
  const bearerMatch = authHeader && authHeader.match(/^Bearer\s+(.+)$/);
  
  // Приоритет Authorization: клиент может иметь устаревшую cookie после миграции
  // или смены домена/пути cookie.
  const token = (bearerMatch && bearerMatch[1]) || (cookieMatch && cookieMatch[1]);
  
  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      const { rows } = await db.query('SELECT token_version FROM users WHERE id = $1', [decoded.id]);
      if (!rows[0] || Number(decoded.token_version || 0) !== Number(rows[0].token_version || 0)) return next();
      req.user = decoded;
    } catch (err) {
      // Игнорируем невалидный токен
    }
  }
  next();
}

module.exports = { authMiddleware, optionalAuth, setTokenCookie, clearTokenCookie, getJwtSecret, assertJwtConfigured };
