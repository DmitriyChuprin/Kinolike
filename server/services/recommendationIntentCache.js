const { waitFor } = require('./recommendationRuntime');

const TTL_MS = Math.max(60_000, Number(process.env.AI_INTENT_CACHE_TTL_MS) || 12 * 60 * 60 * 1000);
const MAX_ENTRIES = Math.max(10, Number(process.env.AI_INTENT_CACHE_MAX_ENTRIES) || 200);
const VERSION = 'intent-v1-parser-v1';
const values = new Map();
const inFlight = new Map();

function keyFor(query) { return `${VERSION}:${String(query).trim().toLocaleLowerCase().replace(/\s+/g, ' ')}`; }

function prune(now = Date.now()) {
  for (const [key, entry] of values) if (entry.expiresAt <= now) values.delete(key);
  while (values.size > MAX_ENTRIES) values.delete(values.keys().next().value);
}

function getOrParse(query, parse, { signal } = {}) {
  const key = keyFor(query); const now = Date.now(); const cached = values.get(key);
  if (cached?.expiresAt > now) return waitFor(Promise.resolve(cached.intent), signal);
  if (!inFlight.has(key)) {
    const work = Promise.resolve().then(parse).then((intent) => {
      // Only fully normalized successful parses are cacheable.
      if (!intent) throw new Error('Intent parser returned no intent');
      values.set(key, { intent, expiresAt: Date.now() + TTL_MS }); prune(); return intent;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, work);
  }
  // A cancelling HTTP caller only stops waiting; the shared parse remains for
  // other callers and may populate the cache on success.
  return waitFor(inFlight.get(key), signal);
}

function clearForTests() { values.clear(); inFlight.clear(); }
module.exports = { getOrParse, keyFor, clearForTests, __test: { values, inFlight } };
