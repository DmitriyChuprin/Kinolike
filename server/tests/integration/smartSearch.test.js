const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const db = require('../../db/database');
const { searchCachedMetadata } = require('../../services/localSearch');
const { createCatalogService } = require('../../services/catalog');

const expected = {
  PGHOST: '127.0.0.1', PGPORT: '55432', PGDATABASE: 'kinolike_integration',
  PGUSER: 'kinolike_test', PGPASSWORD: 'kinolike_test_only',
};
if (process.env.KINOLIKE_PG_INTEGRATION !== '1' || Object.entries(expected).some(([key, value]) => process.env[key] !== value)) {
  throw new Error('Refusing smart search test outside the isolated PostgreSQL instance.');
}

async function run() {
  const ids = [930001, 930002, 930005, 930006, 930007, 930008];
  const personIds = [930003, 930004, 930009];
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
    await db.query('INSERT INTO people(tmdb_id,name,imdb_primary_professions) VALUES($1,$2,$3),($4,$5,$6)',
      [personIds[0], 'Гай Ричи', ['director'], personIds[1], 'Киану Ривз', ['actor']]);
    await db.query('INSERT INTO people(tmdb_id,name,imdb_primary_professions) VALUES($1,$2,$3)',
      [personIds[2], 'Том Харди', ['actor']]);
    assert.deepEqual((await searchCachedMetadata('Интерстелар')).map(item => item.id), [ids[0]], 'one-letter typo finds cached title');
    assert.deepEqual((await searchCachedMetadata('Интер')).map(item => item.id), [ids[0]], 'partial title finds cached title');
    assert.deepEqual((await searchCachedMetadata('Ин', 'movie')).map(item => item.id), [ids[0]], 'two-character prefix uses the local catalog');
    assert.deepEqual((await searchCachedMetadata('Иг', 'tv')).map(item => item.id), [ids[1]], 'short TV suggestions retain the content type');
    assert.deepEqual((await searchCachedMetadata('Ма', 'movie', '1999')).map(item => item.id), [ids[2]], 'short prefix respects the year');
    assert.deepEqual((await searchCachedMetadata('Interstellar')).map(item => item.id), [ids[0]], 'original title is indexed');
    assert.deepEqual((await searchCachedMetadata('Гай Ричи', 'person')).map(item => [item.id, item.known_for_department]), [[personIds[0], 'Directing']]);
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
    await db.query('DELETE FROM people WHERE tmdb_id = ANY($1::int[])', [personIds]);
    await db.pool.end();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
