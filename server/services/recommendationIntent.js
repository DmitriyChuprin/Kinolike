const { z } = require('zod');

// This is an internal, versioned contract between the parser and retrieval.
// `toLegacySearchParams` deliberately keeps the established route/service
// contract intact while callers migrate to the explicit fields below.
const CONTENT_TYPES = ['movie', 'tv', 'both'];
const SORTS = ['personal_match', 'popularity', 'rating', 'release_date'];
const STRICTNESS = ['strict', 'balanced'];
const PERSONALIZATION = ['none', 'low', 'balanced'];
const PERSON_MATCH = ['all', 'any'];

const stringList = z.array(z.string().trim().min(1)).default([]);
const nullableYear = z.preprocess((value) => {
  if (value === '' || value == null) return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) ? numeric : value;
}, z.number().int().min(1888).max(2100).nullable()).default(null);
const nullableMinutes = z.preprocess((value) => {
  if (value === '' || value == null) return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) ? numeric : value;
}, z.number().int().positive().nullable()).default(null);

const RecommendationIntentSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  contentType: z.enum(CONTENT_TYPES).default('both'),
  mustGenres: stringList,
  excludeGenres: stringList,
  mood: stringList,
  themes: stringList,
  directors: stringList,
  actors: stringList,
  country: z.string().regex(/^[A-Za-z]{2}$/).transform((value) => value.toUpperCase()).nullable().default(null),
  language: z.string().regex(/^[A-Za-z]{2}$/).transform((value) => value.toLowerCase()).nullable().default(null),
  yearFrom: nullableYear,
  yearTo: nullableYear,
  referenceTitle: z.string().trim().min(1).nullable().default(null),
  referenceType: z.enum(CONTENT_TYPES).nullable().default(null),
  sort: z.enum(SORTS).default('personal_match'),
  strictness: z.enum(STRICTNESS).default('strict'),
  excludeAnimation: z.boolean().default(false),
  excludeHorror: z.boolean().default(false),
  // There is no trustworthy, universal TMDB field for violence. Keep the
  // user's request, but never advertise it as a hard-verified guarantee.
  excludeViolence: z.boolean().default(false),
  personalization: z.enum(PERSONALIZATION).default('none'),
  personMatch: z.enum(PERSON_MATCH).default('all'),
  keywords: stringList,
  excludeKeywords: stringList,
  constraints: stringList,
  runtimeMin: nullableMinutes,
  runtimeMax: nullableMinutes,
  requestType: z.enum(['recommendation', 'similar']).default('recommendation'),
  preferMainstream: z.boolean().default(true),
  preferHiddenGems: z.boolean().default(false),
  preferClassics: z.boolean().default(false),
  preferRecent: z.boolean().default(false),
}).superRefine((value, ctx) => {
  if (value.yearFrom && value.yearTo && value.yearFrom > value.yearTo) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'yearFrom must not exceed yearTo', path: ['yearFrom'] });
  }
  if (value.runtimeMin && value.runtimeMax && value.runtimeMin > value.runtimeMax) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'runtimeMin must not exceed runtimeMax', path: ['runtimeMin'] });
  }
});

function arrays(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function boolean(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

function sourceToIntent(source = {}) {
  const contentType = source.contentType || source.content_type || source.media_type || 'both';
  const referenceTitle = source.referenceTitle || arrays(source.similar_to)[0] || null;
  const requestType = source.requestType || source.request_type || (referenceTitle ? 'similar' : 'recommendation');
  return {
    schemaVersion: source.schemaVersion || 1,
    contentType,
    mustGenres: arrays(source.mustGenres ?? source.genres).map(String),
    excludeGenres: arrays(source.excludeGenres ?? source.excluded_genres).map(String),
    mood: arrays(source.mood), themes: arrays(source.themes),
    directors: arrays(source.directors), actors: arrays(source.actors),
    country: source.country || null, language: source.language || null,
    yearFrom: source.yearFrom ?? source.year_from ?? null,
    yearTo: source.yearTo ?? source.year_to ?? null,
    referenceTitle,
    referenceType: source.referenceType || null,
    sort: source.sort || source.sort_preference || 'personal_match',
    strictness: source.strictness || 'strict',
    excludeAnimation: boolean(source.excludeAnimation, arrays(source.excluded_genres).map(String).includes('16')),
    excludeHorror: boolean(source.excludeHorror, arrays(source.excluded_genres).map(String).includes('27')),
    excludeViolence: boolean(source.excludeViolence),
    personalization: source.personalization || 'none',
    personMatch: source.personMatch || source.person_match || 'all',
    keywords: arrays(source.keywords), excludeKeywords: arrays(source.excludeKeywords ?? source.excluded_keywords),
    constraints: arrays(source.constraints),
    runtimeMin: source.runtimeMin ?? source.runtime_min ?? null,
    runtimeMax: source.runtimeMax ?? source.runtime_max ?? null,
    requestType,
    preferMainstream: boolean(source.preferMainstream ?? source.prefer_mainstream, true),
    preferHiddenGems: boolean(source.preferHiddenGems ?? source.prefer_hidden_gems),
    preferClassics: boolean(source.preferClassics ?? source.prefer_classics),
    preferRecent: boolean(source.preferRecent ?? source.prefer_recent),
  };
}

function toLegacySearchParams(intent) {
  const normalized = { ...intent };
  const excluded = [...new Set(normalized.excludeGenres)];
  if (normalized.excludeAnimation && !excluded.includes('16')) excluded.push('16');
  if (normalized.excludeHorror && !excluded.includes('27')) excluded.push('27');
  return {
    ...normalized,
    genres: normalized.mustGenres,
    excluded_genres: excluded,
    excluded_keywords: normalized.excludeKeywords,
    content_type: normalized.contentType,
    media_type: normalized.contentType === 'both' ? null : normalized.contentType,
    year_from: normalized.yearFrom,
    year_to: normalized.yearTo,
    runtime_min: normalized.runtimeMin,
    runtime_max: normalized.runtimeMax,
    similar_to: normalized.referenceTitle ? [normalized.referenceTitle] : [],
    request_type: normalized.requestType,
    sort_preference: normalized.sort,
    prefer_mainstream: normalized.preferMainstream,
    prefer_hidden_gems: normalized.preferHiddenGems,
    prefer_classics: normalized.preferClassics,
    prefer_recent: normalized.preferRecent,
    person_match: normalized.personMatch,
  };
}

function normalizeRecommendationIntent(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const parsed = RecommendationIntentSchema.safeParse(sourceToIntent(source));
  if (!parsed.success) return null;
  return toLegacySearchParams(parsed.data);
}

module.exports = { RecommendationIntentSchema, normalizeRecommendationIntent, toLegacySearchParams };
