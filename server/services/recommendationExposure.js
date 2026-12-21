// Учёт показов: «усталость» от повторов и слоты исследования выдачи.
// Показы пишутся в recommendation_events (shown_at/opened_at), но до этого
// использовались только как 6-часовой дедуп при записи — сама выдача от них
// не зависела и возвращала те же 20 тайтлов при каждом «Обновить».
const config = require('./recommendationConfig');

function keyOf(item) {
  const id = item?.movie_id ?? item?.tmdb_id ?? item?.id;
  const mediaType = item?.media_type || 'movie';
  return `${mediaType}:${Number(id)}`;
}

// Свёртка строк recommendation_events в индекс: сколько раз показан,
// открывал ли пользователь, когда показывали в последний раз.
function buildExposureIndex(rows = []) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (key.endsWith('NaN')) continue;
    const entry = index.get(key) || { shows: 0, opened: false, lastShown: null };
    entry.shows += 1;
    if (row.opened_at) entry.opened = true;
    const shownAt = row.shown_at ? new Date(row.shown_at) : null;
    if (shownAt && !Number.isNaN(shownAt.getTime()) && (!entry.lastShown || shownAt > entry.lastShown)) entry.lastShown = shownAt;
    index.set(key, entry);
  }
  return index;
}

// Штраф за то, что тайтл уже висел в ленте и не заинтересовал.
// Открытый (или отмеченный) тайтл штрафа не получает — интерес уже выражен.
function exposurePenalty(item, index, now = Date.now()) {
  if (!index || !index.size) return { penalty: 0, signals: null };
  const entry = index.get(keyOf(item));
  if (!entry || entry.opened) return { penalty: 0, signals: null };
  const days = entry.lastShown ? (now - entry.lastShown.getTime()) / 86400000 : Infinity;
  let penalty = 0;
  if (days <= config.EXPOSURE.RECENT_DAYS) penalty += config.EXPOSURE.RECENT_PENALTY;
  if (entry.shows >= config.EXPOSURE.SHOW_THRESHOLD) penalty += config.EXPOSURE.REPEAT_PENALTY;
  if (!penalty) return { penalty: 0, signals: null };
  return {
    penalty: Math.max(penalty, config.EXPOSURE.PENALTY_CAP),
    signals: { shows: entry.shows, daysSinceLastShow: Number.isFinite(days) ? Math.round(days) : null },
  };
}

// Детерминированный хеш: внутри одного окна seed выдача стабильна,
// между окнами слоты исследования меняются.
function hashKey(key, seed) {
  let hash = 2166136261 ^ (seed | 0);
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// Слоты исследования: несколько мест в выдаче отдаются тайтлам из хвоста
// ранжирования, иначе лента навсегда остаётся одной и той же двадцаткой.
function pickExplorationSlots(scored, { count = config.EXPLORATION.SLOTS, minRank = config.EXPLORATION.MIN_RANK, maxRank = config.EXPLORATION.MAX_RANK, seed = 0, taken = new Set() } = {}) {
  if (count <= 0) return [];
  const ranked = [...scored].sort((a, b) => b.score - a.score);
  const pool = ranked.slice(Math.max(0, minRank - 1), Math.max(minRank, maxRank))
    .filter(item => !taken.has(keyOf(item.candidate || item)));
  if (!pool.length) return [];
  const ordered = pool
    .map(item => ({ item, rank: hashKey(keyOf(item.candidate || item), seed) }))
    .sort((a, b) => a.rank - b.rank || a.item.score - b.item.score)
    .map(entry => entry.item);
  const picked = [];
  const pickedKeys = new Set();
  for (const item of ordered) {
    const key = keyOf(item.candidate || item);
    if (pickedKeys.has(key)) continue;
    pickedKeys.add(key);
    picked.push(item);
    if (picked.length >= count) break;
  }
  return picked;
}

module.exports = { buildExposureIndex, exposurePenalty, pickExplorationSlots, keyOf, hashKey };
