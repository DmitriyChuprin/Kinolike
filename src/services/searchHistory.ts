const HISTORY_LIMIT = 8;
export const SEARCH_HISTORY_EVENT = 'kinolike:search-history';

function storageKey(userId: number | null | undefined) {
  return `kinolike-search-history:v1:${userId ?? 'guest'}`;
}

export function getSearchHistory(userId: number | null | undefined): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) || '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, HISTORY_LIMIT) : [];
  } catch { return []; }
}

export function saveSearchHistory(userId: number | null | undefined, query: string) {
  const value = query.trim().replace(/\s+/g, ' ');
  if (value.length < 2) return;
  const history = [value, ...getSearchHistory(userId).filter(item => item.toLocaleLowerCase() !== value.toLocaleLowerCase())].slice(0, HISTORY_LIMIT);
  try { localStorage.setItem(storageKey(userId), JSON.stringify(history)); } catch { return; }
  window.dispatchEvent(new Event(SEARCH_HISTORY_EVENT));
}

export function clearSearchHistory(userId: number | null | undefined) {
  try { localStorage.removeItem(storageKey(userId)); } catch { return; }
  window.dispatchEvent(new Event(SEARCH_HISTORY_EVENT));
}
