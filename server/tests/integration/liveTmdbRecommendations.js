/*
 * Test-only live verification of the real text-recommendation pipeline.
 * It refuses every database target other than the disposable Compose DB.
 * Secrets are consumed exclusively from the process environment and never
 * emitted into the report or console output.
 */
const fs = require('fs');
const path = require('path');
const db = require('../../db/database');
const { initSchema } = require('../../db/database');
const { searchWithAI, parse_user_request } = require('../../services/aiSearch');
const { matchesHardConstraints } = require('../../services/recommendationConstraints');
const intentCache = require('../../services/recommendationIntentCache');

const EXPECTED = {
  PGHOST: '127.0.0.1', PGPORT: '55434', PGDATABASE: 'kinolike_ai_live', PGUSER: 'kinolike_ai_live',
};
const QUERIES = [
  'Лёгкие романтические комедии',
  'Научная фантастика о космосе',
  'Детективные сериалы с неожиданной развязкой',
  'Российские комедийные сериалы последних лет',
  'Фильмы Гая Ричи',
  'Фильмы Кристофера Нолана',
  'Атмосферные фильмы о путешествиях во времени',
  'Фильмы с интеллектуальным юмором',
  'Лучшие фантастические фильмы и сериалы последних пяти лет',
  'Российские фильмы и сериалы 2024–2026 годов',
];

function assertIsolatedEnvironment() {
  if (process.env.KINOLIKE_AI_LIVE_TEST !== '1') throw new Error('Refusing live test without KINOLIKE_AI_LIVE_TEST=1');
  for (const [key, expected] of Object.entries(EXPECTED)) {
    if (String(process.env[key] || '') !== expected) throw new Error(`Refusing unexpected ${key} target`);
  }
  if (!process.env.TMDB_API_KEY) throw new Error('TMDB_API_KEY is required for live TMDB verification');
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

function titleOf(item) { return item.title || item.name || null; }

function reportRow(query, intent, result, elapsedMs, calls, telemetry, parser) {
  const violations = (result.recommendations || []).filter((item) => !matchesHardConstraints(item, item.media_type, intent)).map((item) => item.id || item.tmdb_id);
  return {
    query,
    elapsedMs,
    candidates: Number(telemetry?.candidates) || 0,
    resultCount: (result.recommendations || []).length,
    top10: (result.recommendations || []).slice(0, 10).map((item) => ({ id: item.tmdb_id || item.id, type: item.media_type, title: titleOf(item) })),
    hardConstraintViolations: violations,
    partial: Boolean(result.partial),
    warning: result.warning || null,
    noResultReason: result.recommendations?.length ? null : (result.message || 'No verified result'),
    parser,
    partialReasons: telemetry?.partialReasons || [],
    timing: {
      aiParseMs: Number(telemetry?.aiParseMs) || 0,
      tmdbMs: Number(telemetry?.tmdbMs) || 0,
      semanticRerankMs: Number(telemetry?.semanticRerankMs) || 0,
      semanticRerank: telemetry?.semanticRerank || 'disabled',
    },
    stages: telemetry?.stages || {},
    tmdbCalls: calls,
  };
}

async function main() {
  assertIsolatedEnvironment();
  const reportDir = process.env.AI_LIVE_REPORT_DIR || path.join(process.cwd(), 'tmp', 'ai-live-report');
  fs.mkdirSync(reportDir, { recursive: true });
  await initSchema();

  const tmdb = require('../../services/tmdb');
  const methods = ['search', 'searchPeople', 'getSimilar', 'getRecommendations', 'discoverMovies', 'discoverTv', 'getMovieDetails', 'getTvDetails', 'getPersonDetails', 'getPersonMovieCredits', 'getPersonTvCredits'];
  const original = new Map(); let calls = 0;
  const originalInfo = console.info;
  const originalError = console.error;
  const telemetryByQuery = new Map();
  const parserByQuery = new Map();
  let activeQuery = null;
  console.info = (...args) => {
    const text = String(args[0] || '');
    if (text === '[AI Search telemetry]') {
      try { telemetryByQuery.set(activeQuery, JSON.parse(String(args[1] || '{}'))); } catch (_) { /* report remains usable */ }
    }
    originalInfo(...args);
  };
  console.error = (...args) => {
    if (String(args[0] || '').startsWith('[AI Search] AI parse failed')) parserByQuery.set(activeQuery, 'deterministic fallback after AI parser error');
    originalError(...args);
  };
  for (const method of methods) {
    if (typeof tmdb[method] !== 'function') continue;
    original.set(method, tmdb[method]);
    tmdb[method] = async (...args) => { calls += 1; return original.get(method)(...args); };
  }
  const run = async (query) => {
    const before = calls; const started = Date.now(); activeQuery = query;
    const intent = await parse_user_request(query);
    const result = await searchWithAI(0, query, { limit: 10 });
    return reportRow(query, intent, result, Date.now() - started, calls - before, telemetryByQuery.get(query), parserByQuery.get(query) || (process.env.AI_API_KEY ? 'AI parser response accepted' : 'deterministic fallback'));
  };
  try {
    intentCache.clearForTests();
    const cold = [];
    for (const query of QUERIES) cold.push(await run(query));
    const warm = [];
    for (const query of QUERIES) warm.push(await run(query));
    const output = {
      generatedAt: new Date().toISOString(),
      database: { host: EXPECTED.PGHOST, port: Number(EXPECTED.PGPORT), database: EXPECTED.PGDATABASE, user: EXPECTED.PGUSER },
      cold,
      warm,
      performance: {
        cold: { p50Ms: percentile(cold.map((row) => row.elapsedMs), 0.5), p95Ms: percentile(cold.map((row) => row.elapsedMs), 0.95) },
        warm: { p50Ms: percentile(warm.map((row) => row.elapsedMs), 0.5), p95Ms: percentile(warm.map((row) => row.elapsedMs), 0.95) },
        tmdbCalls: calls,
        intentCacheHits: warm.length,
      },
    };
    const file = path.join(reportDir, 'live-tmdb-results.json');
    fs.writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`);
    console.log(JSON.stringify({ report: file, cold: cold.map((row) => ({ query: row.query, elapsedMs: row.elapsedMs, results: row.resultCount, partial: row.partial, violations: row.hardConstraintViolations.length })), warm: warm.map((row) => ({ query: row.query, elapsedMs: row.elapsedMs, results: row.resultCount, partial: row.partial, violations: row.hardConstraintViolations.length })), performance: output.performance }));
    if (cold.some((row) => row.hardConstraintViolations.length)) process.exitCode = 2;
    if (cold.every((row) => row.resultCount === 0)) process.exitCode = 3;
  } finally {
    console.info = originalInfo;
    console.error = originalError;
    for (const [method, fn] of original) tmdb[method] = fn;
    await db.pool.end();
  }
}

main().catch(async (error) => {
  console.error(JSON.stringify({ error: error.message, name: error.name }));
  await db.pool.end().catch(() => {});
  process.exitCode = 1;
});
