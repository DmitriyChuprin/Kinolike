const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const express = require('express');
const fetch = require('node-fetch');
const db = require('../../db/database');
const tmdb = require('../../services/tmdb');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing search API timing test outside the isolated PostgreSQL instance.');
}

function hash(params) {
  const ordered = Object.keys(params).sort().reduce((value, key) => ({ ...value, [key]: params[key] }), {});
  return crypto.createHash('md5').update(JSON.stringify(ordered)).digest('hex');
}

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(1);
}

async function run() {
  const id = 939999;
  const partialId = 939998;
  const keys = new Map();
  let server;
  let upstreamCalls = 0;
  const cold = [];
  const warm = [];
  try {
    await db.initSchema();
    await db.query('INSERT INTO media_metadata(tmdb_id,media_type,title,release_year,data) VALUES($1,$2,$3,$4,$5)',
      [id, 'movie', 'Матрица', 1999, JSON.stringify({ id, title: 'Матрица', release_date: '1999-03-31' })]);
    tmdb.__test.setTransport(async (endpoint, params) => {
      upstreamCalls += 1;
      await new Promise(resolve => setTimeout(resolve, 30));
      const response = { results: endpoint === '/search/movie' && params.query === 'Матрица'
        ? [{ id, title: 'Матрица', release_date: '1999-03-31' }] : [], total_pages: 1, total_results: 1 };
      const paramsHash = hash({ language: 'ru-RU', ...params });
      keys.set(`${endpoint}:${paramsHash}`, [endpoint, paramsHash]);
      await db.query(`INSERT INTO tmdb_cache(endpoint,params_hash,response,expires_at)
        VALUES($1,$2,$3,NOW() + INTERVAL '1 hour')
        ON CONFLICT(endpoint,params_hash) DO UPDATE SET response=$3,expires_at=NOW() + INTERVAL '1 hour'`,
      [endpoint, paramsHash, JSON.stringify(response)]);
      return response;
    });
    const app = express();
    app.use('/api/tmdb', require('../../routes/tmdb'));
    server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const url = `http://127.0.0.1:${server.address().port}/api/tmdb/search?query=${encodeURIComponent('Матрица 1999')}`;
    const request = async () => {
      const start = performance.now();
      const response = await fetch(url);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.deepEqual(data.results.map(item => item.id), [id]);
      return performance.now() - start;
    };
    for (let index = 0; index < 8; index += 1) {
      for (const [endpoint, paramsHash] of keys.values()) {
        await db.query('DELETE FROM tmdb_cache WHERE endpoint=$1 AND params_hash=$2', [endpoint, paramsHash]);
      }
      const before = upstreamCalls;
      cold.push(await request());
      assert.equal(upstreamCalls - before, 3, 'cold inline-year API call has one literal and two year-filtered TMDB requests');
      warm.push(await request());
      assert.equal(upstreamCalls - before, 3, 'warm API call uses PostgreSQL TMDB cache');
    }
    console.log(`Search HTTP API, 8 cold/warm pairs, simulated 30ms TMDB transport: cold p50=${percentile(cold, 0.5)}ms p95=${percentile(cold, 0.95)}ms; warm p50=${percentile(warm, 0.5)}ms p95=${percentile(warm, 0.95)}ms`);
    for (const [endpoint, paramsHash] of keys.values()) {
      await db.query('DELETE FROM tmdb_cache WHERE endpoint=$1 AND params_hash=$2', [endpoint, paramsHash]);
    }
    tmdb.__test.setTransport(async () => {
      upstreamCalls += 1;
      await new Promise(resolve => setTimeout(resolve, 1500));
      throw new Error('TMDB unavailable');
    });
    const started = performance.now();
    const degradedResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/tmdb/search?query=${encodeURIComponent('Матрица')}`);
    const degraded = await degradedResponse.json();
    const degradedMs = performance.now() - started;
    assert.equal(degradedResponse.status, 200, 'local search survives a slow, failing TMDB');
    assert(degraded.results.some(item => item.id === id));
    assert(degradedMs < 3250, `local HTTP result exceeded the bounded TMDB wait: ${Math.round(degradedMs)}ms`);
    console.log(`Search HTTP API with slow/unavailable TMDB: ${Math.round(degradedMs)}ms, local result returned`);

    // A partial local hit must not cut off a later literal TMDB title. This
    // reproduced the production failure for "2012" at the former 400ms limit.
    await db.query('INSERT INTO media_metadata(tmdb_id,media_type,title,release_year,data) VALUES($1,$2,$3,$4,$5)',
      [partialId, 'movie', 'Canap 2012', 2012, JSON.stringify({ id: partialId, title: 'Canap 2012', release_date: '2012-01-01' })]);
    tmdb.__test.setTransport(async () => {
      await new Promise(resolve => setTimeout(resolve, 800));
      return { results: [{ id: 14161, title: '2012', release_date: '2009-11-13' }], total_pages: 1, total_results: 1 };
    });
    const hybridResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/tmdb/search?query=2012&type=movie`);
    const hybrid = await hybridResponse.json();
    assert.equal(hybridResponse.status, 200);
    assert.equal(hybrid.results[0]?.id, 14161, 'later remote exact title must outrank partial local results');
    assert.equal(new Set(hybrid.results.map(item => item.id)).size, hybrid.results.length);
  } finally {
    tmdb.__test.setTransport(null);
    if (server) await new Promise(resolve => server.close(resolve));
    for (const [endpoint, paramsHash] of keys.values()) {
      await db.query('DELETE FROM tmdb_cache WHERE endpoint=$1 AND params_hash=$2', [endpoint, paramsHash]);
    }
    await db.query('DELETE FROM media_metadata WHERE tmdb_id=$1', [id]);
    await db.query('DELETE FROM media_metadata WHERE tmdb_id=$1', [partialId]);
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
