import { describe, expect, it } from 'vitest';
import { ApiRequestError, phantomProgressFromConflict, toMovie } from './api';

describe('phantom progress conflicts', () => {
  it('keeps the server revision available for the next save without treating it as a successful write', () => {
    const progress = { position: 120, duration: 3600, updatedAt: null, revision: 4, completed: false, translationId: 'dub' };
    expect(phantomProgressFromConflict(new ApiRequestError('conflict', 409, { error: 'conflict', progress }))).toEqual(progress);
  });

  it('does not accept unrelated API errors as progress conflicts', () => {
    expect(phantomProgressFromConflict(new ApiRequestError('unavailable', 502, {}))).toBeNull();
  });
});

describe('persisted Kino enrichment on cards', () => {
  const snapshot = { tmdbId: 550, type: 'movie', titleRu: 'Кино', posterPath: '/kino.jpg', genres: ['Драма'], kinopoiskRating: 8.7 };

  it('fills missing card fields using a verified TMDB identity', () => {
    const card = toMovie({ id: 550, title: '', poster_path: null, genres: [], _kinoapi: snapshot }, 'movie');
    expect(card.title).toBe('Кино');
    expect(card.poster).toContain('kino.jpg');
    expect(card.genres).toEqual(['Драма']);
    expect(card.kinopoiskRating).toBe(8.7);
  });

  it('leaves existing TMDB fields and mismatched snapshots alone', () => {
    const canonical = toMovie({ id: 550, title: 'TMDB', poster_path: '/tmdb.jpg', genres: [{ id: 18, name: 'Драма' }], _kinoapi: snapshot }, 'movie');
    expect(canonical.title).toBe('TMDB');
    expect(canonical.poster).toContain('tmdb.jpg');
    const mismatched = toMovie({ id: 551, title: '', _kinoapi: snapshot }, 'movie');
    expect(mismatched.title).toBe('Без названия');
  });
});
