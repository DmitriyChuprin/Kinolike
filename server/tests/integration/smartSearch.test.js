const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const db = require('../../db/database');
const { searchCachedMetadata } = require('../../services/localSearch');
const { createCatalogService } = require('../../services/catalog');
const { normalize, rankResults, relevance, queryVariants } = require('../../services/searchRanking');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing smart search test outside the isolated PostgreSQL instance.');
}

async function run() {
  const ids = [930001, 930002, 930005, 930006, 930007, 930008, 930010, 930011, 930012];
  const personIds = [930003, 930004, 930009];
  const accentIds = Array.from({ length: 86 }, (_, index) => 931000 + index);
  try {
    await db.initSchema();
    await db.query(`INSERT INTO media_metadata(tmdb_id,media_type,title,release_year,data) VALUES
      ($1,'movie','Интерстеллар',2014,$3),($2,'tv','Игра престолов',2011,$4)`,
    [ids[0], ids[1], JSON.stringify({ id: ids[0], title: 'Интерстеллар', original_title: 'Interstellar', release_date: '2014-11-05' }),
      JSON.stringify({ id: ids[1], name: 'Игра престолов', original_name: 'Game of Thrones', first_air_date: '2011-04-17' })]);
    for (const [id, title, originalTitle, releaseDate] of [
      [ids[2], 'Матрица', 'The Matrix', '1999-03-31'],
      [ids[3], '2012', '2012', '2009-11-13'],
      [ids[4], '1917', '1917', '2019-12-25'],
      [ids[5], 'Бегущий по лезвию 2049', 'Blade Runner 2049', '2017-10-06'],
    ]) {
      await db.query('INSERT INTO media_metadata(tmdb_id,media_type,title,release_year,data) VALUES($1,$2,$3,$4,$5)',
        [id, 'movie', title, Number(releaseDate.slice(0, 4)), JSON.stringify({ id, title, original_title: originalTitle, release_date: releaseDate })]);
    }
    for (const [id, title, originalTitle] of [
      [ids[6], 'Bedurulanka 2012', 'బెదురులంక 2012'],
      [ids[7], '東京の映画', '東京の映画'],
      [ids[8], 'Café', 'Café'],
    ]) {
      await db.query('INSERT INTO media_metadata(tmdb_id,media_type,title,release_year,data) VALUES($1,$2,$3,$4,$5)',
        [id, 'movie', title, 2023, JSON.stringify({ id, title, original_title: originalTitle, release_date: '2023-01-01' })]);
    }
    await db.query('INSERT INTO people(tmdb_id,name,imdb_primary_professions) VALUES($1,$2,$3),($4,$5,$6)',
      [personIds[0], 'Гай Ричи', ['director'], personIds[1], 'Киану Ривз', ['actor']]);
    await db.query('INSERT INTO people(tmdb_id,name,imdb_primary_professions) VALUES($1,$2,$3)',
      [personIds[2], 'Том Харди', ['actor']]);
    assert.deepEqual((await searchCachedMetadata('Интерстелар')).map(item => item.id), [ids[0]], 'one-letter typo finds cached title');
    assert.deepEqual((await searchCachedMetadata('Интер')).map(item => item.id), [ids[0]], 'partial title finds cached title');
    assert.deepEqual((await searchCachedMetadata('Ин', 'movie')).map(item => item.id), [ids[0]], 'two-character prefix uses the local catalog');
    assert.deepEqual((await searchCachedMetadata('Иг', 'tv')).map(item => item.id), [ids[1]], 'short TV suggestions retain the content type');
    assert.deepEqual((await searchCachedMetadata('Ма', 'movie', '1999')).map(item => item.id), [ids[2]], 'short prefix respects the year');
    assert.deepEqual((await searchCachedMetadata('Мaтрица', 'movie')).map(item => item.id), [ids[2]],
      'mixed-script typo retains the Cyrillic title in the anchored fuzzy pass');
    assert.deepEqual((await searchCachedMetadata('Interstellar')).map(item => item.id), [ids[0]], 'original title is indexed');
    assert.deepEqual((await searchCachedMetadata('Гай Ричи', 'person')).map(item => [item.id, item.known_for_department]), [[personIds[0], 'Directing']]);
    assert((await searchCachedMetadata('東京の映画', 'movie')).some(item => item.id === ids[7]), 'PostgreSQL retains CJK letters in local candidates');
    assert((await searchCachedMetadata('Café', 'movie')).some(item => item.id === ids[8]), 'PostgreSQL retains diacritics in local candidates');
    // More than LOCAL_LIMIT literal matches must not hide accent-folded exact
    // titles from the final JavaScript ranker.
    const accentTitles = ['Cafe', 'CAFE', 'Café ?', '1984',
      ...Array.from({ length: 40 }, (_, index) => `Cafe ${String(index).padStart(2, '0')}`),
      'Resume', 'Résumé',
      ...Array.from({ length: 40 }, (_, index) => `Resume ${String(index).padStart(2, '0')}`)];
    await db.query(`INSERT INTO media_metadata(tmdb_id,media_type,title,release_year,data)
      SELECT id,'movie',title,2023,jsonb_build_object('id',id,'title',title,'release_date','2023-01-01')
      FROM unnest($1::int[],$2::text[]) AS fixture(id,title)`, [accentIds, accentTitles]);
    for (const [query, expected] of [
      ['Café', [ids[8], accentIds[2], accentIds[0], accentIds[1]]],
      ['Cafe', [accentIds[0], accentIds[1], ids[8], accentIds[2]]],
      ['CAFE', [accentIds[0], accentIds[1], ids[8], accentIds[2]]],
      ['Café ?', [accentIds[2], ids[8], accentIds[0], accentIds[1]]],
      ['Resume', [accentIds[44], accentIds[45]]],
      ['Résumé', [accentIds[45], accentIds[44]]],
    ]) {
      const candidates = await searchCachedMetadata(query, 'movie');
      const ranked = rankResults(candidates, query);
      assert(relevance(ranked[0], queryVariants(query)) === 1200,
        `${query}: literal title first`);
      assert.deepEqual(new Set(ranked.slice(0, expected.length).map(item => item.id)), new Set(expected),
        `${query}: accent-folded exact matches survive a saturated literal limit`);
      assert(ranked.slice(0, expected.length).every(item => relevance(item, queryVariants(query)) >= 1000),
        `${query}: no prefix with score 700 displaces an exact match`);
    }
    assert.equal(rankResults(await searchCachedMetadata('1984', 'movie'), '1984')[0]?.id, accentIds[3]);
    const originalQuery = db.query;
    let sqlCalls = 0;
    db.query = (...args) => { sqlCalls += 1; return originalQuery(...args); };
    try {
      const simultaneous = await Promise.all(Array.from({ length: 8 }, () => searchCachedMetadata('Cafe', 'movie')));
      assert(simultaneous.every(items => items.some(item => item.id === ids[8])));
      assert.equal(sqlCalls, 2, 'identical concurrent local searches share their two SQL queries');
      await searchCachedMetadata('Cafe', 'movie');
      assert.equal(sqlCalls, 4, 'completed lookup is not retained as a stale cache');
    } finally { db.query = originalQuery; }
    const unicode = await db.query("SELECT lower($1::text) AS telugu, lower($2::text) AS cjk",
      ['బెదురులంక 2012', '東京の映画']);
    assert.equal(normalize(unicode.rows[0].telugu), 'బెదురులంక 2012', 'SQL and JS both retain Telugu letters');
    assert.equal(normalize(unicode.rows[0].cjk), '東京の映画', 'SQL and JS both retain CJK letters');
    for (const sample of ['Café', 'Cafe', 'CAFE', 'Café ?', 'Résumé', 'Resume',
      'Ångström', '東京の映画', 'బెదురులంక 2012', 'Мaтрица', '2012', '1917', '1984']) {
      const key = await db.query('SELECT kinolike_search_title_key($1::text) AS value', [sample]);
      assert.equal(key.rows[0].value, normalize(sample), `${sample}: PostgreSQL and JavaScript normalization agree`);
    }
    const isolatedPath = await db.connect();
    try {
      await isolatedPath.query('BEGIN');
      await isolatedPath.query("SET LOCAL search_path = ''");
      const key = await isolatedPath.query("SELECT public.kinolike_search_title_key('Café') AS value");
      assert.equal(key.rows[0].value, 'cafe', 'normalization must work with pg_restore search_path');
      await isolatedPath.query('ROLLBACK');
    } finally { isolatedPath.release(); }
    const indexes = await db.query(`SELECT indexrelid::regclass::text AS name, indisvalid, indisready
      FROM pg_index WHERE indexrelid::regclass::text LIKE 'idx_media_metadata_%_normalized_exact'`);
    assert.equal(indexes.rowCount, 3, 'all normalized exact indexes must exist');
    assert(indexes.rows.every(index => index.indisvalid && index.indisready), 'normalized exact indexes must be usable');
    assert.deepEqual((await searchCachedMetadata('Киану Ривс', 'person')).map(item => [item.id, item.known_for_department]), [[personIds[1], 'Acting']]);
    assert.deepEqual(await searchCachedMetadata('Интерстелар', 'movie', '2020'), [], 'year is a hard filter');
    const offline = createCatalogService(async () => { throw new Error('TMDB offline'); }, { searchLocal: searchCachedMetadata });
    for (const [query, id] of [
      ['Матрица 1999', ids[2]], ['2012', ids[3]], ['1917', ids[4]],
      ['Бегущий по лезвию 2049', ids[5]], ['Интерстеллар', ids[0]], ['Интерстелар', ids[0]],
      ['Interstellar', ids[0]], ['interstellar', ids[0]], ['interstellar ', ids[0]],
      ['Игра прест', ids[1]], ['igra prestolov', ids[1]], ['Гай Ричи', personIds[0]], ['Том Харди', personIds[2]],
    ]) {
      assert.equal((await offline.search({ query })).results[0]?.id, id, `${query} works using local PostgreSQL when TMDB is unavailable`);
    }
    const numeric = await offline.search({ query: '2012', type: 'movie' });
    assert.equal(numeric.results[0]?.id, ids[3], 'literal 2012 title outranks a Telugu original title ending in 2012');
    assert.equal((await offline.search({ query: '東京の映画', type: 'movie' })).results[0]?.id, ids[7]);
    const timings = [];
    for (let index = 0; index < 20; index += 1) {
      const start = performance.now();
      await searchCachedMetadata('Интерстелар', 'movie');
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    console.log(`Smart search PostgreSQL: typo, partial, original title, actor, director and year OK; local p50=${timings[9].toFixed(1)}ms p95=${timings[18].toFixed(1)}ms`);
  } finally {
    await db.query('DELETE FROM media_metadata WHERE tmdb_id = ANY($1::int[])', [ids]);
    await db.query('DELETE FROM media_metadata WHERE tmdb_id = ANY($1::int[])', [accentIds]);
    await db.query('DELETE FROM people WHERE tmdb_id = ANY($1::int[])', [personIds]);
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
