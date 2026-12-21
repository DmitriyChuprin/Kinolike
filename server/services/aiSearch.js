/**
 * AI Search Service — модульный pipeline для поиска фильмов
 * по естественному языковому запросу пользователя.
 *
 * Architecture:
 *   parse_user_request → build_user_profile → search_candidates →
 *   calculate_personal_score → calculate_query_match → rank_candidates →
 *   apply_diversity → generate_recommendation_reason
 *
 * Fallback: если AI недоступен, используется жанровый поиск без LLM.
 */

const OpenAI = require('openai');
const db = require('../db/database');
const tmdbService = require('./tmdb');
const {
  build_user_profile,
  movie_data,
  calculate_movie_score,
  calculate_mainstream_score,
  calculate_vote_confidence,
  calculate_imdb_vote_confidence,
  calculate_imdb_quality_score,
  calculate_weighted_score,
  has_imdb_rating,
  calculate_quality_score: calculate_personal_quality_score,
  calculate_freshness_score,
  candidate_thresholds,
  reason_for,
} = require('./personalRecommendations');
const config = require('./recommendationConfig');
const tasteProfileService = require('./tasteProfile');
const recommendationHistory = require('./recommendationHistory');
const { normalizeRecommendationIntent } = require('./recommendationIntent');
const {
  matchesHardConstraints,
  genresForType,
  dateYear,
  textMatches,
} = require('./recommendationConstraints');
const { personCreditCandidates, mapWithConcurrency } = require('./personSearch');
const { createRecommendationContext, RecommendationTimeoutError, waitFor } = require('./recommendationRuntime');
const intentCache = require('./recommendationIntentCache');
const { scoreCandidate: scoreQueryCandidate, explain: explainQueryCandidate, diversifyAndBalance } = require('./queryRanking');
const { isSemanticallyRelevant } = require('./semanticRelevance');
const { keywordStems } = require('./keywordStems');

// Жанры сериалов, которые никогда не являются ответом на текстовый запрос:
// 10767 — ток-шоу (у них в TMDB жанр «Комедия», поэтому они лезли в подборки
// вроде «лёгкая комедия на вечер»).
const EXCLUDED_TV_GENRES = ['10767'];

// Проверка формата: сериал-ток-шоу отсекается до hydration.
function isExcludedFormat(item, type) {
  if (type !== 'tv') return false;
  const genres = [...(item.genres || []), ...(item.genre_ids || [])];
  return genres.some((genre) => EXCLUDED_TV_GENRES.includes(String(genre?.id ?? genre)));
}

// ─── AI Client ──────────────────────────────────────────────────────

let client = null;
let MODEL = 'gpt-4o';
let TIMEOUT = 30;
const LLM_TIMEOUT_MS = Math.min(Math.max(parseInt(process.env.AI_SEARCH_LLM_TIMEOUT_MS) || 15000, 1000), 30000);
const AI_RERANK_ENABLED = process.env.AI_RERANK_ENABLED === 'true';
// Disabled by default. Keep this independent of the legacy personalized
// reranker so an experiment cannot silently alter the text-search API.
const AI_SEMANTIC_RERANK_ENABLED = process.env.AI_SEMANTIC_RERANK_ENABLED === 'true';
// Live evaluation showed TMDB title Search is not a semantic/keyword source.
// Keep the bounded expansion opt-in until a source with suitable thematic
// recall is available; tests can explicitly measure it without API changes.
const AI_QUERY_EXPANSION_ENABLED = process.env.AI_QUERY_EXPANSION_ENABLED === 'true';

if (process.env.AI_API_KEY) {
  try {
    client = new OpenAI({
      apiKey: process.env.AI_API_KEY,
      baseURL: process.env.AI_BASE_URL || 'https://api.openai.com/v1',
      // A retry can make one browser request exceed the reverse-proxy budget.
      // The deterministic parser/ranker is the fast, safe fallback instead.
      maxRetries: 0,
    });
    MODEL = process.env.AI_MODEL || 'gpt-4o';
    TIMEOUT = parseInt(process.env.AI_TIMEOUT) || 30;
  } catch (e) {
    console.warn('[AI Search] AI client init failed, will use fallback:', e.message);
  }
}

// ─── Valid TMDB Genre IDs ───────────────────────────────────────────

const VALID_MOVIE_GENRES = new Set([28,12,16,35,80,99,18,10749,10751,14,36,27,10402,9648,878,53,10752,37]);
const VALID_TV_GENRES = new Set([10759,16,35,80,99,18,10751,10762,9648,10763,10764,10765,10766,10767,10768,37]);

// ─── JSON Schema Validation ─────────────────────────────────────────

function validateSearchParams(data) {
  if (!data || typeof data !== 'object') return false;
  // Preserve the tolerant legacy boundary: malformed optional parser fields
  // are normalized rather than turning a recoverable LLM response into a 5xx.
  const source = { ...data };
  const from = source.yearFrom ?? source.year_from;
  const to = source.yearTo ?? source.year_to;
  if (from != null && to != null && Number(from) > Number(to)) {
    source.yearFrom = to;
    source.yearTo = from;
  }
  const requestType = source.requestType || source.request_type;
  if (requestType && !['recommendation', 'similar'].includes(requestType)) source.requestType = 'recommendation';
  const contentType = source.contentType || source.content_type || source.media_type;
  if (contentType && !['movie', 'tv', 'both'].includes(contentType)) source.contentType = 'both';
  if (source.country && !/^[A-Z]{2}$/i.test(source.country)) source.country = null;
  if (source.language && !/^[a-z]{2}$/i.test(source.language)) source.language = null;
  const normalized = normalizeRecommendationIntent(source);
  if (!normalized) return false;
  normalized.mustGenres = normalized.mustGenres.filter((genre) => VALID_MOVIE_GENRES.has(Number(genre)) || VALID_TV_GENRES.has(Number(genre)));
  normalized.excludeGenres = normalized.excludeGenres.filter((genre) => VALID_MOVIE_GENRES.has(Number(genre)) || VALID_TV_GENRES.has(Number(genre)));
  if (normalized.excludeAnimation && !normalized.excludeGenres.includes('16')) normalized.excludeGenres.push('16');
  if (normalized.excludeHorror && !normalized.excludeGenres.includes('27')) normalized.excludeGenres.push('27');
  Object.assign(normalized, {
    genres: normalized.mustGenres,
    excluded_genres: normalized.excludeGenres,
    prefer_mainstream: normalized.preferHiddenGems ? false : normalized.preferMainstream,
    prefer_recent: normalized.preferClassics ? false : normalized.preferRecent,
  });
  Object.assign(data, normalized);
  return true;
}

// ─── 1. Parse User Request ──────────────────────────────────────────

async function parse_user_request_uncached(query, { signal, timeoutMs } = {}) {
  if (!client) {
    console.warn('[AI Search] AI unavailable, using fallback parsing');
    return fallback_parse(query);
  }

  const systemPrompt = `Ты — аналитик кино-поиска. Преобразуй естественный запрос пользователя в структурированные параметры поиска.

Верни ТОЛЬКО JSON объект (без markdown-обёрток):
{
  "schemaVersion": 1,
  "contentType": "both",
  "mustGenres": [/* TMDB genre ID как строки */],
  "excludeGenres": [/* ID жанров для исключения */],
  "keywords": [/* ключевые слова из запроса */],
  "excludeKeywords": [/* исключаемые ключевые слова */],
  "mood": [/* одно или несколько: light, fun, dark, tense, atmospheric, intellectual, emotional, action, romantic */],
  "referenceTitle": null,
  "referenceType": null,
  "directors": [/* real names explicitly requested */],
  "actors": [/* real names explicitly requested */],
  "themes": [/* story themes explicitly requested */],
  "constraints": [/* other explicit restrictions */],
  "yearFrom": null,
  "yearTo": null,
  "runtimeMin": null,
  "runtimeMax": null,
  "language": null,
  "country": null,
  "sort": "personal_match",
  "strictness": "strict",
  "excludeAnimation": false,
  "excludeHorror": false,
  "excludeViolence": false,
  "personalization": "none",
  "personMatch": "all",
  "requestType": "recommendation",
  "preferMainstream": true,
  "preferHiddenGems": false,
  "preferClassics": false,
  "preferRecent": false
}

request_type: "recommendation" (обычный запрос) или "similar" (похожее на что-то).

ID жанров фильмов TMDB:
28-Боевик, 12-Приключения, 16-Мультфильм, 35-Комедия, 80-Криминал, 99-Документальный, 18-Драма, 10751-Семейный, 14-Фэнтези, 36-Исторический, 27-Ужасы, 10402-Музыка, 9648-Детектив, 10749-Мелодрама, 878-Фантастика, 53-Триллер, 10752-Военный, 37-Вестерн

ID жанров сериалов TMDB:
10759-Боевик/Приключения, 16-Мультсериал, 35-Комедийный, 80-Криминальный, 99-Документальный, 18-Драматический, 10751-Семейный, 10762-Детский, 9648-Детективный, 10763-Новости, 10764-Реалити, 10765-Sci-Fi/Fantasy, 10766-Мыльная опера, 10767-Ток-шоу, 10768-Военный, 37-Вестерн

Правила:
- Если пользователь указал «фильм» — contentType = "movie", если «сериал» — contentType = "tv"; иначе "both"
- Сохраняй имена режиссёров и актёров в directors/actors. Не выдавай названий фильмов.
- Если названы несколько персон, personMatch="all" означает совместное участие; "any" разрешён только когда пользователь явно просит любого из них.
- Если запрос содержит «похожее на [название]» — referenceTitle = название, requestType = "similar"
- Не придумывай параметры, которых нет в запросе (оставляй null/пустой массив)
- yearFrom/yearTo — только если пользователь явно указал год или период. Одиночный год означает точный год.
- «без ужасов» → excludeHorror=true; «без мультфильмов/анимации» → excludeAnimation=true. Не запрещай анимацию без явного запроса.
- country — только если явно указал (RU, US, FR, JP и т.д.)
- language — только если явно указал язык
- «русский», «российский» → language = "ru", country = "RU"
- «советский», «советское кино», «из СССР» → yearTo = 1991, country не ставь
- По умолчанию prefer_mainstream = true для обычного вечернего просмотра
- «малоизвестный», «редкий», «нишевый», «скрытая жемчужина» → prefer_hidden_gems = true
- «классический», «старый фильм», конкретные 60-е/70-е/80-е/90-е → prefer_classics = true
- «новый», «современный», «последних лет» → prefer_recent = true
- «популярный», «известный», «для вечера» → prefer_mainstream = true
- Отвечай ТОЛЬКО валидным JSON`;

  const callLLM = async (temp) => {
    const response = await client.chat.completions.create({
      model: MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: query },
      ],
      temperature: temp,
      max_tokens: 500,
      timeout: Math.max(1_000, Math.min(LLM_TIMEOUT_MS, timeoutMs || LLM_TIMEOUT_MS)), signal,
    });
    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error('AI не вернул контент');
    let cleaned = content.trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```json?\n?/, '').replace(/\n?```$/, '');
    }
    return JSON.parse(cleaned);
  };

  try {
    const params = await callLLM(0.3);
    if (!validateSearchParams(params)) {
      console.warn('[AI Search] AI returned invalid params, retrying...');
      const retry = await callLLM(0.1);
      if (!validateSearchParams(retry)) throw new Error('AI returned invalid JSON schema twice');
      return applyExplicitQueryConstraints(query, retry);
    }
    return applyExplicitQueryConstraints(query, params);
  } catch (error) {
    if (error instanceof SyntaxError) {
      console.log('[AI Search] Invalid JSON from AI, retrying...');
      try {
        const retry = await callLLM(0.1);
        if (validateSearchParams(retry)) return retry;
      } catch (_) { /* fall through */ }
    }
    console.error('[AI Search] AI parse failed, using fallback:', error.message);
    return fallback_parse(query);
  }
}

