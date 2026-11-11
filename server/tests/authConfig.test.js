const assert = require('node:assert/strict');
const test = require('node:test');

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
