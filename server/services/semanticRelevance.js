// Deterministic semantic evidence used after TMDB retrieval. It is deliberately
// conservative: TMDB's combined TV Sci-Fi/Fantasy genre alone is not proof of
// science fiction, and Similar is a candidate source rather than relevance.
const SCIENCE = ['science fiction', 'sci-fi', 'scientific', 'space', 'astronaut', 'nasa', 'technology', 'artificial intelligence', 'time travel', 'alien', 'cosmos', 'научн', 'космос', 'астронавт', 'технолог', 'искусственн', 'временн', 'инопланет'];
const FANTASY = ['fantasy', 'magic', 'wizard', 'supernatural', 'vampire', 'werewolf', 'маг', 'волшеб', 'сверхъестеств', 'вампир'];
const SUPERHERO = ['superhero', 'super hero', 'marvel', 'dc comics', 'супергеро', 'мстител'];
const SPACE = ['space', 'astronaut', 'nasa', 'cosmos', 'galaxy', 'planet', 'космос', 'астронавт', 'галактик', 'планет'];
const TIME_TRAVEL = ['time travel', 'time-travel', 'temporal', 'timeloop', 'time loop', 'путешеств.*времен', 'машин.*времен', 'временн.*петл'];
const HUMOUR = ['comedy', 'humor', 'humour', 'satire', 'witty', 'комеди', 'юмор', 'сатир', 'ирони'];
const INTELLECTUAL = ['science', 'scientific', 'philosoph', 'intellectual', 'theory', 'научн', 'философ', 'интеллект', 'теори'];
const TWIST = ['twist', 'unpredictable', 'surprise ending', 'неожиданн', 'развяз', 'поворот сюжета'];
const LIGHT = ['light-hearted', 'feel good', 'feel-good', 'uplifting', 'warm', 'charming', 'лёгк', 'легк', 'весёл', 'уют'];

function words(item) {
  return [item.title, item.name, item.overview, item.tagline, ...(item.keywords?.keywords || []).map((keyword) => keyword.name)]
    .filter(Boolean).join(' ').toLocaleLowerCase();
}
function count(text, list) { return list.filter((term) => text.includes(term)).length; }
function genres(item) { return new Set((item.genres || []).map((genre) => Number(genre.id))); }
function requestedScience(intent) { return (intent.mustGenres || intent.genres || []).map(Number).includes(878); }

function requestedThemes(intent = {}) {
  return new Set([...(intent.themes || []), ...(intent.mood || []), ...(intent.keywords || [])]
    .map((value) => String(value).toLowerCase()));
}

function hasTerm(text, terms) {
  return terms.some((term) => term.includes('.*') ? new RegExp(term, 'i').test(text) : text.includes(term));
}

function semanticFlags(item, intent) {
  const text = words(item);
  const itemGenreIds = genres(item);
  const requested = requestedThemes(intent);
  return {
    space: hasTerm(text, SPACE),
    timeTravel: hasTerm(text, TIME_TRAVEL),
    humour: itemGenreIds.has(35) && hasTerm(text, HUMOUR),
    intellectual: hasTerm(text, INTELLECTUAL),
    twist: hasTerm(text, TWIST),
    light: hasTerm(text, LIGHT) || (itemGenreIds.has(35) && !itemGenreIds.has(18) && !itemGenreIds.has(80) && !itemGenreIds.has(53) && !itemGenreIds.has(27)),
    romanticComedy: itemGenreIds.has(35) && itemGenreIds.has(10749) && !itemGenreIds.has(16) && !itemGenreIds.has(10751),
    requiresSpace: requested.has('space'),
    requiresTimeTravel: requested.has('time_travel'),
    requiresIntellectualHumour: requested.has('intellectual_humor'),
    requiresTwist: requested.has('twist'),
    requiresLight: requested.has('light'),
    requiresRomanticComedy: requested.has('romantic_comedy'),
  };
}

function scoreSemanticRelevance(item, intent = {}, reference = null) {
  const text = words(item); const science = count(text, SCIENCE); const fantasy = count(text, FANTASY); const superhero = count(text, SUPERHERO);
  let score = 0.5;
  if (requestedScience(intent)) {
    score += science ? 0.35 : -0.45;
    if (!science) score -= Math.min(0.25, fantasy * 0.12 + superhero * 0.12);
  }
  const flags = semanticFlags(item, intent);
  if (flags.requiresSpace) score += flags.space ? 0.25 : -0.5;
  if (flags.requiresTimeTravel) score += flags.timeTravel ? 0.35 : -0.6;
  if (flags.requiresIntellectualHumour) score += flags.humour && flags.intellectual ? 0.3 : -0.6;
  if (flags.requiresTwist) score += flags.twist ? 0.18 : -0.25;
  if (flags.requiresLight) score += flags.light ? 0.16 : -0.28;
  if (flags.requiresRomanticComedy) score += flags.romanticComedy ? 0.24 : -0.55;
  if (reference) {
    const refGenres = new Set((reference.genres || []).map(Number)); const itemGenres = genres(item);
    const commonGenres = [...refGenres].filter((genre) => itemGenres.has(genre)).length;
    const refKeywords = (reference.keywords || []).map((keyword) => String(keyword).toLocaleLowerCase()).filter((keyword) => keyword.length > 3);
    const commonKeywords = refKeywords.filter((keyword) => text.includes(keyword)).length;
    score += Math.min(0.25, commonGenres * 0.08 + commonKeywords * 0.08);
    if (commonGenres === 0 && commonKeywords === 0) score -= 0.35;
  }
  return { score: Math.max(0, Math.min(1, score)), science, fantasy, superhero, ...flags };
}

function isSemanticallyRelevant(item, intent, reference) {
  const evidence = scoreSemanticRelevance(item, intent, reference);
  if (requestedScience(intent) && evidence.science === 0) return false;
  // Superhero/fantasy works frequently carry generic cosmic words in TMDB
  // metadata. They are not a reliable answer to an explicit science-fiction
  // or time-travel request unless the user asked for that subgenre.
  if ((evidence.requiresSpace || evidence.requiresTimeTravel) && evidence.superhero > 0) return false;
  if (evidence.requiresSpace && !evidence.space) return false;
  if (evidence.requiresTimeTravel && !evidence.timeTravel) return false;
  if (evidence.requiresIntellectualHumour && !(evidence.humour && evidence.intellectual)) return false;
  if (evidence.requiresTwist && !evidence.twist) return false;
  if (evidence.requiresLight && !evidence.light) return false;
  if (evidence.requiresRomanticComedy && !evidence.romanticComedy) return false;
  if (reference && evidence.score < 0.35) return false;
  return true;
}

module.exports = { scoreSemanticRelevance, isSemanticallyRelevant };
