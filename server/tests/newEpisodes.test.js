const assert = require('node:assert/strict');
const { test } = require('node:test');
const db = require('../db/database');
const tmdb = require('../services/tmdb');
const { airedDate, calendarDate, getNewEpisodes, selectEpisodes } = require('../services/newEpisodes');

test('TMDB calendar dates are compared without local timezone shifts', () => {
  assert.equal(airedDate('2026-11-23', '2026-11-23'), true);
  assert.equal(airedDate('2026-11-24', '2026-11-23'), false);
  assert.equal(airedDate('2026-02-30', '2026-11-23'), false);
  assert.equal(airedDate('invalid', '2026-11-23'), false);
  assert.equal(calendarDate(new Date('2026-11-23T01:00:00Z'), 'America/Los_Angeles'), '2026-11-22');
  assert.equal(calendarDate(new Date('2026-11-23T01:00:00Z'), 'Europe/Moscow'), '2026-11-23');
});

test('only released episodes after the last watched episode and not already seen are offered', () => {
  const series = { id: 42, name: 'Сериал', poster_path: '/poster.jpg' };
  const episodes = selectEpisodes(series, [{ season_number: 2, episodes: [
    { episode_number: 2, air_date: '2026-11-19' },
    { episode_number: 3, air_date: '2026-11-20' },
    { episode_number: 4, air_date: '2026-11-21' },
    { episode_number: 5, air_date: '2026-11-24' },
  ] }], [{ season: 2, episode: 4 }], { season: 2, episode: 2, source: 'rezka', translationId: '1' }, '2026-11-23');
  assert.deepEqual(episodes.map(item => item.episode), [3]);
  assert.equal(episodes[0].source, 'rezka');
});

test('history query is scoped to the authenticated account and metadata uses shared TMDB cache', async () => {
  const originalQuery = db.query;
  const originalRequest = tmdb.tmdbRequest;
  const calls = [];
  db.query = async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [{ tmdb_id: 42, season: 1, episode: 1, updated_at: new Date(), source: 'jellyfin', translation_id: null }] };
  };
  tmdb.tmdbRequest = async (endpoint, params, options) => {
    calls.push({ endpoint, params, options });
    return endpoint === '/tv/42' ? { id: 42, name: 'Сериал', seasons: [{ season_number: 1 }] }
      : { season_number: 1, episodes: [{ episode_number: 2, air_date: '2026-11-23' }] };
  };
  try {
    const items = await getNewEpisodes(7, new Date('2026-11-23T01:00:00Z'));
    assert.equal(items.length, 1);
    assert.deepEqual(calls[0].params, [7]);
    assert.match(calls[0].sql, /user_id = \$1/g);
    assert.equal(calls[1].endpoint, '/tv/42');
    assert.equal(calls[2].endpoint, '/tv/42/season/1');
    assert.equal(calls[2].options.ttlHours, 12);
  } finally {
    db.query = originalQuery;
    tmdb.tmdbRequest = originalRequest;
  }
});
