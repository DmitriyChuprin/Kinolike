const POSITIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_STALE_MS = 30 * 24 * 60 * 60 * 1000;

function shouldRefresh(row, now = Date.now()) {
  if (!row) return true;
  if (row.source === 'none') return true;
  const updatedAt = new Date(row.updated_at).getTime();
  return !Number.isFinite(updatedAt) || now - updatedAt >= POSITIVE_TTL_MS;
}

function keepStalePositive(row, result, now = Date.now()) {
  // An unavailable provider and an unconfirmed empty response must not erase
  // a previously usable marker. Refresh only when new markers are usable.
  const updatedAt = new Date(row?.updated_at).getTime();
  return Boolean(row && row.source !== 'none' && Number.isFinite(updatedAt)
    && now - updatedAt < MAX_STALE_MS && !result.intro && !result.credits);
}

module.exports = { POSITIVE_TTL_MS, MAX_STALE_MS, shouldRefresh, keepStalePositive };