async function parse_user_request(query, options = {}) {
  return intentCache.getOrParse(query, () => parse_user_request_uncached(query, options), { signal: options.signal });
}

/**
 * Fallback parsing without AI — keyword-based genre matching
 */
function fallback_parse(query, { now = new Date() } = {}) {
  const q = query.toLowerCase();
  const result = {
    genres: [], excluded_genres: [], keywords: [], excluded_keywords: [],
    mood: [], similar_to: [], directors: [], actors: [], themes: [], constraints: [], year_from: null, year_to: null,
    runtime_min: null, runtime_max: null, language: null, country: null,
    media_type: null, content_type: 'both',
    prefer_mainstream: true, prefer_hidden_gems: false, prefer_classics: false, prefer_recent: false,
    sort_preference: 'personal_match', request_type: 'recommendation',
  };

  result.prefer_hidden_gems = /(малоизвест|непопуляр|редк|нишев|скрыт(?:ая|ые)?\s+жемчужин|underrated|rare|hidden\s+gem)/i.test(q);
  result.prefer_classics = /(классичес|классик|стар(?:ый|ое|ые|ую|ого|ых)\b|\b(?:60|70|80|90)[ -]?х\b)/i.test(q);
  result.prefer_recent = /(нов(?:ый|ое|инки)|современн|последн(?:их|ие)\s+лет|свеж)/i.test(q);
  if (result.prefer_hidden_gems) result.prefer_mainstream = false;
  if (/сериал|series|show/i.test(q)) result.media_type = result.content_type = 'tv';
  else if (/фильм|кино|movie/i.test(q)) result.media_type = result.content_type = 'movie';

  // Genre keywords mapping (Russian)
  const genreMap = {
    'комеди': '35', 'боевик': '28', 'приключени': '12', 'мульт': '16',
    'криминал': '80', 'документал': '99', 'драм': '18', 'семейн': '10751', 'семь': '10751',
    'фэнтези': '14', 'историческ': '36', 'ужас': '27', 'музык': '10402',
    'детектив': '9648', 'мелодрам': '10749', 'романтич': '10749',
    // Covers both «фантастика» and adjective forms such as
    // «фантастические сериалы».
    'фантасти': '878', 'триллер': '53', 'военн': '10752', 'вестерн': '37',
  };

  for (const [keyword, genreId] of Object.entries(genreMap)) {
    if (q.includes(keyword)) result.genres.push(genreId);
  }
  // "Научная фантастика" is a specific explicit genre phrase.  The broader
  // adjective "научный" alone must not turn documentaries into Sci-Fi.
  if (/научн[а-яё]*\s+фантасти/i.test(q) && !result.genres.includes('878')) result.genres.push('878');

  // Excluded genres
  if (q.includes('без ужас')) {
    result.excluded_genres.push('27');
    result.genres = result.genres.filter((genre) => genre !== '27');
    result.excludeHorror = true;
  }
  if (q.includes('без драм')) result.excluded_genres.push('18');
  if (/без\s+(?:мульт|анимац)/i.test(q)) {
    result.excluded_genres.push('16');
    result.excludeAnimation = true;
  }
  if (/без(?:\s+[а-яё]+){0,3}\s+насили/i.test(q)) result.excludeViolence = true;
  if (/без\s+(?:ч[её]рн(?:ого|ый)?\s+юмор)/i.test(q)) result.excluded_keywords.push('black comedy');

  const director = q.match(/(?:фильмы|кино|работы)\s+([а-яёa-z .'-]+?)(?:\s*$|\s+(?:с|без|после))/i);
  if (director && /ричи/i.test(director[1])) result.directors.push('Guy Ritchie');
  const actor = q.match(/(?:с|участием)\s+([а-яёa-z .'-]+?)(?:\s*$|\s+(?:после|без))/i);
  if (actor && /брэд|брэдом|питт/i.test(actor[1])) result.actors.push('Brad Pitt');

  // Similar to
  const similarMatch = q.match(/похож(?:ее|ие|ий|ая|ие)?\s+на\s+(.+?)(?:\s*$)/i);
  if (similarMatch) {
    result.similar_to = [similarMatch[1].trim()];
    result.request_type = 'similar';
  }

  // Year extraction
  const yearMatch = q.match(/(\d{4})\s*(?:год|г\.|года)?/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1]);
    if (year >= 1900 && year <= 2030) {
      result.year_from = year;
      result.year_to = year;
    }
  }
  const decadeMatch = q.match(/(?:^|\s)(20|30|40|50|60|70|80|90)[ -]?х(?:\s|$|[,.!?])/i);
  if (decadeMatch) {
    const decade = Number(decadeMatch[1]) + (Number(decadeMatch[1]) < 30 ? 2000 : 1900);
    result.year_from = decade;
    result.year_to = decade + 9;
  }
  const lastYears = q.match(/последн(?:их|ие)\s+(\d{1,2})\s+лет/i);
  if (lastYears) {
    result.year_to = now.getUTCFullYear();
    result.year_from = result.year_to - Math.max(1, Number(lastYears[1])) + 1;
  }
  const wordYears = q.match(/последн(?:их|ие)\s+(тр[её]х|четыр[её]х|пяти|шести|семи|восьми|девяти|десяти)\s+лет/i);
  if (wordYears) {
    const years = { трех: 3, трёх: 3, четырех: 4, четырёх: 4, пяти: 5, шести: 6, семи: 7, восьми: 8, девяти: 9, десяти: 10 }[wordYears[1]];
    result.year_to = now.getUTCFullYear();
    result.year_from = result.year_to - years + 1;
  }

  const hoursMatch = q.match(/(?:примерно|около)?\s*(\d+(?:[.,]\d+)?)\s*(?:час|часа|часов)/i);
  if (hoursMatch) result.runtime_max = Math.round(Number(hoursMatch[1].replace(',', '.')) * 60 + 15);
  const wordHours = q.match(/(?:примерно|около|на)?\s*(полтора|два|три)\s*(?:час|часа|часов)/i);
  if (wordHours) result.runtime_max = Math.round(({ полтора: 1.5, два: 2, три: 3 }[wordHours[1]]) * 60 + 15);

  // Mood keywords
  if (q.includes('лёгк') || q.includes('легк')) result.mood.push('light');
  if (q.includes('напряжённ') || q.includes('напряженн')) result.mood.push('tense');
  if (q.includes('атмосферн')) result.mood.push('atmospheric');
  if (q.includes('умн') || q.includes('интеллектуальн')) result.mood.push('intellectual');
  if (q.includes('смешн') || q.includes('весёл')) result.mood.push('fun');
  if (q.includes('грустн') || q.includes('трогательн')) result.mood.push('emotional');
  if (/уют|cozy|комфортн/i.test(q)) result.mood.push('cozy', 'calm');
  if (/мрач|dark|нуар/i.test(q)) result.mood.push('dark');
  if (/психолог/i.test(q)) result.mood.push('psychological');
  if (/научн|science/i.test(q)) result.mood.push('intellectual');
  if (/философ/i.test(q)) result.themes.push('intellectual');

  if (/российск/i.test(q)) {
    result.country = 'RU';
  }
  // A country request is not an implicit original-language request: Russian
  // productions can legitimately have another original language in TMDB.
  if (/русскоязычн|на русском/i.test(q)) {
    result.language = 'ru';
  }

  if (/космос|космическ|астронавт|галактик/i.test(q)) result.themes.push('space');
  if (/(?:путешеств|машин)[а-яё ]*времен|временн(?:ая|ые|ой)?\s+петл/i.test(q)) result.themes.push('time_travel');
  if (/интеллектуальн[а-яё ]*юмор|умн[а-яё ]*юмор/i.test(q)) {
    result.themes.push('intellectual_humor');
    if (!result.genres.includes('35')) result.genres.push('35');
  }
  if (/(?:романтическ|ромком)[а-яё ]*комеди|комеди[а-яё ]*романтическ/i.test(q)) result.themes.push('romantic_comedy');
  if (/неожиданн[а-яё ]*развяз|непредсказуем[а-яё ]*финал/i.test(q)) result.themes.push('twist');

  // Keep externally visible legacy aliases, but validate every fallback result
  // against the same versioned schema as an LLM result.
  validateSearchParams(result);
  return result;
}

/**
 * The LLM is useful for non-literal intent, but it must not override a fact
 * stated plainly in the query.  This narrow post-validation layer only
 * asserts deterministic text facts (type, explicit years/periods, genres,
 * exclusions and locale).  It deliberately leaves model-provided mood,
 * themes, people and ranking preferences intact.
 */
function applyExplicitQueryConstraints(query, params, { now = new Date() } = {}) {
  const explicit = fallback_parse(query, { now });
  const text = String(query || '').toLocaleLowerCase();
  const hasMovie = /фильм|кино|\bmovie\b/i.test(text);
  const hasTv = /сериал|\bseries\b|\bshow\b/i.test(text);
  const explicitType = hasMovie && hasTv ? 'both' : hasMovie ? 'movie' : hasTv ? 'tv' : null;

  if (explicitType) {
    params.contentType = explicitType;
    params.content_type = explicitType;
    params.media_type = explicitType === 'both' ? null : explicitType;
  }

  // `fallback_parse` only sets dates where the input states an exact year,
  // decade or relative interval.  Never replace an LLM date otherwise.
  if (explicit.year_from != null || explicit.year_to != null) {
    params.yearFrom = params.year_from = explicit.year_from;
    params.yearTo = params.year_to = explicit.year_to;
  } else if (/последних\s+лет/i.test(text) && !/последних\s+(?:\d+|тр[её]х|четыр[её]х|пяти|шести|семи|восьми|девяти|десяти)\s+лет/i.test(text)) {
    // «Последних лет» is a recency preference, not an exact calendar range.
    // Do not let a guessed LLM year turn it into a hard zero-result filter.
    params.yearFrom = params.year_from = null;
    params.yearTo = params.year_to = null;
  }

  const merge = (left, right) => [...new Set([...(left || []).map(String), ...(right || []).map(String)])];
  if (explicit.genres.length) {
    const genres = merge(params.mustGenres || params.genres, explicit.genres);
    params.mustGenres = params.genres = genres;
  }
  if (explicit.excluded_genres.length) {
    const excluded = merge(params.excludeGenres || params.excluded_genres, explicit.excluded_genres);
    params.excludeGenres = params.excluded_genres = excluded;
  }
  if (explicit.mood.length) params.mood = merge(params.mood, explicit.mood);
  if (explicit.themes.length) params.themes = merge(params.themes, explicit.themes);
  if (explicit.country) {
    params.country = explicit.country;
    // «Российский» states production country, not necessarily TMDB's
    // original-language field. Keep language strict only when the user said
    // it explicitly (for example, «на русском»).
    if (!explicit.language) params.language = null;
  }
  if (explicit.language) params.language = explicit.language;
  if (explicit.excludeAnimation) params.excludeAnimation = true;
  if (explicit.excludeHorror) params.excludeHorror = true;
  if (explicit.excludeViolence) params.excludeViolence = true;
  if (explicit.prefer_recent) {
    params.preferRecent = true;
    params.prefer_recent = true;
  }

  // Return the same normalized, legacy-compatible object as validateSearchParams.
  if (!validateSearchParams(params)) throw new Error('Explicit query constraints produced invalid intent');
  return params;
}

// ─── 2. Build User Profile ──────────────────────────────────────────

async function build_user_profile_data(userId) {
  const [watched, rejected] = await Promise.all([
    db.query(
      `SELECT ul.*, mm.data as details, mm.imdb_id, mm.imdb_rating, mm.imdb_votes
       FROM user_lists ul
       LEFT JOIN media_metadata mm ON mm.tmdb_id = ul.tmdb_id AND mm.media_type = ul.media_type
       WHERE ul.user_id = $1 AND ul.status = 'watched' AND ul.rating IS NOT NULL
       ORDER BY ul.watched_at DESC NULLS LAST`,
      [userId]
    ),
    db.query(
      `SELECT tmdb_id FROM user_lists WHERE user_id = $1 AND status = 'not_interested'`,
      [userId]
    ),
  ]);

  const watchedItems = watched.rows.filter(r => r.details);
  const ratedCount = watchedItems.length;
  const profile = build_user_profile(watchedItems);

  // Adaptive weights based on data availability
  let personalWeight = 0.25; // Default
  if (ratedCount < 5) personalWeight = 0.10;
  if (ratedCount < 3) personalWeight = 0.05;
  if (ratedCount >= 15) personalWeight = 0.30;
  if (ratedCount >= 30) personalWeight = 0.35;

  const [preferences, feedbackSignals] = await Promise.all([
    tasteProfileService.getPreferences(userId).catch(() => ({})),
    recommendationHistory.getFeedbackSignals(userId).catch(() => ({})),
  ]);
  return {
    watchedItems,
    rejectedIds: new Set(rejected.rows.map(r => r.tmdb_id)),
    highRated: watchedItems.filter(r => r.rating >= 8).slice(0, 20),
    lowRated: watchedItems.filter(r => r.rating <= 4).slice(0, 10),
    profile,
    ratedCount,
    personalWeight,
    isSufficient: profile.isSufficient,
    preferences,
    feedbackSignals,
  };
}

// ─── 3. Search Candidates ───────────────────────────────────────────

function extractKeywordsFromData(data) {
  if (!data) return [];
  const kw = data.keywords?.keywords;
  if (!Array.isArray(kw)) return [];
  return kw.map(k => k.name || '').filter(Boolean);
}

function candidate_has_sufficient_data(row, params) {
  const data = row.data || {};
  const thresholds = candidate_thresholds(params);
  const votes = Number(data.vote_count ?? row.vote_count) || 0;
  const rating = Number(data.vote_average ?? row.vote_average) || 0;
  const popularity = Number(data.popularity ?? row.popularity) || 0;
  const minimumVotes = params.min_vote_count ?? thresholds.minimum_vote_count;
  const minimumRating = params.min_rating ?? thresholds.minimum_tmdb_rating;
  if (votes < minimumVotes || rating < minimumRating) return false;
  if (thresholds.minimum_popularity && popularity > 0 && popularity < thresholds.minimum_popularity) return false;

  // Standard recommendations need enough TMDB context to explain why a title
  // was selected. Explicit hidden-gem requests can use sparse metadata.
  const overview = String(data.overview || row.overview || '').trim();
  const keywords = extractKeywordsFromData(data);
  return params.prefer_hidden_gems || overview.length > 0 || keywords.length > 0;
}

async function search_candidates(userId, params) {
  const startedAt = Date.now();
  const { genres, excluded_genres, year_from, year_to, language } = params;
  const thresholds = candidate_thresholds(params);

  let query = `
    SELECT mm.tmdb_id, mm.media_type, mm.data, mm.release_year, mm.title, mm.poster_path, mm.overview,
           mm.imdb_id, mm.imdb_rating, mm.imdb_votes,
           array_agg(DISTINCT g.id) FILTER (WHERE g.id IS NOT NULL) as genre_ids
    FROM media_metadata mm
    LEFT JOIN media_genres mg ON mg.media_metadata_id = mm.id
    LEFT JOIN genres g ON g.id = mg.genre_id
    WHERE 1 = 1
  `;
  const queryParams = [userId];
  let paramIdx = 2;

  if (params.library_scope === 'watchlist') {
    query += ` AND EXISTS (
      SELECT 1 FROM user_lists ul
      WHERE ul.user_id = $1 AND ul.tmdb_id = mm.tmdb_id
        AND ul.media_type = mm.media_type AND ul.status = 'want_to_watch'
    )`;
  } else if (params.library_scope === 'exclude_watched') {
    query += ` AND NOT EXISTS (
      SELECT 1 FROM user_lists ul
      WHERE ul.user_id = $1 AND ul.tmdb_id = mm.tmdb_id
        AND ul.media_type = mm.media_type AND ul.status IN ('watched', 'not_interested')
    )`;
  } else if (params.library_scope === 'exclude_rejected') {
    query += ` AND NOT EXISTS (
      SELECT 1 FROM user_lists ul
      WHERE ul.user_id = $1 AND ul.tmdb_id = mm.tmdb_id
        AND ul.media_type = mm.media_type AND ul.status = 'not_interested'
    )`;
  } else {
    // Backward-compatible behaviour for the existing KinoLike UI.
    query += ` AND NOT EXISTS (
      SELECT 1 FROM user_lists ul
      WHERE ul.user_id = $1 AND ul.tmdb_id = mm.tmdb_id
        AND ul.media_type = mm.media_type
    )`;
  }

  if (params.media_type) {
    query += ` AND mm.media_type = $${paramIdx++}`;
    queryParams.push(params.media_type);
  }

  if (genres && genres.length > 0) {
    const genreInts = genres.map(g => parseInt(g)).filter(n => !isNaN(n));
    if (genreInts.length > 0) {
      query += ` AND EXISTS (
        SELECT 1 FROM media_genres required_genre
        WHERE required_genre.media_metadata_id = mm.id
          AND required_genre.genre_id = ANY($${paramIdx}::int[])
      )`;
      queryParams.push(genreInts);
      paramIdx++;
    }
  }

  if (excluded_genres && excluded_genres.length > 0) {
    const exInts = excluded_genres.map(g => parseInt(g)).filter(n => !isNaN(n));
    if (exInts.length > 0) {
      query += ` AND NOT EXISTS (
        SELECT 1 FROM media_genres excluded_genre
        WHERE excluded_genre.media_metadata_id = mm.id
          AND excluded_genre.genre_id = ANY($${paramIdx}::int[])
      )`;
      queryParams.push(exInts);
      paramIdx++;
    }
  }

  // Apply quality thresholds before ORDER BY/LIMIT. Previously the query
  // selected the 300 highest-rated rows first (often titles with very few
  // votes), and candidate_has_sufficient_data then discarded all of them.
  query += ` AND COALESCE(mm.data->>'vote_count', '0')::float >= $${paramIdx}`;
  queryParams.push(params.min_vote_count ?? thresholds.minimum_vote_count);
  paramIdx++;
  query += ` AND COALESCE(mm.data->>'vote_average', '0')::float >= $${paramIdx}`;
  queryParams.push(params.min_rating ?? thresholds.minimum_tmdb_rating);
  paramIdx++;
  if (thresholds.minimum_popularity) {
    query += ` AND (
      COALESCE(mm.data->>'popularity', '0')::float <= 0
      OR COALESCE(mm.data->>'popularity', '0')::float >= $${paramIdx}
    )`;
    queryParams.push(thresholds.minimum_popularity);
    paramIdx++;
  }

  query += ` GROUP BY mm.id`;
  query += ` HAVING COUNT(DISTINCT g.id) > 0`;
  query += ` ORDER BY COALESCE(mm.data->>'vote_average', '0')::float DESC`;
  // Ranking compares every candidate with the user's watched catalogue. The
  // configured bound is therefore part of the request latency contract; the
  // previous literal 300 silently bypassed CANDIDATE_LIMIT (60).
  query += ` LIMIT ${config.CANDIDATE_LIMIT}`;

  const { rows } = await db.query(query, queryParams);
  const filtered = rows.filter(row => candidate_has_sufficient_data(row, params)).filter(row => {
    const data = row.data || {};
    if (year_from && row.release_year < year_from) return false;
    if (year_to && row.release_year > year_to) return false;
    const runtime = Number(data.runtime || (Array.isArray(data.episode_run_time) ? data.episode_run_time[0] : 0)) || 0;
    if (params.runtime_min && runtime && runtime < params.runtime_min) return false;
    if (params.runtime_max && runtime && runtime > params.runtime_max) return false;
    if (params.mini_series_only && row.media_type === 'tv' && !/mini/i.test(String(data.type || ''))) return false;
    if (language) {
      const lang = (data.original_language || '').toLowerCase();
      if (lang !== language.toLowerCase()) return false;
    }
    return true;
  });
  console.log(`[Recommendations] candidates DB: ${Date.now() - startedAt}ms (${rows.length} rows, ${filtered.length} usable)`);
  return filtered;
}

// ─── 4. Reference Movie Lookup ──────────────────────────────────────

async function findReferenceMovie(title, { signal, timeoutMs } = {}) {
  const { rows } = await db.query(
    `SELECT mm.tmdb_id, mm.media_type, mm.title, mm.data
     FROM media_metadata mm
     WHERE mm.title ILIKE $1
     ORDER BY COALESCE(mm.data->>'popularity', '0')::float DESC
     LIMIT 1`,
    [`%${title}%`]
  );

  if (rows.length > 0) {
    console.log(`[AI Search] Reference in DB: "${rows[0].title}" (${rows[0].tmdb_id})`);
    const r = rows[0];
    return {
      tmdb_id: r.tmdb_id, media_type: r.media_type, title: r.title,
      genres: (r.data?.genres || []).map(g => g.id || g.name),
      keywords: (r.data?.keywords?.keywords || []).map(k => k.name),
    };
  }

  // Search TMDB
  console.log(`[AI Search] Reference not in DB, TMDB: "${title}"`);
  try {
    if (signal?.aborted) throw signal.reason || new RecommendationTimeoutError();
    const requestOptions = { signal, timeoutMs, maxRetries: 0 };
    const searchResult = await tmdbService.search(title, 'multi', 1, requestOptions);
    const tmdbResults = searchResult?.results || [];
    if (tmdbResults.length === 0) return null;

    const ref = tmdbResults.find(r => r.media_type === 'movie') || tmdbResults[0];
    const refType = ref.media_type || 'movie';
    const details = refType === 'movie'
      ? await tmdbService.getMovieDetails(ref.id, requestOptions)
      : await tmdbService.getTvDetails(ref.id, requestOptions);

    if (!details) return null;

    const similarIds = (details.similar?.results || []).map(r => r.id);
    console.log(`[AI Search] Reference from TMDB: "${details.title || details.name}" (${ref.id})`);
    return {
      tmdb_id: ref.id, media_type: refType, title: details.title || details.name,
      genres: (details.genres || []).map(g => g.id),
      keywords: (details.keywords?.keywords || []).map(k => k.name),
      similarIds,
    };
  } catch (e) {
    if (signal?.aborted) throw e;
    console.error('[AI Search] TMDB search failed:', e.message);
    return null;
  }
}

// ─── 5. Scoring Functions ───────────────────────────────────────────

function keywordRelevance(candidateKeywords, queryKeywords, excludedKeywords) {
  if (!queryKeywords || queryKeywords.length === 0) return 0;
  const candidateSet = new Set(candidateKeywords.map(k => k.toLowerCase()));
  const excludedSet = new Set((excludedKeywords || []).map(k => k.toLowerCase()));
  for (const kw of excludedSet) {
    for (const ck of candidateSet) {
      if (ck.includes(kw) || kw.includes(ck)) return -0.3;
    }
  }
  let matches = 0;
  for (const qk of queryKeywords) {
    const qkLower = qk.toLowerCase();
    for (const ck of candidateSet) {
      if (ck.includes(qkLower) || qkLower.includes(ck)) { matches++; break; }
    }
  }
  return matches / queryKeywords.length;
}

/** 0-100: how well the candidate matches the user's query */
function calculate_query_match(candidate, params, refMovie) {
  let score = 0;
  if (params.genres?.length) {
    const cGenres = new Set((candidate.data?.genres || []).map(g => String(g.id)));
    const overlap = params.genres.filter(g => cGenres.has(g)).length;
    score += (overlap / params.genres.length) * 40;
  }
  if (candidate.keywordOverlap) score += candidate.keywordOverlap * 20;
  if (refMovie) {
    const genreOverlap = (candidate.genre_ids || []).filter(g => refMovie.genres.includes(g)).length;
    score += Math.min(genreOverlap * 5, 15);
  }
  if (params.year_from && candidate.release_year && candidate.release_year >= params.year_from) score += 5;
  if (params.year_to && candidate.release_year && candidate.release_year <= params.year_to) score += 5;
  if (candidate._similarBoost) score += 15;
  return Math.min(100, Math.max(0, score));
}

/** 0-100: how well candidate matches user taste profile */
function calculate_personal_match(candidate, profile) {
  if (!profile?.isSufficient) return 0;
  const movie = build_movie_for_scoring(candidate);
  const { components } = calculate_movie_score(movie, profile);
  return Number(components.personal_match) || 0;
}

/** 0-100: similarity to high-rated movies (8-10) */
function calculate_positive_similarity(candidate, profile) {
  if (!profile?.isSufficient) return 0;
  const movie = build_movie_for_scoring(candidate);
  const highRated = profile.ratedMovies.filter(m => config.RATING_WEIGHTS[m.rating] >= 3);
  if (!highRated.length) return 0;
  const { calculate_similarity } = require('./personalRecommendations');
  const avg = highRated.reduce((sum, m) => sum + calculate_similarity(movie, m), 0) / highRated.length;
  return Math.round(Math.min(100, Math.max(0, avg * 200)));
}

/** 0-100: similarity to low-rated movies (1-4) — higher = worse */
function calculate_negative_similarity(candidate, profile) {
  if (!profile?.isSufficient) return 0;
  const movie = build_movie_for_scoring(candidate);
  const lowRated = profile.ratedMovies.filter(m => config.RATING_WEIGHTS[m.rating] < 0);
  if (!lowRated.length) return 0;
  const { calculate_similarity } = require('./personalRecommendations');
  const avg = lowRated.reduce((sum, m) => sum + calculate_similarity(movie, m), 0) / lowRated.length;
  return Math.round(Math.min(100, Math.max(0, avg * 200)));
}

/** 0-100: TMDB quality (rating + vote count) */
function calculate_quality_score(candidate) {
  return calculate_personal_quality_score(candidate);
}

function build_movie_for_scoring(candidate) {
  return {
    tmdb_id: candidate.tmdb_id, media_type: candidate.media_type,
    details: {
      ...candidate.data, genres: (candidate.data?.genres || []),
      title: candidate.title, poster_path: candidate.poster_path, overview: candidate.overview,
      imdb_id: candidate.imdb_id || candidate.data?.imdb_id || null,
      imdb_rating: candidate.imdb_rating ?? candidate.data?.imdb_rating ?? null,
      imdb_votes: candidate.imdb_votes ?? candidate.data?.imdb_votes ?? null,
      release_date: candidate.data?.release_date || candidate.data?.first_air_date || null,
      keywords: { keywords: candidate.data?.keywords?.keywords || candidate.candidateKeywords?.map(k => ({ name: k })) || [] },
    },
  };
}

/** Adaptive personal weight based on how many movies user rated */
function getPersonalWeight(ratedCount) {
  const A = config.AI_SEARCH_ADAPTIVE;
  if (ratedCount >= 30) return A.personal_match_high;
  if (ratedCount >= 10) return A.personal_match_mid;
  if (ratedCount >= 3) return A.personal_match_low;
  return A.personal_match_min;
}

function getRankingWeights(params, userProfile) {
  const source = userProfile.ratedCount < 3 ? config.AI_SEARCH_COLD_START_WEIGHTS : config.AI_SEARCH_WEIGHTS;
  const weights = { ...source };
  if (params.prefer_hidden_gems) {
    weights.mainstream_score *= 0.20;
    weights.vote_confidence *= 0.50;
    weights.imdb_vote_confidence *= 0.10;
    weights.freshness_score *= 0.25;
  }
  if (params.prefer_mainstream && !params.prefer_hidden_gems) {
    weights.mainstream_score += 0.10;
    weights.query_match -= 0.05;
    weights.personal_match -= 0.05;
  }
  if (params.prefer_classics) {
    weights.freshness_score = 0;
    weights.query_match += 0.03;
    weights.personal_match += 0.02;
  }
  if (params.prefer_recent) {
    weights.freshness_score += 0.10;
    weights.mainstream_score -= 0.05;
    weights.personal_match -= 0.05;
  }

  const positiveKeys = [
    'query_match', 'personal_match', 'mainstream_score', 'positive_similarity',
    'vote_confidence', 'quality_score', 'imdb_quality_score',
    'imdb_vote_confidence', 'freshness_score',
  ];
  const total = positiveKeys.reduce((sum, key) => sum + Math.max(0, Number(weights[key]) || 0), 0);
  if (total > 0) positiveKeys.forEach(key => { weights[key] = Math.max(0, Number(weights[key]) || 0) / total; });
  return weights;
}

function rank_candidates(candidates, params, userProfile, refMovie) {
  const profile = userProfile.profile;
  const weights = getRankingWeights(params, userProfile);

  return candidates.map(c => {
    const queryScore = calculate_query_match(c, params, refMovie);
    const personalScore = calculate_personal_match(c, profile);
    const posSim = calculate_positive_similarity(c, profile);
    const negSim = calculate_negative_similarity(c, profile);
    const mainstreamScore = calculate_mainstream_score(c);
    const voteConfidence = calculate_vote_confidence(c);
    const qualScore = calculate_quality_score(c);
    const imdbQualityScore = calculate_imdb_quality_score(c);
    const imdbVoteConfidence = calculate_imdb_vote_confidence(c);
    const freshnessScore = calculate_freshness_score(c, profile, params);

    const feedback = recommendationHistory.adjustmentFor(c, userProfile.feedbackSignals);
    const components = {
      query_match: queryScore,
      personal_match: personalScore,
      mainstream_score: mainstreamScore,
      positive_similarity: posSim,
      vote_confidence: voteConfidence,
      quality_score: qualScore,
      imdb_quality_score: imdbQualityScore,
      imdb_vote_confidence: imdbVoteConfidence,
      freshness_score: freshnessScore,
      negative_similarity: negSim,
      feedback_adjustment: feedback.adjustment,
    };
    const finalScore = Math.max(0, Math.min(100, calculate_weighted_score(components, weights, {
      imdb_quality_score: has_imdb_rating(c),
      imdb_vote_confidence: has_imdb_rating(c),
    }) + feedback.adjustment));
    if (process.env.RECOMMENDATIONS_DEBUG === 'true') {
      console.debug('[AI Search] score:', JSON.stringify({ movie_id: c.tmdb_id, final_score: finalScore, components }));
    }
    return { candidate: c, score: finalScore, components, feedbackSignals: feedback.signals };
  }).sort((a, b) => b.score - a.score);
}

function apply_diversity(scored, limit = 20, context = {}) {
  const selected = [];
  const genreCount = new Map();
  const directors = new Set();
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const mainstreamMode = !context.prefer_hidden_gems;
  const mainstreamTarget = Math.ceil(limit * 0.60);
  const nicheCap = Math.max(1, Math.floor(limit * 0.20));
  let nicheCount = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const item = sorted[index];
    const candidate = item.candidate || item;
    const mainstreamScore = Number(item.components?.mainstream_score ?? calculate_mainstream_score(candidate));
    const hasMainstreamData = Boolean(candidate.data && (candidate.data.vote_count != null || candidate.data.popularity != null || candidate.data.vote_average != null));
    const isNiche = hasMainstreamData && mainstreamScore < config.MAINSTREAM_SCORE_MIN;
    const remainingMainstream = sorted.slice(index).filter(entry => {
      const entryCandidate = entry.candidate || entry;
      const score = Number(entry.components?.mainstream_score ?? calculate_mainstream_score(entryCandidate));
      const hasData = Boolean(entryCandidate.data && (entryCandidate.data.vote_count != null || entryCandidate.data.popularity != null || entryCandidate.data.vote_average != null));
      return !hasData || score >= config.MAINSTREAM_SCORE_MIN;
    }).length;
    if (mainstreamMode && isNiche && nicheCount >= nicheCap) continue;
    if (mainstreamMode && isNiche && selected.length < mainstreamTarget && remainingMainstream >= mainstreamTarget - selected.length) continue;
    const genres = [...(candidate.data?.genres || []).map(g => g.id)];
    const primaryGenre = genres[0];
    const crowded = primaryGenre && (genreCount.get(primaryGenre) || 0) >= config.DIVERSITY.maxPerGenre;
    const director = (candidate.data?.credits?.crew || []).find(c => c.job === 'Director')?.name;
    const dirCrowded = director && directors.has(director);
    if ((crowded || dirCrowded) && selected.length >= Math.ceil(limit / 2)) continue;
    selected.push(item);
    if (isNiche) nicheCount += 1;
    if (primaryGenre) genreCount.set(primaryGenre, (genreCount.get(primaryGenre) || 0) + 1);
    if (director) directors.add(director);
    if (selected.length >= limit) break;
  }
  return selected;
}

// ─── 5b. Progressive Constraint Relaxation ─────────────────────────

async function searchWithRelaxation(userId, params, refMovie) {
  let searchParams = { ...params };
  if (refMovie?.genres.length > 0) searchParams.genres = refMovie.genres.map(String);

  let candidates = await search_candidates(userId, searchParams);

  // TMDB similar IDs
  if (refMovie?.similarIds?.length > 0) {
    const excludeSet = new Set(candidates.map(c => c.tmdb_id));
    const ids = refMovie.similarIds.filter(id => !excludeSet.has(id) && id !== refMovie.tmdb_id);
    if (ids.length > 0) {
      const batch = ids.slice(0, 50);
      const { rows: sim } = await db.query(
        `SELECT mm.tmdb_id, mm.media_type, mm.data, mm.release_year, mm.title, mm.poster_path, mm.overview,
                mm.imdb_id, mm.imdb_rating, mm.imdb_votes,
                array_agg(DISTINCT g.id) FILTER (WHERE g.id IS NOT NULL) as genre_ids
         FROM media_metadata mm LEFT JOIN media_genres mg ON mg.media_metadata_id = mm.id
         LEFT JOIN genres g ON g.id = mg.genre_id WHERE mm.tmdb_id = ANY($1::int[]) GROUP BY mm.id`, [batch]
      );
      const { rows: w } = await db.query('SELECT tmdb_id, media_type, status FROM user_lists WHERE user_id = $1', [userId]);
      const blocked = new Set(w.filter(r => params.library_scope === 'watchlist'
        ? r.status !== 'want_to_watch'
        : params.library_scope === 'exclude_watched'
          ? ['watched', 'not_interested'].includes(r.status)
          : params.library_scope === 'exclude_rejected'
            ? r.status === 'not_interested'
            : true).map(r => `${r.media_type}:${r.tmdb_id}`));
      candidates = [...candidates, ...sim
        .filter(c => !blocked.has(`${c.media_type}:${c.tmdb_id}`) && candidate_has_sufficient_data(c, params))
        .map(c => ({ ...c, _similarBoost: true }))];
    }
  }

  // Keyword filtering
  const kwSource = refMovie?.keywords?.length > 0 ? refMovie.keywords : params.keywords;
  const exKw = params.excluded_keywords || [];
  candidates = candidates.map(c => ({
    ...c,
    keywordOverlap: keywordRelevance(extractKeywordsFromData(c.data), kwSource, exKw),
    candidateKeywords: extractKeywordsFromData(c.data),
  }));
  if (refMovie?.keywords?.length > 0) {
    candidates = candidates.filter(c => c.keywordOverlap >= 0 || (c.genre_ids || []).some(g => refMovie.genres.includes(g)));
  }

  // Progressive relaxation: if <5 results, drop year filter
  if (!params.strict_filters && candidates.length < 5 && (params.year_from || params.year_to)) {
    console.log(`[AI Search] Only ${candidates.length} results, relaxing year range...`);
    const relaxed = { ...searchParams, year_from: null, year_to: null };
    candidates = await search_candidates(userId, relaxed);
    candidates = candidates.map(c => ({
      ...c,
      keywordOverlap: keywordRelevance(extractKeywordsFromData(c.data), kwSource, exKw),
      candidateKeywords: extractKeywordsFromData(c.data),
    }));
  }

  return candidates;
}

// ─── 5c. AI Reranking ──────────────────────────────────────────────

async function llm_rerank(query, userProfile, candidates, refMovie, queryContext = {}) {
  if (!client || candidates.length === 0) return candidates;

  const topN = candidates.slice(0, config.AI_RERANK_TOP_N);
  const movieList = topN.map((item, i) => {
    const c = item.candidate || item;
    const components = item.components || {};
    const year = c.release_year || c.data?.release_date?.slice(0, 4) || c.data?.first_air_date?.slice(0, 4) || '?';
    return `${i + 1}. «${c.title || 'Без названия'}» (${year}) — жанры: ${(c.data?.genres || []).map(g => g.name || g.id).join(', ')}, TMDB: ${c.data?.vote_average || '?'} (${c.data?.vote_count || 0}), IMDb: ${c.imdb_rating ?? c.data?.imdb_rating ?? '?'} (${c.imdb_votes ?? c.data?.imdb_votes ?? 0}), популярность: ${c.data?.popularity || 0}, mainstream: ${components.mainstream_score ?? '?'}`;
  }).join('\n');
  const genreNames = userProfile.profile?.names?.genres;
  const genreList = genreNames instanceof Map
    ? [...genreNames.values()].slice(0, 5).join(', ')
    : 'неизвестны';
  const profileSummary = userProfile.isSufficient
    ? `Любимые жанры: ${genreList}`
    : 'Мало данных о предпочтениях';

  const systemPrompt = `Ты — куратор кино. Выбери ЛУЧШИЕ 10 фильмов из списка кандидатов для пользователя.

ПРАВИЛА:
- Ты МОЖЕШЬ выбирать ТОЛЬКО из переданного списка
- НЕ добавляй фильмы, которых нет в списке
- НЕ придумывай факты о фильмах
- Учитывай запрос пользователя и его вкусы
- По умолчанию не считай редкость или малоизвестность преимуществом
- В стандартном запросе отдавай предпочтение достаточно известным фильмам с надёжным количеством оценок
- Не штрафуй фильм только за возраст: признанная классика с большим числом голосов допустима
- Нишевые, экспериментальные и малоизвестные фильмы выбирай при явном запросе, соответствующем профиле или исключительно сильном совпадении
- Учитывай TMDB/IMDb rating, голоса и mainstream как сигналы надёжности, а не как замену вкусовому совпадению
- Для каждого фильма дай КОРОТКУЮ причину (1-2 предложения) на русском
- Используй реальные факты: жанры, сходство с любимыми фильмами

Верни ТОЛЬКО JSON массив:
[{"index": 1, "reason": "Причина выбора"}]`;

  const userMsg = `Запрос: "${query}"
${refMovie ? `Фильм-оригинал: «${refMovie.title}»` : ''}
Профиль: ${profileSummary}
Контекст запроса: mainstream=${Boolean(queryContext.prefer_mainstream)}, hidden_gems=${Boolean(queryContext.prefer_hidden_gems)}, classics=${Boolean(queryContext.prefer_classics)}, recent=${Boolean(queryContext.prefer_recent)}

Кандидаты:
${movieList}`;

  try {
    const response = await client.chat.completions.create({
      model: MODEL, temperature: 0.3, max_tokens: 600, timeout: LLM_TIMEOUT_MS,
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userMsg }],
    });
    const content = response.choices[0]?.message?.content;
    if (!content) return topN;
    let cleaned = content.trim();
    if (cleaned.startsWith('```')) cleaned = cleaned.replace(/^```json?\n?/, '').replace(/\n?```$/, '');
    const selections = JSON.parse(cleaned);
    if (!Array.isArray(selections)) return topN;
    return selections
      .filter(s => s.index >= 1 && s.index <= topN.length)
      .map(s => {
      const orig = topN[s.index - 1];
      if (!orig || !orig.candidate) return null;
      const c = orig.candidate;
      return {
        tmdb_id: c.tmdb_id, media_type: c.media_type, title: c.title,
        poster_path: c.poster_path, overview: c.overview,
        vote_average: c.data?.vote_average || 0, release_year: c.release_year,
        imdb_id: c.imdb_id || c.data?.imdb_id || null,
        imdb_rating: c.imdb_rating ?? c.data?.imdb_rating ?? null,
        imdb_votes: c.imdb_votes ?? c.data?.imdb_votes ?? null,
        score: orig.score, components: orig.components, llmReason: s.reason || '',
        data: c.data, genre_ids: c.genre_ids,
      };
    }).filter(Boolean);
  } catch (e) {
    console.error('[AI Search] LLM rerank failed:', e.message);
    return topN;
  }
}

function rerankCandidateSummary(item) {
  const genres = (item.genres || []).map((genre) => genre.name || genre.id).filter(Boolean).join(', ');
  const overview = String(item.overview || '').replace(/\s+/g, ' ').trim().slice(0, 420);
  return {
    tmdbId: Number(item.id || item.tmdb_id), mediaType: item.media_type,
    title: item.title || item.name || '', year: dateYear(item, item.media_type) || null, genres, overview,
  };
}

function parseRerankSelections(content) {
  if (!content || typeof content !== 'string') return null;
  const cleaned = content.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned);
  const rows = Array.isArray(parsed) ? parsed : parsed.results;
  return Array.isArray(rows) ? rows : null;
}

