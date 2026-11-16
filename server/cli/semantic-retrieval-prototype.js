/*
 * Disposable semantic-retrieval feasibility harness.
 * It refuses all but docker-compose.semantic-prototype.yml's PostgreSQL.
 */
const { spawn } = require('child_process');
const path = require('path');
const db = require('../db/database');
const { initSchema } = require('../db/database');
const { searchWithAI, parse_user_request } = require('../services/aiSearch');
const { matchesHardConstraints } = require('../services/recommendationConstraints');
const { isSemanticallyRelevant } = require('../services/semanticRelevance');

const EXPECTED = { PGHOST: '127.0.0.1', PGPORT: '55435', PGDATABASE: 'kinolike_semantic_prototype', PGUSER: 'kinolike_semantic' };
const QUERIES = [
  'Лёгкие романтические комедии', 'Научная фантастика о космосе', 'Детективные сериалы с неожиданной развязкой',
  'Российские комедийные сериалы последних лет', 'Фильмы Гая Ричи', 'Фильмы Кристофера Нолана',
  'Атмосферные фильмы о путешествиях во времени', 'Фильмы с интеллектуальным юмором',
  'Лучшие фантастические фильмы и сериалы последних пяти лет', 'Российские фильмы и сериалы 2024–2026 годов',
];

function assertIsolated() {
  if (process.env.KINOLIKE_SEMANTIC_PROTOTYPE !== '1') throw new Error('Refusing without KINOLIKE_SEMANTIC_PROTOTYPE=1');
  for (const [key, value] of Object.entries(EXPECTED)) if (String(process.env[key] || '') !== value) throw new Error(`Unexpected ${key}`);
  if (!process.env.TMDB_API_KEY) throw new Error('TMDB_API_KEY is required');
  if (!process.env.SEMANTIC_PYTHONPATH) throw new Error('SEMANTIC_PYTHONPATH is required');
}

function embed(texts) {
  const script = path.join(__dirname, 'semantic-embedding-worker.py');
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [script], { env: { ...process.env, PYTHONPATH: process.env.SEMANTIC_PYTHONPATH } });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`embedding worker exited ${code}: ${stderr.slice(-500)}`));
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify({ texts }));
  });
}

function sourceText(row) {
  const data = row.data || {};
  const genres = (data.genres || []).map((genre) => genre.name).filter(Boolean);
  const keywords = (data.keywords?.keywords || []).map((keyword) => keyword.name).filter(Boolean);
  return [row.title, row.overview, genres.join(', '), keywords.join(', ')].filter(Boolean).join('. ').slice(0, 1200);
}

async function seedCatalog() {
  // Hydrate a bounded, real TMDB-derived sample through the existing pipeline.
  const rows = [];
  for (const query of QUERIES) {
    const result = await searchWithAI(0, query, { limit: 10, deadlineMs: 9000 });
    rows.push({ query, ids: (result.recommendations || []).map((item) => ({ id: item.tmdb_id, type: item.media_type, title: item.title })) });
  }
  return rows;
}

async function createEmbeddings() {
  await db.query(`CREATE TABLE IF NOT EXISTS semantic_prototype_embeddings (
    media_metadata_id integer PRIMARY KEY REFERENCES media_metadata(id) ON DELETE CASCADE,
    media_type text NOT NULL CHECK (media_type IN ('movie','tv')),
    tmdb_id integer NOT NULL,
    source_text text NOT NULL,
    embedding real[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  const { rows } = await db.query(`SELECT id, tmdb_id, media_type, title, overview, data
    FROM media_metadata WHERE coalesce(length(trim(overview)), 0) > 0
    ORDER BY id ASC LIMIT 180`);
  const started = Date.now();
  const texts = rows.map(sourceText);
  const result = await embed(texts);
  if (result.dimensions !== 384 || result.vectors.length !== rows.length) throw new Error('Unexpected local embedding result');
  for (let index = 0; index < rows.length; index += 30) {
    const batch = rows.slice(index, index + 30);
    await db.query('BEGIN');
    try {
      for (let offset = 0; offset < batch.length; offset += 1) {
        const row = batch[offset];
        await db.query(`INSERT INTO semantic_prototype_embeddings (media_metadata_id, media_type, tmdb_id, source_text, embedding)
          VALUES ($1,$2,$3,$4,$5::real[])
          ON CONFLICT (media_metadata_id) DO UPDATE SET source_text = EXCLUDED.source_text, embedding = EXCLUDED.embedding, created_at = now()`,
        [row.id, row.media_type, row.tmdb_id, texts[index + offset], result.vectors[index + offset]]);
      }
      await db.query('COMMIT');
    } catch (error) { await db.query('ROLLBACK'); throw error; }
  }
  const size = await db.query("SELECT pg_total_relation_size('semantic_prototype_embeddings') AS bytes");
  return { count: rows.length, dimensions: result.dimensions, buildMs: Date.now() - started, bytes: Number(size.rows[0].bytes) };
}

async function semanticSearch(query, intent) {
  // Exact people constraints remain with the authoritative TMDB credits path;
  // an embedding must never substitute a director/actor match.
  if (intent.directors?.length || intent.actors?.length) return { elapsedMs: 0, skipped: 'person_query_uses_authoritative_pipeline', ids: [] };
  const started = Date.now();
  const { vectors } = await embed([query]);
  const vector = vectors[0];
  const { rows } = await db.query(`SELECT mm.tmdb_id, mm.media_type, mm.title, mm.overview, mm.data,
    (SELECT sum(e.value * q.value) FROM unnest(s.embedding) WITH ORDINALITY e(value, idx)
      JOIN unnest($1::real[]) WITH ORDINALITY q(value, idx) USING (idx)) /
    NULLIF(sqrt((SELECT sum(value * value) FROM unnest(s.embedding) value)) *
      sqrt((SELECT sum(value * value) FROM unnest($1::real[]) value)), 0) AS similarity
    FROM semantic_prototype_embeddings s JOIN media_metadata mm ON mm.id = s.media_metadata_id
    WHERE ($2 = 'both' OR s.media_type = $2)
    ORDER BY similarity DESC NULLS LAST LIMIT 30`, [vector, intent.content_type]);
  const hydrated = rows.map((row) => ({ ...row.data, id: row.tmdb_id, media_type: row.media_type, title: row.title, overview: row.overview }));
  const hard = hydrated.filter((item) => matchesHardConstraints(item, item.media_type, intent));
  const verified = hard.filter((item) => isSemanticallyRelevant(item, intent));
  return {
    elapsedMs: Date.now() - started,
    stages: { vectorCandidates: rows.length, hardRejected: hydrated.length - hard.length, semanticRejected: hard.length - verified.length },
    ids: verified.slice(0, 10).map((item) => ({ id: item.id, type: item.media_type, title: item.title })),
  };
}

async function main() {
  assertIsolated();
  await initSchema();
  const baseline = await seedCatalog();
  const index = await createEmbeddings();
  const searches = [];
  for (const query of QUERIES) searches.push({ query, ...(await semanticSearch(query, await parse_user_request(query))) });
  console.log(JSON.stringify({ index, baseline, searches }, null, 2));
}

main().catch((error) => { console.error(JSON.stringify({ error: error.message })); process.exitCode = 1; }).finally(() => db.pool.end());
