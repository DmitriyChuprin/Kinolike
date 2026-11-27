const assert = require('node:assert/strict');
const test = require('node:test');
const jwt = require('jsonwebtoken');
const db = require('../db/database');

function withAuth({ nodeEnv, jwtSecret }, run) {
  const oldEnv = process.env.NODE_ENV;
  const oldSecret = process.env.JWT_SECRET;
  if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv;
  if (jwtSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = jwtSecret;
  delete require.cache[require.resolve('../middleware/auth')];
  try {
    return run(require('../middleware/auth'));
  } finally {
    if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnv;
    if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
  }
}

test('production refuses a missing or placeholder JWT secret', () => {
  assert.throws(() => withAuth({ nodeEnv: 'production', jwtSecret: undefined }, (auth) => auth.assertJwtConfigured()), /JWT_SECRET/);
  assert.throws(() => withAuth({ nodeEnv: 'production', jwtSecret: 'replace_with_a_secret' }, (auth) => auth.assertJwtConfigured()), /32 random/);
});

test('production accepts a sufficiently long configured JWT secret', () => {
  assert.doesNotThrow(() => withAuth({ nodeEnv: 'production', jwtSecret: 'a'.repeat(32) }, (auth) => auth.assertJwtConfigured()));
});

test('a valid legacy bearer token replaces a different stale cookie', async () => {
  const auth = require('../middleware/auth');
  const token = jwt.sign({ id: 7, token_version: 0 }, auth.getJwtSecret());
  const originalQuery = db.query;
  db.query = async () => ({ rows: [{ token_version: 0 }] });
  const cookies = [];
  let nextCalled = false;
  try {
    await auth.authMiddleware({ headers: { authorization: `Bearer ${token}`, cookie: 'token=stale-other-user' } },
      { append(name, value) { if (name === 'Set-Cookie') cookies.push(value); } }, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert(cookies.some(value => value.startsWith(`token=${encodeURIComponent(token)};`)));
  } finally { db.query = originalQuery; }
});