/** Experimental semantic reranker for the query-only path. */
async function llm_semantic_rerank(query, params, candidates, options = {}) {
  const aiClient = options.client || client;
  const signal = options.signal;
  const remainingMs = Number(options.remainingMs);
  const maxCandidates = Number(options.maxCandidates) || config.SEMANTIC_RERANK_TOP_N;
  const fallback = candidates.slice(0, maxCandidates);
  if (!aiClient || fallback.length === 0 || signal?.aborted || remainingMs < 350) {
    return { candidates: fallback, used: false, reason: signal?.aborted ? 'aborted' : 'unavailable_or_insufficient_budget' };
  }
  const timeoutMs = Math.min(Math.max(250, Number(options.timeoutMs) || config.SEMANTIC_RERANK_TIMEOUT_MS), Math.max(250, remainingMs - 100));
  const allowed = new Map(fallback.map((item) => [`${item.media_type}:${Number(item.id || item.tmdb_id)}`, item]));
  const payload = fallback.map(rerankCandidateSummary);
  const system = `Ты оцениваешь только тематическую релевантность рекомендаций. Верни только JSON: {"results":[{"tmdbId":123,"mediaType":"movie","score":0,"reason":"краткая подтверждённая причина"}]}.\nИспользуй только переданные tmdbId+mediaType; score — целое 0..100; не добавляй фактов, которых нет в title, genres или overview; не включай тематически неподходящие кандидаты.`;
  const user = JSON.stringify({ query, intent: { contentType: params.content_type, genres: params.genres, mood: params.mood, themes: params.themes, country: params.country, yearFrom: params.year_from, yearTo: params.year_to }, candidates: payload });
  const requestController = new AbortController();
  let timedOut = false;
  const abortRequest = () => requestController.abort(signal?.reason || new RecommendationTimeoutError('Semantic rerank aborted'));
  signal?.addEventListener?.('abort', abortRequest, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    requestController.abort(new RecommendationTimeoutError('Semantic rerank timed out'));
  }, timeoutMs);
  try {
    // Router-compatible clients do not all honour the SDK `timeout` field.
    // Race the request locally as well, while forwarding the same abort signal
    // to providers that support cancellation.
    const request = aiClient.chat.completions.create({ model: MODEL, temperature: 0, max_tokens: 700, timeout: timeoutMs, signal: requestController.signal, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
    const response = await waitFor(request, requestController.signal);
    if (signal?.aborted) return { candidates: fallback, used: false, reason: 'aborted' };
    const selections = parseRerankSelections(response.choices?.[0]?.message?.content);
    if (!selections) return { candidates: fallback, used: false, reason: 'invalid_json' };
    const received = new Map();
    for (const row of selections) {
      const id = Number(row?.tmdbId); const mediaType = row?.mediaType; const key = `${mediaType}:${id}`;
      if (!allowed.has(key) || received.has(key) || !Number.isFinite(id)) continue;
      const score = Number(row.score);
      if (!Number.isFinite(score)) continue;
      received.set(key, { score: Math.max(0, Math.min(100, score)), reason: typeof row.reason === 'string' ? row.reason.slice(0, 240) : '' });
    }
    if (!received.size) return { candidates: fallback, used: false, reason: 'no_valid_ids' };
    const reordered = fallback.map((item, index) => {
      const entry = received.get(`${item.media_type}:${Number(item.id || item.tmdb_id)}`);
      return { ...item, _rerankOrder: index, semanticRerankScore: entry?.score ?? null, semanticRerankReason: entry?.reason || '' };
    }).sort((a, b) => {
      const scoreA = a.semanticRerankScore == null ? -1 : a.semanticRerankScore;
      const scoreB = b.semanticRerankScore == null ? -1 : b.semanticRerankScore;
      return scoreB - scoreA || b.score - a.score || a._rerankOrder - b._rerankOrder;
    });
    return { candidates: reordered, used: true, reason: null };
  } catch (error) {
    if (signal?.aborted) return { candidates: fallback, used: false, reason: 'aborted' };
    if (timedOut || requestController.signal.aborted) return { candidates: fallback, used: false, reason: 'timeout' };
    console.warn('[AI Search] semantic rerank failed, using deterministic order:', error.message);
    return { candidates: fallback, used: false, reason: 'provider_error' };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener?.('abort', abortRequest);
  }
}

// ─── 5d. Generate Explanation ───────────────────────────────────────

function generate_recommendation_reasons(scored, userProfile, refMovie) {
  const { profile } = userProfile;
  return scored.map((item) => {
    const c = item.candidate || item;  // Handle both wrapped and flat shapes
    const { score, components } = item;
    const movieItem = build_movie_for_scoring(c);
    const movie = movie_data(movieItem);
    const grounded = profile.isSufficient
      ? reason_for(movie, profile) : { reason: '', matched_movies: [], structured_reasons: { genres: [], similarTo: [], directors: [], actors: [], tasteSignals: [] } };
    const { reason: baseReason, matched_movies } = grounded;

    const parts = [];
    if (baseReason) parts.push(baseReason);
    if (components) {
      if (components.query_match > 20) parts.push(`соответствует вашему запросу`);
      if (components.positive_similarity > 30) parts.push(`похож на фильмы с высокими оценками`);
    }
    if (refMovie) parts.unshift(`Похоже на «${refMovie.title}»`);
    const reason = parts.filter(Boolean).join('. ') || 'Подобрано по вашим предпочтениям';

    const genres = grounded.structured_reasons.genres || [];
    const directors = grounded.structured_reasons.directors || [];
    const actors = grounded.structured_reasons.actors || [];
    const tasteSignals = [];
    if (components?.query_match > 20) tasteSignals.push('matches_request');
    if (components?.positive_similarity > 30) tasteSignals.push('similar_to_high_rated');
    if (components?.quality_score > 65) tasteSignals.push('reliable_quality');
    if (components?.mainstream_score > config.MAINSTREAM_SCORE_MIN) tasteSignals.push('established_popularity');
    return {
      tmdb_id: c.tmdb_id, media_type: c.media_type, title: c.title,
      poster_path: c.poster_path, overview: c.overview,
      vote_average: c.data?.vote_average || 0, release_year: c.release_year,
      imdb_id: c.imdb_id || c.data?.imdb_id || null,
      imdb_rating: c.imdb_rating ?? c.data?.imdb_rating ?? null,
      imdb_votes: c.imdb_votes ?? c.data?.imdb_votes ?? null,
      score, reason, matched_movies,
      structured_reasons: { genres, similarTo: matched_movies, directors, actors, tasteSignals },
      score_components: components || {},
    };
  });
}

// ─── Query-only TMDB pipeline ───────────────────────────────────────
//
// This path intentionally has no database or user-profile reads.  It is used
// by /ask and /more; personal recommendations still use their own service.
// Keeping the boundary here prevents a watched/rated/favourite item from
// silently changing the result of an identical text query.
const GENRE_LABELS = {
  16: 'Анимация', 35: 'Комедия', 10749: 'Мелодрама', 878: 'Фантастика',
  10765: 'Фантастика и фэнтези', 27: 'Ужасы', 18: 'Драма', 53: 'Триллер',
};

function discoverParams(params, type, people) {
  const genreIds = genresForType(params.genres, type);
  const excluded = genresForType(params.excluded_genres, type);
  const out = { sort_by: params.prefer_recent ? (type === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc') : 'popularity.desc', include_adult: false, page: 1,
    // Свой, более низкий порог голосов: дефолт discoverMovies (100) отсекал классику.
    'vote_count.gte': config.QUERY_RANKING.minVotes };
  if (genreIds.length) out.with_genres = genreIds.join(','); // comma means AND in TMDB Discover
  if (excluded.length) out.without_genres = excluded.join(',');
  // Ток-шоу не ответ на запрос «лёгкая комедия на вечер»: у них жанр «Комедия»,
  // но это формат-программа, а не сериал. Исключаем на уровне Discover.
  if (type === 'tv') out.without_genres = [...new Set([...excluded, ...EXCLUDED_TV_GENRES])].join(',');
  if (people.length) out.with_people = people.map((person) => person.id).join('|');
  if (params.year_from) out[type === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte'] = `${params.year_from}-01-01`;
  if (params.year_to) out[type === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte'] = `${params.year_to}-12-31`;
  if (params.runtime_min) out['with_runtime.gte'] = params.runtime_min;
  if (params.runtime_max) out['with_runtime.lte'] = params.runtime_max;
  if (params.language) out.with_original_language = params.language;
  if (params.country) out.with_origin_country = params.country.toUpperCase() === 'RU' ? 'RU|SU' : params.country;
  return out;
}

function strictlyMatchesQuery(item, type, params, directors, actors) {
  return matchesHardConstraints(item, type, params, directors, actors);
}

function queryScore(item, params, isSimilar) {
  const theme = textMatches(item, [...(params.keywords || []), ...(params.themes || []), ...(params.mood || [])]) ? 1 : 0;
  const popularity = Math.min(1, Math.log1p(Number(item.popularity) || 0) / 6);
  const votes = Math.min(1, Math.log1p(Number(item.vote_count) || 0) / 10);
  const rating = Math.max(0, Math.min(1, Number(item.vote_average) / 10));
  return Math.round((theme * 0.40 + (isSimilar ? 0.25 : 0) + popularity * 0.15 + rating * 0.12 + votes * 0.08) * 100);
}

function cheapCandidateMatches(item, type, params) {
  if (!item || type !== item.media_type) return false;
  const required = genresForType(params.genres || [], type);
  const excluded = genresForType(params.excluded_genres || [], type);
  // Discover normally supplies these fields, but a partial TMDB response must
  // reach hydration rather than be falsely treated as a mismatch. The final
  // hard-constraint check remains fail-closed on the hydrated metadata.
  const hasGenres = Array.isArray(item.genre_ids);
  const genreIds = new Set((item.genre_ids || []).map(String));
  if (hasGenres && (required.some((id) => !genreIds.has(id)) || excluded.some((id) => genreIds.has(id)))) return false;
  if (isExcludedFormat(item, type)) return false;
  const year = Number(String(type === 'movie' ? item.release_date : item.first_air_date || '').slice(0, 4)) || 0;
  if (year && params.year_from && year < params.year_from) return false;
  if (year && params.year_to && year > params.year_to) return false;
  if (params.language && item.original_language && String(item.original_language).toLowerCase() !== params.language.toLowerCase()) return false;
  return true;
}

function themeSearchTerms(params, query = '') {
  // These are retrieval phrases, not additional inferred constraints. They are
  // produced from the already parsed intent and only supplement Discover;
  // strict country/type/year/genre checks remain unchanged after hydration.
  const themes = new Set([...(params.themes || []), ...(params.mood || [])].map((value) => String(value).toLowerCase()));
  const cyrillicQuery = /[а-яё]/i.test(query);
  const alternatives = [];
  const add = (...terms) => {
    const ordered = cyrillicQuery ? terms : [...terms].reverse();
    for (const term of ordered) if (term && !alternatives.includes(term)) alternatives.push(term);
  };
  if (themes.has('romantic_comedy')) add('романтическая комедия', 'romantic comedy');
  if (themes.has('space')) add('научная фантастика космос', 'space science fiction');
  if (themes.has('time_travel')) add('путешествия во времени', 'time travel');
  if (themes.has('intellectual_humor')) add('интеллектуальная комедия', 'intelligent comedy');
  if (themes.has('twist')) add('неожиданная развязка', 'twist ending');
  // Three is a hard upper bound for the complete expansion list, preventing a
  // free-text request from turning into an unbounded Search fan-out.
  return alternatives.slice(0, 3);
}

function boundedQueryCandidates(items, params, hasPeople) {
  if (hasPeople) return items;
  // Срез по числу голосов, а не по порядку Discover: Discover сортирует по
  // популярности, и при низком пороге голосов (minVotes) в лимит пролезают
  // малоизвестные тайтлы, вытесняя классику вроде «Офиса».
  const byQuality = (list) => [...list].sort((a, b) => (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0));
  if (params.content_type !== 'both') return byQuality(items).slice(0, 36);
  // Preserve an independent retrieval budget for each type. A popular movie
  // page must never consume the serial budget for an explicit mixed request.
  const perType = 18;
  return [
    ...byQuality(items.filter((item) => item.media_type === 'movie')).slice(0, perType),
    ...byQuality(items.filter((item) => item.media_type === 'tv')).slice(0, perType),
  ];
}

// ─── Локальный подбор по смыслу (запросы без жанра) ──────────────────
// TMDB Discover умеет только жанры и годы, а его ключевые слова — английские
// id. Поэтому для запроса вида «сериал про врачей» (жанр не назван, но есть
// тема) кандидатов берём из своего каталога: в media_metadata лежит русское
// название и описание, и поиск по ним даёт именно то, что просили, а не
// случайную популярную выдачу.

async function localKeywordCandidates(params, types) {
  const stems = keywordStems(params.keywords);
  // Если жанр назван, отбор идёт через Discover по жанрам — текст не нужен.
  if (!stems.length || (params.genres || []).length) return [];
  const values = [types];
  const conditions = stems.map((stem) => {
    values.push(`%${stem}%`);
    const index = values.length;
    return `(title ILIKE $${index} OR overview ILIKE $${index})`;
  });
  if (params.language) { values.push(params.language); }
  const languageFilter = params.language ? `AND lower(data->>'original_language') = $${values.length}` : '';
  const { rows } = await db.query(`
    SELECT data, media_type, tmdb_id
    FROM media_metadata
    WHERE media_type = ANY($1)
      AND (${conditions.join(' OR ')})
      AND COALESCE((data->>'vote_count')::int, 0) >= 50
      AND COALESCE((data->>'vote_average')::float, 0) >= 6
      ${languageFilter}
    ORDER BY COALESCE((data->>'vote_count')::int, 0) DESC
    LIMIT 40`, values);
  return rows.map((row) => ({
    ...row.data,
    id: row.tmdb_id,
    media_type: row.media_type,
    genre_ids: (row.data.genres || []).map((genre) => genre.id),
    _local: true,
  }));
}

function queryReason(item, params, refTitle, directors, actors) {
  const parts = [];
  if (refTitle) parts.push(`похож на «${refTitle}» по данным TMDB`);
  if (directors.length) parts.push(`режиссёр: ${directors.map((person) => person.name).join(', ')}`);
  if (actors.length) parts.push(`в актёрском составе: ${actors.map((person) => person.name).join(', ')}`);
  const labels = (params.genres || []).map((id) => GENRE_LABELS[id] || `жанр ${id}`);
  if (labels.length) parts.push(labels.join(', '));
  if (params.year_from || params.year_to) parts.push(`год: ${dateYear(item, item.media_type)}`);
  return parts.join(' · ') || 'Соответствует параметрам текстового запроса';
}

async function searchQueryOnly(query, options = {}) {
  const context = options.context || createRecommendationContext({ signal: options.signal, deadlineMs: options.deadlineMs });
  const startedAt = Date.now();
  const telemetry = {
    aiParseMs: 0, tmdbMs: 0, candidates: 0, matched: 0, cancelled: 0, partialReasons: [],
    stages: { discover: 0, thematicSearch: 0, raw: 0, deduplicated: 0, cheapRejected: 0, boundedDropped: 0, hydrated: 0, detailFailed: 0, hardRejected: 0, semanticRejected: 0 },
  };
  try {
  context.throwIfExpired();
  const parseStarted = Date.now();
  // Intent parsing is deduplicated across callers. Do not attach this
  // caller's AbortSignal to the shared LLM request: cancellation only stops
  // its wait, while another caller can still receive/cache the same intent.
  const parsed = await parse_user_request(query, { timeoutMs: context.remainingMs(), signal: undefined });
  telemetry.aiParseMs = Date.now() - parseStarted;
  context.throwIfExpired();
  const filters = options.filters || {};
  // Parsed intents contain both v1 and legacy aliases. Map legacy internal
  // filter overrides onto their v1 counterparts before normalization so they
  // cannot be shadowed by the already-present camelCase field.
  const params = { ...parsed, ...filters };
  const legacyOverrides = {
    genres: 'mustGenres', excluded_genres: 'excludeGenres', content_type: 'contentType', media_type: 'contentType',
    year_from: 'yearFrom', year_to: 'yearTo', runtime_min: 'runtimeMin', runtime_max: 'runtimeMax',
    similar_to: 'referenceTitle', request_type: 'requestType', person_match: 'personMatch',
  };
  for (const [legacy, v1] of Object.entries(legacyOverrides)) {
    if (filters[legacy] === undefined) continue;
    params[v1] = legacy === 'similar_to' ? (Array.isArray(filters[legacy]) ? filters[legacy][0] : filters[legacy]) : filters[legacy];
  }
  if (!validateSearchParams(params)) throw new Error('LLM returned invalid search parameters');
  const types = params.content_type === 'both' ? ['movie', 'tv'] : [params.content_type];
  const hasPeople = Boolean(params.directors?.length || params.actors?.length);
  let directors = [];
  let actors = [];
  let personCandidates = [];
  if (hasPeople) {
    const people = await personCreditCandidates(tmdbService, {
      directors: params.directors,
      actors: params.actors,
      types,
      personMatch: params.personMatch,
      signal: context.signal,
      timeoutMs: context.remainingMs(),
    });
    if (people.failed.length) {
      const ambiguous = people.failed.some((result) => result.status === 'ambiguous');
      const unavailable = people.failed.some((result) => result.status === 'error');
      return {
        query, recommendations: [], filters: activeFilters(params),
        message: unavailable ? 'TMDB временно недоступен для поиска человека' : ambiguous ? 'Уточните имя человека: найдено несколько совпадений в TMDB' : 'Указанный человек не найден в TMDB',
      };
    }
    directors = people.resolutions.slice(0, params.directors.length).map((result) => result.person);
    actors = people.resolutions.slice(params.directors.length).map((result) => result.person);
    personCandidates = people.candidates;
    // Person credits are the authoritative candidate set. In particular, do
    // not silently fall back to generic Discover if a precise filmography is
    // empty or incompatible with the other hard filters.
    if (!personCandidates.length) return { query, recommendations: [], filters: activeFilters(params), message: 'Подтверждённых работ указанного человека в TMDB не найдено' };
  }
  let reference = null;
  let raw = [];
  const localKeys = new Set();
  const retrievalStarted = Date.now();
  if (hasPeople) {
    raw = personCandidates;
  } else if (params.request_type === 'similar' && params.similar_to?.[0]) {
    reference = await findReferenceMovie(params.similar_to[0], { signal: context.signal, timeoutMs: context.remainingMs() });
    if (!reference) return { query, recommendations: [], filters: activeFilters(params), message: 'Исходный фильм не найден в TMDB' };
    const responses = await Promise.allSettled([
      tmdbService.getSimilar(reference.media_type, reference.tmdb_id, 1, { signal: context.signal, timeoutMs: context.remainingMs(), maxRetries: 0 }),
      tmdbService.getRecommendations(reference.media_type, reference.tmdb_id, 1, { signal: context.signal, timeoutMs: context.remainingMs(), maxRetries: 0 }),
    ]);
    for (const response of responses) if (response.status === 'rejected') telemetry.partialReasons.push('similarity_retrieval_failed');
    context.throwIfExpired();
    raw = responses.filter((response) => response.status === 'fulfilled').flatMap((response) => response.value.results || [])
      .map((item) => ({ ...item, media_type: reference.media_type, _similar: true }));
  } else {
    const pages = await Promise.allSettled(types.flatMap((type) => [1, 2].map(async (page) => {
      context.throwIfExpired();
      const fn = type === 'movie' ? tmdbService.discoverMovies : tmdbService.discoverTv;
      const response = await fn({ ...discoverParams(params, type, [...directors, ...actors]), page }, { signal: context.signal, timeoutMs: context.remainingMs(), maxRetries: 0 });
      return (response.results || []).map((item) => ({ ...item, media_type: type }));
    })));
    for (const page of pages) if (page.status === 'rejected') telemetry.partialReasons.push('discover_failed');
    context.throwIfExpired();
    const discoverItems = pages.filter((page) => page.status === 'fulfilled').flatMap((page) => page.value);
    telemetry.stages.discover = discoverItems.length;
    // Запрос без жанра, но с темой («про врачей»): достаём кандидатов из своего
    // каталога по русскому описанию и ставим первыми, чтобы их не срезал лимит.
    let localItems = [];
    try {
      localItems = await localKeywordCandidates(params, types);
    } catch (error) {
      if (context.signal.aborted) throw error;
      telemetry.partialReasons.push('local_keyword_failed');
    }
    telemetry.stages.localKeyword = localItems.length;
    for (const item of localItems) localKeys.add(`${item.media_type}:${item.id}`);
    raw = [...localItems, ...discoverItems];
    const terms = AI_QUERY_EXPANSION_ENABLED ? themeSearchTerms(params, query) : [];
    telemetry.stages.queryExpansionTerms = terms.length;
    if (terms.length) {
      const searchJobs = types.flatMap((type) => terms.map((term) => ({ type, term })));
      // At most six search calls for a mixed query (3 terms × 2 types), with
      // a bounded worker pool rather than an uncontrolled Promise.all.
      const thematic = await mapWithConcurrency(searchJobs, 3, async ({ type, term }) => {
        try {
          context.throwIfExpired();
          const response = await tmdbService.search(term, type, 1, { signal: context.signal, timeoutMs: context.remainingMs(), maxRetries: 0 });
          return { ok: true, items: (response.results || []).map((item) => ({ ...item, media_type: type, _thematic: true, _retrievalTerm: term })) };
        } catch (error) {
          if (context.signal.aborted) throw error;
          telemetry.partialReasons.push('thematic_search_failed');
          return { ok: false, items: [] };
        }
      }, { signal: context.signal });
      const thematicItems = thematic.flatMap((response) => response.items);
      telemetry.stages.thematicSearch = thematicItems.length;
      raw.push(...thematicItems);
    }
    // A country + genre + period is intentionally never relaxed. If the
    // first two popularity pages are empty, inspect two additional pages with
    // the exact same Discover filters before declaring that TMDB has no
    // verified result. This preserves hard constraints while avoiding a
    // popularity-only blind spot for regional TV catalogues.
    if (!raw.length && params.country && params.genres?.length) {
      const expansion = await Promise.allSettled([3, 4].map(async (page) => {
        context.throwIfExpired();
        const response = await tmdbService.discoverTv({ ...discoverParams(params, 'tv', []), page }, { signal: context.signal, timeoutMs: context.remainingMs(), maxRetries: 0 });
        return (response.results || []).map((item) => ({ ...item, media_type: 'tv' }));
      }));
      for (const page of expansion) if (page.status === 'rejected') telemetry.partialReasons.push('discover_expansion_failed');
      raw = expansion.filter((page) => page.status === 'fulfilled').flatMap((page) => page.value);
    }
  }
  telemetry.tmdbMs = Date.now() - retrievalStarted;
  telemetry.stages.raw = raw.length;
  const unique = [...new Map(raw.map((item) => [`${item.media_type}:${item.id}`, item])).values()];
  telemetry.stages.deduplicated = unique.length;
  // Discover has a known bounded four-page input. Person filmographies are
  // deliberately not truncated before hard-constraint verification.
  // Discover already supplies type, genre IDs, date and language. Apply those
  // cheap, reliable constraints before detail hydration; DB-backed details are
  // reserved for the bounded remainder where country, credits and semantic
  // evidence can be verified. This is the main cold-path cost control.
  const cheapVerified = hasPeople ? unique : unique.filter((item) => cheapCandidateMatches(item, item.media_type, params));
  telemetry.stages.cheapRejected = unique.length - cheapVerified.length;
  const candidates = boundedQueryCandidates(cheapVerified, params, hasPeople);
  telemetry.stages.boundedDropped = cheapVerified.length - candidates.length;
  telemetry.candidates = candidates.length;
  // Details are required for fail-closed hard constraints. Keep the bounded
  // worker pool so a large person filmography cannot fan out unlimited TMDB
  // requests; a future request-wide AbortSignal can be passed at this seam.
  const detailed = await mapWithConcurrency(candidates, 4, async (item) => {
    context.throwIfExpired();
    // Локальные кандидаты уже несут полные данные TMDB из media_metadata.
    if (item._local) return item;
    try {
      const requestOptions = { signal: context.signal, timeoutMs: context.remainingMs(), maxRetries: 0 };
      const details = item.media_type === 'movie' ? await tmdbService.getMovieDetails(item.id, requestOptions) : await tmdbService.getTvDetails(item.id, requestOptions);
      return { ...details, media_type: item.media_type, _similar: item._similar };
    } catch (error) {
      if (context.signal.aborted) throw error;
      telemetry.partialReasons.push('detail_failed');
      telemetry.stages.detailFailed += 1;
      return null;
    }
  }, { signal: context.signal });
  const excluded = options.exclude || new Set();
  telemetry.stages.hydrated = detailed.filter(Boolean).length;
  const available = detailed.filter((item) => item && !excluded.has(`${item.media_type}:${item.id}`));
  const hardVerified = available.filter((item) => !isExcludedFormat(item, item.media_type) && strictlyMatchesQuery(item, item.media_type, params, directors, actors));
  telemetry.stages.hardRejected = available.length - hardVerified.length;
  let verified = hardVerified.filter((item) => isSemanticallyRelevant(item, params, reference));
  telemetry.stages.semanticRejected = hardVerified.length - verified.length;
  // Запрос без жанра, но с темой: если по описанию каталога нашлось достаточно
  // совпадений, показываем только их — иначе в выдачу добивается случайная
  // популярная классика (WWE RAW в ответ на «сериал про врачей»).
  if (localKeys.size >= 3) {
    const localVerified = verified.filter((item) => localKeys.has(`${item.media_type}:${item.id}`));
    if (localVerified.length >= 3) verified = localVerified;
  }
  telemetry.matched = verified.length;
  const ranked = verified.map((item) => {
    const rankedItem = scoreQueryCandidate(item, params, item._similar, reference);
    return {
      ...item, tmdb_id: item.id, score: rankedItem.score,
      reason: explainQueryCandidate(item, params, rankedItem.components, reference?.title, directors, actors),
      structured_reasons: { queryOnly: true, filters: activeFilters(params), score: rankedItem.components },
    };
  });
  let rankingForOutput = ranked;
  if (AI_SEMANTIC_RERANK_ENABLED && !hasPeople) {
    const rerankStarted = Date.now();
    const shortlist = diversifyAndBalance(ranked, params, Math.min(config.SEMANTIC_RERANK_TOP_N, ranked.length));
    const reranked = await llm_semantic_rerank(query, params, shortlist, { signal: context.signal, remainingMs: context.remainingMs() });
    telemetry.semanticRerankMs = Date.now() - rerankStarted;
    telemetry.semanticRerank = reranked.used ? 'used' : `fallback:${reranked.reason}`;
    const rerankedKeys = new Set(reranked.candidates.map((item) => `${item.media_type}:${item.id}`));
    // A post-check keeps LLM output from ever bypassing deterministic rules.
    rankingForOutput = [
      ...reranked.candidates.filter((item) => matchesHardConstraints(item, item.media_type, params)
        && strictlyMatchesQuery(item, item.media_type, params, directors, actors)
        && isSemanticallyRelevant(item, params, reference)),
      ...ranked.filter((item) => !rerankedKeys.has(`${item.media_type}:${item.id}`)),
    ];
  }
  const results = diversifyAndBalance(rankingForOutput, params, options.limit || 10);
  const partial = telemetry.partialReasons.length > 0;
  const result = {
    query, recommendations: results, refMovie: reference?.title || null, filters: activeFilters(params), mode: 'query',
    ...(results.length ? {} : { message: params.country && params.genres?.length
      ? 'В TMDB не найдено произведений, одновременно удовлетворяющих указанным стране, жанру и периоду.'
      : 'Не найдено достаточно подтверждённых результатов для указанного запроса.' }),
  };
  if (partial) { result.partial = true; result.warning = 'Часть источников TMDB временно недоступна; показаны только проверенные результаты.'; }
  // Test-only hook: no route supplies it, and it never alters public output.
  options.onTelemetry?.(JSON.parse(JSON.stringify(telemetry)));
  console.info('[AI Search telemetry]', JSON.stringify({ totalMs: Date.now() - startedAt, ...telemetry, partial }));
  return result;
  } catch (error) {
    if (context.signal.aborted) telemetry.cancelled += 1;
    console.info('[AI Search telemetry]', JSON.stringify({ totalMs: Date.now() - startedAt, ...telemetry, aborted: context.signal.aborted, error: error.name }));
    throw error;
  } finally { if (!options.context) context.close(); }
}

function activeFilters(params) {
  return [
    ...(params.genres || []).map((id) => GENRE_LABELS[id] || `жанр ${id}`),
    ...(params.excluded_genres || []).map((id) => `Без ${GENRE_LABELS[id] || `жанра ${id}`}`),
    ...(params.directors || []), ...(params.actors || []),
    ...(params.year_from || params.year_to ? [`${params.year_from || '…'}–${params.year_to || '…'}`] : []),
  ];
}

// ─── Main Pipeline ──────────────────────────────────────────────────

async function searchWithAI(userId, query, options = {}) {
  // userId is intentionally ignored: AI подборка is determined only by its
  // text query and current TMDB data.  Keep the signature for route parity.
  return searchQueryOnly(query, options);
}

// Kept temporarily for compatibility with internal experiments.  It is not
// called by any text-query route because it mixes user preferences by design.
async function legacyPersonalizedSearchWithAI(userId, query, options = {}) {
  const t0 = Date.now();
  const elapsed = () => Date.now() - t0;
  console.log(`[AI Search] Query: "${query}"`);

  console.log('[Recommendations] LLM parse start');
  const parsedParams = await parse_user_request(query);
  console.log(`[Recommendations] LLM parse end: ${elapsed()}ms`);
  const explicitFilters = Object.fromEntries(Object.entries(options.filters || {}).filter(([, value]) => (
    value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0)
  )));
  const params = { ...parsedParams, ...explicitFilters };
  validateSearchParams(params);
  console.log(`[AI Search] Params:`, JSON.stringify(params));

  let refMovie = null;
  if (params.similar_to?.length > 0) {
    refMovie = await findReferenceMovie(params.similar_to[0]);
    if (refMovie) console.log(`[AI Search] Reference: "${refMovie.title}"`);
  }
  console.log(`[Recommendations] reference: ${elapsed()}ms`);

  // These database reads are independent once the optional reference lookup
  // has completed, so do not serialize them on the request critical path.
  const candidatesPromise = searchWithRelaxation(userId, params, refMovie);
  const profilePromise = build_user_profile_data(userId);
  let candidates = await candidatesPromise;
  console.log(`[Recommendations] candidates: ${elapsed()}ms (${candidates.length})`);
  if (candidates.length === 0) {
    console.log(`[Recommendations] total: ${elapsed()}ms (no candidates)`);
    return { query, recommendations: [], refMovie: refMovie?.title || null };
  }

  const userProfile = await profilePromise;
  console.log(`[Recommendations] profile: ${elapsed()}ms (${userProfile.ratedCount} rated)`);
  const prefs = userProfile.preferences || {};
  const manualGenres = prefs.genre_preferences || {};
  candidates = candidates.filter(candidate => {
    const data = candidate.data || {};
    const year = Number(candidate.release_year) || Number(String(data.release_date || data.first_air_date || '').slice(0, 4));
    const runtime = Number(data.runtime) || 0;
    const genres = (data.genres || []).map(g => String(g.id));
    if (options.exclude?.has(`${candidate.media_type}:${candidate.tmdb_id}`)) return false;
    if (genres.some(id => manualGenres[id] === 'dislike')) return false;
    if (prefs.min_year && year && year < prefs.min_year) return false;
    if (prefs.max_year && year && year > prefs.max_year) return false;
    if (prefs.min_rating && Number(data.vote_average || 0) < prefs.min_rating) return false;
    if (prefs.min_vote_count && Number(data.vote_count || 0) < prefs.min_vote_count) return false;
    if (prefs.runtime_min && runtime && runtime < prefs.runtime_min) return false;
    if (prefs.runtime_max && runtime && runtime > prefs.runtime_max) return false;
    if (prefs.include_unknown === false && Number(data.vote_count || 0) < config.MIN_VOTE_COUNT) return false;
    if (prefs.include_classics === false && year && year < 2000) return false;
    return true;
  });
  const ranked = rank_candidates(candidates, params, userProfile, refMovie);
  const diverse = apply_diversity(ranked, config.AI_RERANK_TOP_N, params);
  // Rerank used to be a second sequential LLM request (20 candidates,
  // max_tokens=2000). Its generated explanation was not returned to clients,
  // only the order was used. Keep it available for explicit experiments, but
  // use the deterministic ranking in the latency-sensitive API by default.
  let reranked = diverse;
  if (AI_RERANK_ENABLED) {
    console.log('[Recommendations] LLM rerank start');
    reranked = await llm_rerank(query, userProfile, diverse, refMovie, params);
    console.log(`[Recommendations] LLM rerank end: ${elapsed()}ms`);
  } else {
    console.log('[Recommendations] LLM rerank skipped (AI_RERANK_ENABLED is not true)');
  }
  const llmItems = reranked.map(item => item.candidate ? item : {
    candidate: item,
    score: item.score,
    components: item.components,
    llmReason: item.llmReason,
  });
  const selectedIds = new Set(llmItems.map(item => `${item.candidate.tmdb_id}:${item.candidate.media_type}`));
  const fallbackItems = ranked
    .filter(item => !selectedIds.has(`${item.candidate.tmdb_id}:${item.candidate.media_type}`))
    .slice(0, config.AI_RERANK_TOP_N);
  const finalPool = apply_diversity([...llmItems, ...fallbackItems], config.AI_RERANK_FINAL_N, params);
  const results = generate_recommendation_reasons(finalPool, userProfile, refMovie).slice(0, options.limit || config.AI_RERANK_FINAL_N);

  console.log(`[Recommendations] total: ${elapsed()}ms (${results.length} results)`);
  return { query, recommendations: results, refMovie: refMovie?.title || null,
    profileInfo: { ratedCount: userProfile.ratedCount, isSufficient: userProfile.isSufficient } };
}

module.exports = {
  searchWithAI, parse_user_request, validateSearchParams,
  keywordStems,
  fallback_parse, applyExplicitQueryConstraints, keywordRelevance,
  build_user_profile_data, search_candidates, findReferenceMovie,
  calculate_query_match, calculate_personal_match, calculate_positive_similarity,
  calculate_negative_similarity, calculate_quality_score, calculate_mainstream_score,
  calculate_vote_confidence, calculate_imdb_vote_confidence, calculate_imdb_quality_score,
  calculate_freshness_score,
  rank_candidates, apply_diversity, generate_recommendation_reasons,
  getPersonalWeight, getRankingWeights, llm_rerank, llm_semantic_rerank, parseRerankSelections,
  searchQueryOnly, strictlyMatchesQuery, activeFilters, genresForType,
  boundedQueryCandidates, themeSearchTerms,
};
