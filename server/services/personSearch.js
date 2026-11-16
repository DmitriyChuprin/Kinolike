const DEFAULT_CANDIDATE_LIMIT = 5;
const CREDIT_CONCURRENCY = 3;

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '');
}

async function mapWithConcurrency(items, limit, worker, { signal } = {}) {
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) throw signal.reason || new Error('Request aborted');
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}

function namesForPerson(person) {
  return [person?.name, ...(person?.also_known_as || [])]
    .map(normalizeName)
    .filter(Boolean);
}

// Search Person results do not reliably contain aliases. We never choose the
// first search result: a direct name match is accepted only if unique; other
// candidates are checked through /person/:id aliases up to a fixed bound.
function roleMatches(person, role) {
  const department = String(person?.known_for_department || '').toLowerCase();
  if (!role || !department) return true;
  return role === 'director' ? department === 'directing' : department === 'acting';
}

async function resolvePerson(tmdb, requestedName, { candidateLimit = DEFAULT_CANDIDATE_LIMIT, role, signal, timeoutMs } = {}) {
  const wanted = normalizeName(requestedName);
  if (!wanted) return { status: 'unresolved', requestedName };
  let results;
  try {
    results = (await tmdb.searchPeople(requestedName, 1, { signal, timeoutMs })).results || [];
  } catch (error) {
    if (signal?.aborted) throw error;
    return { status: 'error', requestedName, error: error.message };
  }
  const candidates = results.slice(0, candidateLimit);
  const direct = candidates.filter((person) => namesForPerson(person).includes(wanted));
  // Inspect aliases even when one search-result name is exact: another search
  // result may match the requested spelling only through also_known_as.
  let aliases = [];
  try {
    aliases = await mapWithConcurrency(candidates, CREDIT_CONCURRENCY, async (candidate) => {
      try { return await tmdb.getPersonDetails(candidate.id, { signal, timeoutMs }); } catch (error) { if (signal?.aborted) throw error; return null; }
    }, { signal });
  } catch (_) { aliases = []; }
  const matches = [
    ...direct,
    ...aliases.filter((person) => person && namesForPerson(person).includes(wanted)),
  ];
  const searchById = new Map(candidates.map((person) => [Number(person.id), person]));
  let unique = [...new Map(matches.map((person) => [Number(person.id), person])).values()]
    // Search Person can contain unrelated people with an identical Latin
    // spelling. An explicit role must remain compatible with the candidate.
    .filter((person) => roleMatches(searchById.get(Number(person.id)) || person, role));
  // TMDB can localize the director's primary name ("Гай Ричи") while an
  // unrelated actor retains the exact Latin spelling. If that exact match is
  // role-incompatible and Search Person exposes exactly one compatible
  // candidate, selecting it is deterministic and role-verified—not a
  // first-result guess.
  if (unique.length === 0 && role && direct.length > 0 && direct.every((person) => !roleMatches(person, role))) {
    const roleCandidates = candidates.filter((person) => roleMatches(person, role));
    if (roleCandidates.length === 1) unique = roleCandidates;
  }
  if (unique.length !== 1) {
    return {
      status: unique.length > 1 ? 'ambiguous' : 'unresolved',
      requestedName,
      candidates: unique.map((person) => ({ id: Number(person.id), name: person.name })),
    };
  }
  const person = unique[0];
  return { status: 'resolved', requestedName, person: { id: Number(person.id), name: person.name } };
}

async function resolvePeople(tmdb, names, options) {
  return mapWithConcurrency(names || [], CREDIT_CONCURRENCY, (name) => resolvePerson(tmdb, name, options));
}

async function creditsForPerson(tmdb, person, type, role, { signal, timeoutMs } = {}) {
  const response = type === 'movie'
    ? await tmdb.getPersonMovieCredits(person.id, { signal, timeoutMs })
    : await tmdb.getPersonTvCredits(person.id, { signal, timeoutMs });
  const source = role === 'director' ? response.crew || [] : response.cast || [];
  return source
    .filter((credit) => role !== 'director' || credit.job === 'Director')
    .filter((credit) => Number.isFinite(Number(credit.id)))
    .map((credit) => ({ ...credit, id: Number(credit.id), media_type: type }));
}

function intersectCreditSets(entries, personMatch) {
  if (!entries.length) return [];
  const occurrences = new Map();
  for (const credits of entries) {
    for (const credit of credits) {
      const key = `${credit.media_type}:${credit.id}`;
      const current = occurrences.get(key) || { credit, count: 0 };
      current.count += 1;
      occurrences.set(key, current);
    }
  }
  const required = personMatch === 'any' ? 1 : entries.length;
  return [...occurrences.values()].filter((entry) => entry.count >= required).map((entry) => entry.credit);
}

// A title must include every explicitly named person by default. `any` is
// intentionally opt-in so an exact multi-person query is never weakened.
async function personCreditCandidates(tmdb, { directors = [], actors = [], types = ['movie', 'tv'], personMatch = 'all', signal, timeoutMs } = {}) {
  const directorResolutions = await resolvePeople(tmdb, directors, { role: 'director', signal, timeoutMs });
  const actorResolutions = await resolvePeople(tmdb, actors, { role: 'actor', signal, timeoutMs });
  const resolutions = [...directorResolutions, ...actorResolutions];
  const failed = resolutions.filter((result) => result.status !== 'resolved');
  if (failed.length) return { candidates: [], resolutions, failed };
  const roles = [
    ...directorResolutions.map((result) => ({ person: result.person, role: 'director' })),
    ...actorResolutions.map((result) => ({ person: result.person, role: 'actor' })),
  ];
  const byType = {};
  for (const type of types) {
    const credits = await mapWithConcurrency(roles, CREDIT_CONCURRENCY, ({ person, role }) => creditsForPerson(tmdb, person, type, role, { signal, timeoutMs }), { signal });
    byType[type] = intersectCreditSets(credits, personMatch);
  }
  return { candidates: Object.values(byType).flat(), resolutions, failed: [] };
}

module.exports = {
  normalizeName,
  mapWithConcurrency,
  resolvePerson,
  resolvePeople,
  creditsForPerson,
  personCreditCandidates,
};
