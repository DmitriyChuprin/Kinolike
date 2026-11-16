/*
 * Test-only RouterAI intent-parser probe.  It intentionally records only
 * normalized intent fields; credentials and raw provider responses never
 * reach stdout or the report.
 */
const fs = require('fs');
const path = require('path');
const { parse_user_request, fallback_parse } = require('../../services/aiSearch');
const intentCache = require('../../services/recommendationIntentCache');

const QUERIES = [
  'Лёгкая романтическая комедия',
  'Фильмы Гая Ричи',
  'Хороший фантастический сериал',
  'Российские детективные сериалы последних пяти лет',
  'Что-нибудь похожее на Интерстеллар',
  'Лучшие фильмы 2025 года',
  'Уютный сериал на вечер',
  'Мрачный психологический триллер',
  'Умная научная фантастика',
  'Фильмы без ужасов',
];

function compact(intent) {
  return {
    contentType: intent.contentType || intent.content_type,
    mustGenres: intent.mustGenres || intent.genres || [],
    excludeGenres: intent.excludeGenres || intent.excluded_genres || [],
    mood: intent.mood || [],
    themes: intent.themes || [],
    directors: intent.directors || [],
    actors: intent.actors || [],
    country: intent.country || null,
    language: intent.language || null,
    yearFrom: intent.yearFrom ?? intent.year_from ?? null,
    yearTo: intent.yearTo ?? intent.year_to ?? null,
    referenceTitle: intent.referenceTitle || intent.similar_to?.[0] || null,
    referenceType: intent.referenceType || null,
    requestType: intent.requestType || intent.request_type || 'recommendation',
    excludeAnimation: Boolean(intent.excludeAnimation),
    excludeHorror: Boolean(intent.excludeHorror),
    excludeViolence: Boolean(intent.excludeViolence),
  };
}

async function main() {
  if (!process.env.AI_API_KEY) throw new Error('AI_API_KEY is required for live LLM parsing');
  const reportDir = process.env.AI_INTENT_REPORT_DIR;
  const originalError = console.error;
  const rows = [];
  let fallbackUsed = false;
  console.error = (...args) => {
    if (String(args[0] || '').startsWith('[AI Search] AI parse failed')) fallbackUsed = true;
    originalError(...args);
  };
  try {
    intentCache.clearForTests();
    for (const query of QUERIES) {
      fallbackUsed = false;
      const started = Date.now();
      const llm = await parse_user_request(query);
      rows.push({
        query,
        latencyMs: Date.now() - started,
        parser: fallbackUsed ? 'deterministic fallback after provider failure' : 'RouterAI LLM',
        llm: compact(llm),
        fallback: compact(fallback_parse(query)),
      });
    }
  } finally {
    console.error = originalError;
  }
  const output = { generatedAt: new Date().toISOString(), rows };
  if (reportDir) {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, 'llm-intent-comparison.json'), `${JSON.stringify(output, null, 2)}\n`);
  }
  console.log(JSON.stringify({
    completed: rows.length,
    llmRows: rows.filter((row) => row.parser === 'RouterAI LLM').length,
    fallbackRows: rows.filter((row) => row.parser !== 'RouterAI LLM').length,
    report: reportDir ? path.join(reportDir, 'llm-intent-comparison.json') : null,
  }));
}

main().catch((error) => {
  console.error(JSON.stringify({ error: error.message, name: error.name }));
  process.exitCode = 1;
});
