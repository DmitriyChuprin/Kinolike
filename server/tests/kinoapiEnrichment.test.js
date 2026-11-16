const assert = require('node:assert/strict');
const test = require('node:test');
const db = require('../db/database');
const tmdb = require('../services/tmdb');
const fs = require('node:fs');
const path = require('node:path');
const { extractTitle, extractCredits, mergeCast, mergeCrew, mergeTitle, persistSnapshot } = require('../services/kinoapiEnrichment');

const kino = { data: {
  id: { tmdb: 550, imdb: 'tt0137523' }, type: 'movie',
  title: { ru: 'Бойцовский клуб', original: 'Fight Club' },
  description: { ru: 'Описание Kino' }, tagline: { ru: 'Слоган Kino' },
  release: { date: '1999-10-15', runtimeMinutes: 139 },
  genres: ['Драма', 'Триллер', 'Драма'], countries: ['США'],
  images: { poster: 'https://image.tmdb.org/t/p/original/poster.jpg', backdrop: 'https://untrusted.example/background.jpg' },
  ratings: { kinopoisk: { value: 8.7, votes: 100 }, imdb: { value: 8.8, votes: 200 } },
} };

test('verified TMDB identity is required, with no title-only match', () => {
  assert.equal(extractTitle(kino, 'tv', 550), null);
  assert.equal(extractTitle(kino, 'movie', 551), null);
  assert.equal(extractTitle({ data: { ...kino.data, id: {}, title: kino.data.title } }, 'movie', 550), null);
});

test('documented Kino fields fill gaps without changing valid TMDB data', () => {
  const snapshot = extractTitle(kino, 'movie', 550);
  const filled = mergeTitle({ id: 550, title: '', overview: null, genres: [], poster_path: null, runtime: 0 }, snapshot, 'movie', 550);
  assert.equal(filled.title, 'Бойцовский клуб');
  assert.equal(filled.overview, 'Описание Kino');
  assert.equal(filled.poster_path, '/poster.jpg');
  assert.equal(filled.backdrop_path, undefined);
  assert.deepEqual(filled.genres, [{ name: 'Драма' }, { name: 'Триллер' }]);
  assert.deepEqual(filled.kinoapi_countries, ['США']);
  const good = { id: 550, title: 'TMDB', overview: 'TMDB описание', poster_path: '/tmdb.jpg', genres: [{ id: 18, name: 'Драма' }], imdb_rating: 9.1 };
  const merged = mergeTitle(good, snapshot, 'movie', 550);
  assert.equal(merged.title, 'TMDB');
  assert.equal(merged.overview, 'TMDB описание');
  assert.equal(merged.poster_path, '/tmdb.jpg');
  assert.deepEqual(merged.genres, good.genres);
  assert.equal(merged.imdb_rating, 9.1);
});

test('live credits contract is an array of actors with numeric person IDs', () => {
  for (const name of ['movie-credits', 'tv-credits']) {
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kinoapi-live', `${name}.json`)));
    assert.equal(fixture.status, 200);
    assert.ok(fixture.body.meta.count >= fixture.body.data.length);
    const people = extractCredits(fixture.body);
    assert.ok(people.actors.length > 0);
    assert.ok(people.actors.every(actor => Number.isSafeInteger(actor.id) && actor.id > 0));
  }
  const directors = extractCredits(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kinoapi-live/movie-director-credits.json'))).body);
  assert.ok(directors.directors.length > 0);
  assert.ok(directors.directors.every(person => Number.isSafeInteger(person.id) && person.id > 0));
});

test('live movie and TV title envelopes preserve the verified TMDB identity', () => {
  for (const [name, type, id] of [['movie-title', 'movie', 550], ['tv-title', 'tv', 1399]]) {
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kinoapi-live', `${name}.json`)));
    assert.equal(fixture.status, 200);
    const snapshot = extractTitle(fixture.body, type, id);
    assert.equal(snapshot.tmdbId, id);
    assert.equal(snapshot.type, type);
    assert.ok(snapshot.genres.length > 0);
    assert.ok(snapshot.kinopoiskRating > 0);
  }
});

test('TMDB cast order and values survive; Kino adds only new verified IDs', () => {
  const tmdbCast = [
    { id: 10, name: 'TMDB first', character: 'Lead', order: 0 },
    { id: 20, name: 'TMDB second', character: 'Friend', order: 1 },
  ];
  const credits = { data: [
    { id: 20, name_ru: 'Other name', profession: 'actor', order_index: 0 },
    { id: 30, name_ru: 'New actor', profession: 'actor', order_index: 2 },
    { id: 30, name_ru: 'Duplicate', profession: 'actor', order_index: 3 },
    { id: 40, name_ru: 'TMDB first', profession: 'actor', order_index: 4 },
    { id: null, name_ru: 'No ID', profession: 'actor', order_index: 5 },
    { id: 50, name_ru: 'Director', profession: 'director', order_index: 6 },
  ] };
  const people = extractCredits(credits);
  const merged = mergeCast(tmdbCast, people.actors);
  assert.deepEqual(merged.slice(0, 2), tmdbCast);
  assert.deepEqual(merged.map(actor => actor.id), [10, 20, 30, 40]);
  assert.deepEqual(merged.map(actor => actor.order), [0, 1, 2, 3]);
  assert.deepEqual(mergeCast(merged, people.actors), merged);
  assert.deepEqual(mergeCrew([{ id: 50, name: 'TMDB director', job: 'Director' }], people.directors),
    [{ id: 50, name: 'TMDB director', job: 'Director' }]);
  const detail = mergeTitle({ id: 550, credits: { cast: tmdbCast, crew: [{ id: 99, job: 'Director' }] } },
    { ...extractTitle(kino, 'movie', 550), ...people }, 'movie', 550);
  assert.deepEqual(detail.credits.crew.map(person => person.id), [99, 50]);
  assert.deepEqual(detail.credits.cast.map(actor => actor.id), [10, 20, 30, 40]);
});

test('snapshot persists only for an existing media_metadata row', async () => {
  const old = db.query;
  let sql; let params;
  db.query = async (statement, values) => { sql = statement; params = values; return { rowCount: 1 }; };
  try {
    assert.equal(await persistSnapshot(extractTitle(kino, 'movie', 550)), true);
    assert.match(sql, /UPDATE media_metadata/);
    assert.match(sql, /WHERE tmdb_id = \$1 AND media_type = \$2/);
    assert.deepEqual(params.slice(0, 2), [550, 'movie']);
  } finally { db.query = old; }
});

test('TMDB refresh keeps the supplemental snapshot in the existing row', async () => {
  const oldConnect = db.connect;
  let upsert;
  db.connect = async () => ({
    query: async sql => {
      if (sql.includes('INSERT INTO media_metadata')) { upsert = sql; return { rows: [{ id: 1 }] }; }
      return { rows: [] };
    },
    release() {},
  });
  try {
    await tmdb.saveMediaMetadata(550, 'movie', { title: 'TMDB', genres: [], credits: { cast: [], crew: [] } });
    assert.match(upsert, /jsonb_set\(\$3::jsonb, '\{_kinoapi\}', media_metadata\.data->'_kinoapi'/);
    assert.match(upsert, /ELSE \$3::jsonb END/);
  } finally { db.connect = oldConnect; }
});
