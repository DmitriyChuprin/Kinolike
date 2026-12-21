const config = require('./recommendationConfig');
const { genresForType } = require('./recommendationConstraints');
const { scoreSemanticRelevance } = require('./semanticRelevance');
const { matchesKeyword } = require('./keywordStems');
const TERMS = {
  light: { positive: ['легк', 'light', 'feel good', 'feel-good', 'добрый', 'весел', 'комед'], negative: ['мрач', 'dark', 'horror', 'ужас'] },
  romantic: { positive: ['роман', 'romance', 'love', 'любов'], genres: ['10749'] },
  tense: { positive: ['напряж', 'tense', 'suspense', 'thriller', 'триллер'], genres: ['53'] },
  dark: { positive: ['мрач', 'dark', 'noir', 'нуар'], genres: ['80', '53'] },
  psychological: { positive: ['психолог', 'psychological', 'mind', 'trauma'] },
  intellectual: { positive: ['научн', 'science', 'философ', 'philosoph', 'intellectual', 'интеллект'], genres: ['878', '10765', '99'] },
  cozy: { positive: ['уют', 'cozy', 'comfort', 'warm', 'тепл'], genres: ['35', '10751'] },
  calm: { positive: ['спокой', 'calm', 'тих', 'relax'] },
};
const LABELS = { light: 'лёгкая атмосфера', romantic: 'романтическая линия', tense: 'напряжённая атмосфера', dark: 'мрачная атмосфера', psychological: 'психологическая тема', intellectual: 'научные или философские темы', cozy: 'уютная атмосфера', calm: 'спокойная атмосфера' };
function itemText(item) { return [item.title, item.name, item.overview, item.tagline, ...(item.keywords?.keywords || []).map((keyword) => keyword.name)].filter(Boolean).join(' ').toLocaleLowerCase(); }
function itemGenres(item) { return new Set((item.genres || []).map((genre) => String(genre.id))); }
function includesAny(text, terms) { return terms.some((term) => text.includes(term)); }
function evidenceFor(item, intent) {
  const text = itemText(item); const genres = itemGenres(item); const requested = [...(intent.mood || []), ...(intent.themes || [])]; const signals = [];
  for (const name of requested) { const rule = TERMS[String(name).toLowerCase()]; if (!rule) continue; const genreEvidence = (rule.genres || []).some((id) => genres.has(id) || (id === '878' && genres.has('10765')) || (id === '10765' && genres.has('878'))); signals.push({ name, supported: (genreEvidence || includesAny(text, rule.positive || [])) && !includesAny(text, rule.negative || []) }); }
  return signals;
}
function intentScore(item, intent, isSimilar = false) {
  const required = genresForType(intent.genres || intent.mustGenres || [], item.media_type); const genres = itemGenres(item); const genre = required.length ? required.filter((id) => genres.has(id)).length / required.length : 1; const evidence = evidenceFor(item, intent); const mood = evidence.length ? evidence.filter((entry) => entry.supported).length / evidence.length : 1; const words = [...(intent.keywords || []), ...(intent.themes || [])].filter((word) => !TERMS[String(word).toLowerCase()]); const text = itemText(item); const topical = words.length ? words.filter((word) => matchesKeyword(text, word)).length / words.length : 1; return { score: 0.45 * genre + 0.30 * mood + 0.20 * topical + 0.05 * (isSimilar ? 1 : 0), evidence };
}
function qualityScore(item) { const rating = Math.max(0, Math.min(10, Number(item.vote_average) || 0)); const votes = Math.max(0, Number(item.vote_count) || 0); const settings = config.QUERY_RANKING; return (((votes / (votes + settings.bayesianVotes)) * rating) + ((settings.bayesianVotes / (votes + settings.bayesianVotes)) * settings.bayesianPrior)) / 10; }
function popularityScore(item) { return Math.min(1, Math.log1p(Math.max(0, Number(item.popularity) || 0)) / Math.log1p(100)); }
function scoreCandidate(item, intent, isSimilar, reference) { const settings = config.QUERY_RANKING; const match = intentScore(item, intent, isSimilar); const semantic = scoreSemanticRelevance(item, intent, reference); const relevance = match.score * 0.65 + semantic.score * 0.35; const quality = qualityScore(item); const popularity = popularityScore(item); return { score: Math.round((relevance * settings.intent + quality * settings.quality + popularity * settings.popularity) * 100), components: { intent: relevance, semantic, quality, popularity, diversity: 0, evidence: match.evidence } }; }
function explain(item, intent, components, referenceTitle, directors, actors) { const labels = []; const genres = itemGenres(item); const text = itemText(item); if ((intent.genres || []).some((id) => genres.has(String(id)) || (String(id) === '878' && genres.has('10765')))) labels.push('соответствует жанру запроса'); const topical = (intent.keywords || []).filter((word) => matchesKeyword(text, word)); if (topical.length) labels.push(`по описанию: ${topical.slice(0, 2).join(', ')}`); for (const entry of components.evidence || []) if (entry.supported) labels.push(LABELS[String(entry.name).toLowerCase()] || String(entry.name)); if (directors?.length) labels.push(`режиссёр: ${directors.map((person) => person.name).join(', ')}`); else if (actors?.length) labels.push(`в актёрском составе: ${actors.map((person) => person.name).join(', ')}`); else if (referenceTitle) labels.push(`похож на «${referenceTitle}» по данным TMDB`); if (components.quality >= 0.7) labels.push('высокий рейтинг с учётом числа голосов'); return labels.slice(0, 3).join(' · ') || 'Соответствует подтверждённым параметрам запроса'; }
function diversifyAndBalance(scored, intent, limit) {
  const sorted = [...scored].sort((a, b) => b.score - a.score); const choose = (pool, target, selected) => { const counts = new Map(); for (const item of selected) for (const genre of item.genres || []) { const key = `${item.media_type}:${genre.id}`; counts.set(key, (counts.get(key) || 0) + 1); } for (const item of pool) { if (selected.length >= target) break; const repeated = (item.genres || []).some((genre) => (counts.get(`${item.media_type}:${genre.id}`) || 0) >= 3); if (repeated) continue; selected.push(item); for (const genre of item.genres || []) { const key = `${item.media_type}:${genre.id}`; counts.set(key, (counts.get(key) || 0) + 1); } } };
  const fill = (selected) => { for (const item of sorted) { if (selected.length >= limit) break; if (!selected.includes(item)) selected.push(item); } return selected; };
  // Порядок выдачи — по силе совпадения. Квоты по типу задают состав, но не
  // порядок: иначе фильм с меньшим score оказывается выше сериала с большим.
  const byScore = (selected) => selected.sort((a, b) => b.score - a.score);
  if (intent.content_type !== 'both') { const selected = []; choose(sorted, limit, selected); return byScore(fill(selected)); }
  const selected = []; const target = Math.ceil(limit * config.QUERY_RANKING.typeQuota); choose(sorted.filter((item) => item.media_type === 'movie'), target, selected); choose(sorted.filter((item) => item.media_type === 'tv'), target, selected); choose(sorted.filter((item) => !selected.includes(item)), limit, selected); return byScore(fill(selected));
}
module.exports = { evidenceFor, intentScore, qualityScore, popularityScore, scoreCandidate, explain, diversifyAndBalance };
