// Вес слоя графа репутаций. Подобран парным замером на 6 шумовых пулах × 2
// holdout: recall@20 10.33 (v1) → 13.50 (entity 0.45) → 12.58 (entity 1.0).
const ENTITY_WEIGHT = Number(process.env.ENTITY_WEIGHT) || 0.45;
// «Острова вкуса» на текущих данных не дают прироста recall@20 (см.
// docs/recs-eval-baseline.md), поэтому по умолчанию выключены.
const ISLAND_WEIGHT = process.env.ISLAND_WEIGHT === undefined ? 0 : Number(process.env.ISLAND_WEIGHT);
// Мягкий вес соответствия длительности фильма вкусу пользователя (только v2).
// Ноль в env должен выключать компонент, поэтому не через ||.
// Замер recall@20 (docs/recs-eval-baseline.md): 0 → 10.25, 0.03 → 10.25 (медианная
// позиция хуже: 139 против 128), 0.05 → 9.75, 0.08 → 8.00. По умолчанию выключен.
const RUNTIME_WEIGHT = process.env.RUNTIME_WEIGHT === undefined ? 0 : Number(process.env.RUNTIME_WEIGHT);

module.exports = {
  RATING_WEIGHTS: { 10: 5, 9: 4, 8: 3, 7: 2, 6: 1, 5: 0, 4: -1, 3: -2, 2: -3, 1: -4 },
  FEATURE_WEIGHTS: { genres: 0.25, keywords: 0.25, directors: 0.15, overview: 0.15, actors: 0.10, countries: 0.025, languages: 0.015, eras: 0.01, quality: 0.05 },
  SIMILARITY_WEIGHTS: { genres: 0.30, directors: 0.15, actors: 0.10, overview: 0.15, keywords: 0.10, countries: 0.05, languages: 0.05, eras: 0.10 },
  KEYWORD_SIMILARITY_WEIGHT: 0.10,
  // Откуда берутся кандидаты: 'head' — верх пула по IMDb (200 тайтлов),
  // 'full' — весь пул quality gate (~2.5k). См. docs/recs-eval-baseline.md.
  CANDIDATE_MODE: process.env.CANDIDATE_MODE === 'full' ? 'full' : 'head',
  // Усталость от повторов: тайтл, который уже висел в ленте и не был открыт,
  // опускается ниже свежих кандидатов. Открытый тайтл штрафа не получает.
  // RECENT_PENALTY=-2 подобран замером (server/cli/eval-exposure.js): при -2 из
  // 20 позиций сохраняется 6 (45 уникальных тайтлов за 3 генерации против 20
  // без слоя), при -3 — 2, при -4 и ниже выдача меняется целиком (0 общих).
  EXPOSURE: {
    RECENT_DAYS: Number(process.env.EXPOSURE_RECENT_DAYS) || 7,
    RECENT_PENALTY: Number(process.env.EXPOSURE_RECENT_PENALTY) || -2,
    SHOW_THRESHOLD: Number(process.env.EXPOSURE_SHOW_THRESHOLD) || 3,
    REPEAT_PENALTY: Number(process.env.EXPOSURE_REPEAT_PENALTY) || -12,
    PENALTY_CAP: Number(process.env.EXPOSURE_PENALTY_CAP) || -18,
  },
  // Слоты исследования: часть выдачи отдаётся тайтлам из хвоста ранжирования.
  EXPLORATION: {
    SLOTS: process.env.EXPLORATION_SLOTS === undefined ? 2 : Number(process.env.EXPLORATION_SLOTS),
    MIN_RANK: 21,
    MAX_RANK: 80,
    SEED_BUCKET_HOURS: 6,
  },
  CANDIDATE_LIMIT: 60,
  RESULT_LIMIT: 20,
  MIN_RATED_MOVIES: 2,
  // Default quality floor. Query-specific requests may relax these values.
  MIN_VOTE_COUNT: 300,
  MIN_TMDB_RATING: 6.0,
  MIN_POPULARITY: 5,
  VOTE_CONFIDENCE_REFERENCE: 20000,
  POPULARITY_REFERENCE: 100,
  MAINSTREAM_SCORE_MIN: 60,
  REASON_EVIDENCE_VERSION: 2,
  MIN_REASON_TMDB_RATING: 7.5,
  MIN_REASON_TMDB_VOTES: 300,
  MIN_REASON_POPULARITY: 100,
  MIN_REASON_SIMILARITY: 0.15,
  MIN_REASON_GENRE_PREFERENCE: 0.05,
  HIDDEN_GEM_SCORE_MAX: 42,
  QUALITY_GATE: {
    recentYears: 3,
    recentMinPopularity: 12,
    classicBeforeYear: 2000,
    classicMinImdbVotes: 10000,
    classicMinImdbRating: 7,
    standardMinTmdbVotes: 300,
  },
  DIVERSITY: { maxPerGenre: 3, maxPerDirector: 1, maxPerCollection: 2, penalty: 12 },

  // Scoring weights for the background/personal recommendation engine.
  PERSONAL_RECOMMENDATION_WEIGHTS: {
    personal_match: 0.45,
    mainstream_score: 0.10,
    positive_similarity: 0.10,
    vote_confidence: 0.05,
    quality_score: 0.05,
    imdb_quality_score: 0.15,
    imdb_vote_confidence: 0.10,
    freshness_score: 0.00,
    negative_similarity: -0.08,
  },
  // v2: добавляется слой графа репутаций сущностей.
  PERSONAL_RECOMMENDATION_V2_WEIGHTS: {
    personal_match: 0.45,
    entity_affinity: ENTITY_WEIGHT,
    taste_island: ISLAND_WEIGHT,
    runtime_fit: RUNTIME_WEIGHT,
    mainstream_score: 0.10,
    positive_similarity: 0.10,
    vote_confidence: 0.05,
    quality_score: 0.05,
    imdb_quality_score: 0.15,
    imdb_vote_confidence: 0.10,
    freshness_score: 0.00,
    negative_similarity: -0.08,
  },
  PERSONAL_COLD_START_WEIGHTS: {
    mainstream_score: 0.25,
    vote_confidence: 0.15,
    quality_score: 0.25,
    imdb_quality_score: 0.25,
    imdb_vote_confidence: 0.10,
  },

  // AI Search scoring weights (must sum to ~1.0)
  AI_SEARCH_WEIGHTS: {
    query_match: 0.30,
    personal_match: 0.30,
    mainstream_score: 0.08,
    positive_similarity: 0.07,
    vote_confidence: 0.04,
    quality_score: 0.06,
    imdb_quality_score: 0.10,
    imdb_vote_confidence: 0.05,
    freshness_score: 0.00,
    negative_similarity: -0.10,
  },
  // Cold start: keep recommendations practical until the user has enough history.
  AI_SEARCH_COLD_START_WEIGHTS: {
    query_match: 0.40,
    personal_match: 0.10,
    mainstream_score: 0.10,
    vote_confidence: 0.05,
    quality_score: 0.10,
    imdb_quality_score: 0.20,
    imdb_vote_confidence: 0.05,
    freshness_score: 0.00,
    positive_similarity: 0.00,
    negative_similarity: -0.05,
  },
  // Adaptive: reduce personal_match when user has few ratings
  AI_SEARCH_ADAPTIVE: {
    personal_match_high: 0.35,   // ≥30 rated
    personal_match_mid: 0.25,    // 10-29 rated
    personal_match_low: 0.10,    // 3-9 rated
    personal_match_min: 0.02,    // <3 rated
  },
  // Progressive constraint relaxation
  AI_RELAX_STEPS: [
    { relax: 'year_range', by: 3 },       // extend year range ±3
    { relax: 'vote_count', halve: true },  // lower popularity threshold
    { relax: 'genre_match', to: 1 },       // require only 1 genre match instead of all
  ],
  AI_RERANK_TOP_N: 8,    // bounded candidate list if optional LLM rerank is enabled
  AI_RERANK_FINAL_N: 10, // final results after LLM rerank
  // Query-only semantic reranking is an opt-in experiment. Its input is a
  // small, already hard-constraint-verified set of TMDB candidates.
  SEMANTIC_RERANK_TOP_N: 12,
  SEMANTIC_RERANK_TIMEOUT_MS: 1800,
  QUERY_RANKING: { intent: 0.60, quality: 0.25, popularity: 0.10, diversity: 0.05, bayesianPrior: 6.5, bayesianVotes: 2000, typeQuota: 0.5,
    // Порог числа голосов для текстового поиска: 100 отсекал классику (у «Место
    // встречи изменить нельзя» 90 голосов в TMDB). Слабые тайтлы добивает
    // байесовская оценка качества, поэтому порог можно держать низким.
    minVotes: Number(process.env.QUERY_MIN_VOTES) || 30 },

  // Engine switch: 'v1' — текущий скоринг, 'v2' — со слоями из kinopok.
  ENGINE: process.env.RECOMMENDATION_ENGINE || 'v1',
  // Период полураспада веса оценки в днях: 0 — временной распад выключен.
  TASTE_DECAY_HALF_LIFE_DAYS: Number(process.env.TASTE_DECAY_HALF_LIFE_DAYS) || 0,
  RUNTIME_WEIGHT,
  ENTITY_INERTIA_C: Number(process.env.ENTITY_INERTIA_C) || 3,
  ENTITY_WEIGHT: Number(process.env.ENTITY_WEIGHT) || 0.14,
  ISLAND_WEIGHT: Number(process.env.ISLAND_WEIGHT) || 0.12,
  ISLAND_MAX_CLUSTERS: 6,
  SNOOZE_DAYS: 14,
};
