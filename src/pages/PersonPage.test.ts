import { describe, expect, it } from 'vitest';
import { dedupePersonWorks, personAge } from './PersonPage';
import type { PersonWork } from '../types';

const work = (overrides: Partial<PersonWork> = {}): PersonWork => ({
  tmdb_id: 550, media_type: 'movie', imdb_title_id: null, title: 'Фильм', year: 2020,
  work_score: 4, can_add: true, ...overrides,
});

describe('person filmography', () => {
  it('removes repeated TMDB credits while retaining the poster, role, and list status', () => {
    const result = dedupePersonWorks([
      work({ credit_id: 1, work_score: 9, status: 'watched', list_id: 5 }),
      work({ credit_id: 2, poster_path: '/poster.jpg', characters: 'Главная роль', work_score: 3 }),
      work({ tmdb_id: 550, media_type: 'tv', title: 'Сериал' }),
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ poster_path: '/poster.jpg', characters: 'Главная роль', status: 'watched', list_id: 5, work_score: 9 });
    expect(result[1].media_type).toBe('tv');
  });

  it('uses a TMDB fallback character without inventing a role', () => {
    expect(dedupePersonWorks([work({ characters: undefined, character: 'Следователь' } as Partial<PersonWork>)])[0].characters).toBe('Следователь');
    expect(dedupePersonWorks([work({ characters: undefined })])[0].characters).toBeUndefined();
  });

  it('deduplicates unlinked credits by title and year', () => {
    expect(dedupePersonWorks([work({ tmdb_id: null, imdb_title_id: null }), work({ tmdb_id: null, imdb_title_id: null })])).toHaveLength(1);
  });

  it('joins an unlinked IMDb entry with its TMDB credit', () => {
    const result = dedupePersonWorks([
      work({ tmdb_id: null, imdb_title_id: 'tt001', status: 'want_to_watch' }),
      work({ tmdb_id: 550, imdb_title_id: 'tt001', poster_path: '/linked.jpg' }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ tmdb_id: 550, poster_path: '/linked.jpg', status: 'want_to_watch' });
  });
});

describe('person age', () => {
  it('handles birthdays and known death dates without guessing missing dates', () => {
    expect(personAge('2000-12-01', null, new Date('2026-11-16T00:00:00Z'))).toBe(25);
    expect(personAge('2000-11-16', null, new Date('2026-11-16T00:00:00Z'))).toBe(26);
    expect(personAge('1940-01-01', '2020-12-31')).toBe(80);
    expect(personAge(null)).toBeNull();
    expect(personAge('not-a-date')).toBeNull();
  });
});
