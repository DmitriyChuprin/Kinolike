import { beforeEach, describe, expect, it } from 'vitest';
import { clearSearchHistory, getSearchHistory, saveSearchHistory } from './searchHistory';

describe('search history', () => {
  beforeEach(() => localStorage.clear());

  it('isolates accounts and guests on a shared device', () => {
    saveSearchHistory(1, 'Брат');
    saveSearchHistory(2, 'Дюна');
    saveSearchHistory(null, 'Гай Ричи');
    expect(getSearchHistory(1)).toEqual(['Брат']);
    expect(getSearchHistory(2)).toEqual(['Дюна']);
    expect(getSearchHistory(null)).toEqual(['Гай Ричи']);
    clearSearchHistory(1);
    expect(getSearchHistory(1)).toEqual([]);
    expect(getSearchHistory(2)).toEqual(['Дюна']);
  });

  it('keeps eight distinct recent queries', () => {
    for (let index = 0; index < 10; index += 1) saveSearchHistory(3, `Запрос ${index}`);
    saveSearchHistory(3, 'запрос 5');
    expect(getSearchHistory(3)).toHaveLength(8);
    expect(getSearchHistory(3)[0]).toBe('запрос 5');
    expect(getSearchHistory(3).filter(query => query.toLowerCase() === 'запрос 5')).toHaveLength(1);
  });
});
