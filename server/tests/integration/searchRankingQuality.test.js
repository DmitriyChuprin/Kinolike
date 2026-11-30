// Read-only comparison on the isolated restored production catalog. The old
// ranking code is loaded from the last production Git commit, and both
// rankers receive the same SQL candidate sets (schema 037).
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const Module = require('node:module');
const db = require('../../db/database');
const { searchCachedMetadata } = require('../../services/localSearch');
const current = require('../../services/searchRanking');
const controls = require('../fixtures/searchRankingQueries.json');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55434', PGDATABASE: 'kinolike_search',
  PGUSER: 'kinolike_search', PGPASSWORD: 'kl14_search_only',
};
if (process.env.KINOLIKE_SEARCH_QUALITY !== '1'
  || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing quality comparison outside isolated restored PostgreSQL.');
}

const oldSource = execFileSync('git', ['show', 'eea2516af803bb1cdb4bdb317f4dd560d4d79f9d:server/services/searchRanking.js'],
  { encoding: 'utf8' });
const oldModule = new Module('/tmp/kl142-old-searchRanking.js');
oldModule.filename = '/tmp/kl142-old-searchRanking.js';
oldModule._compile(oldSource, oldModule.filename);
const previous = oldModule.exports;

function topFive(items, query, ranker) {
  return ranker.rankResults(items.map(item => ({ ...item })), query).slice(0, 5)
    .map(item => ({ id: item.id, type: item.media_type, title: item.title || item.name }));
}

async function candidates(control) {
  const inlineYear = current.titleAndYear(control.query);
  const query = inlineYear && control.category === 'title_year' ? inlineYear.title : control.query;
  const year = inlineYear && control.category === 'title_year' ? inlineYear.year : '';
  const type = control.mediaType || (control.category === 'person' || ['actor', 'director'].includes(control.category) ? 'person' : 'multi');
  for (const variant of current.queryVariants(query)) {
    const found = await searchCachedMetadata(variant, type, year);
    if (found.length) return { query, items: found };
  }
  return { query, items: [] };
}

async function run() {
  try {
    const { rows } = await db.query('SELECT count(*)::int AS count FROM media_metadata');
    assert(rows[0].count >= 250_000, 'catalog is not production sized');
    assert(controls.length >= 100, 'at least 100 fixed controls required');
    const keys = await db.query(`SELECT value, kinolike_search_title_key(value) AS key
      FROM unnest($1::text[]) AS value`, [controls.map(control => control.query)]);
    for (const row of keys.rows) {
      assert.equal(row.key, current.normalize(row.value),
        `${row.value}: indexed PostgreSQL key must agree with JavaScript ranking`);
    }
    const comparison = [];
    for (const control of controls) {
      const { query, items } = await candidates(control);
      const source = control.injectExact ? [...items, control.injectExact] : items;
      const oldTop = topFive(source.filter(item => previous.relevance(item, previous.queryVariants(query)) > 0), query, previous);
      const newTop = topFive(source.filter(item => current.relevance(item, current.queryVariants(query)) > 0), query, current);
      assert.equal(new Set(newTop.map(item => `${item.type}:${item.id}`)).size, newTop.length,
        `${control.query}: duplicate top-five result`);
      if (control.expectedId) assert(newTop.some(item => item.id === control.expectedId),
        `${control.query}: expected catalog title missing from top five`);
      if (control.query === '2012') assert.equal(newTop[0]?.id, 14161, 'exact numeric title must outrank script-stripped false exact');
      const changed = JSON.stringify(oldTop.map(item => item.id)) !== JSON.stringify(newTop.map(item => item.id));
      const first = newTop[0];
      const literal = value => String(value || '').normalize('NFC').toLocaleLowerCase('ru-RU').trim().replace(/\s+/gu, ' ');
      const names = item => [item.title, item.name, item.original_title, item.original_name];
      const exactFirst = !control.exact || !source.some(item => names(item).some(name => literal(name) === literal(query)))
        || names(source.find(item => item.id === first?.id && item.media_type === first?.type) || {})
          .some(name => literal(name) === literal(query));
      comparison.push({ ...control, candidateCount: source.length, oldTop, newTop, changed, exactFirst });
    }
    const failures = comparison.filter(item => !item.exactFirst);
    const changed = comparison.filter(item => item.changed);
    const output = process.env.KINOLIKE_SEARCH_QUALITY_OUTPUT;
    if (output) writeFileSync(output, JSON.stringify({ catalogSize: rows[0].count, previousCommit: 'eea2516af803bb1cdb4bdb317f4dd560d4d79f9d', comparison }, null, 2) + '\n');
    console.log(`controls=${controls.length} changed_top_five=${changed.length} exact_first_failures=${failures.length}`);
    for (const item of changed) console.log(`CHANGED ${item.query}: ${item.oldTop.map(x => x.id)} -> ${item.newTop.map(x => x.id)}`);
    for (const item of failures) console.error(`EXACT FIRST FAILED ${item.query}: ${item.newTop[0]?.title}`);
    assert.equal(failures.length, 0, 'unambiguous literal titles must rank first');
  } finally {
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
