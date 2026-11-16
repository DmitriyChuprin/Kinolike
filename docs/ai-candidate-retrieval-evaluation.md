# Candidate Retrieval evaluation

Date: 2026-11-14. Both runs used real RouterAI parsing, real TMDB and a fresh,
isolated `kinolike-ai-live` PostgreSQL 16 volume. No production database,
playback service, Lampac or Jellyfin was used. Semantic reranking was disabled
in both variants.

## Protocol

The baseline disables experimental query expansion. The candidate-retrieval
variant enables it, using the same ten queries, deadline (9 seconds), TMDB
client, hydration limit (36 candidates; 18 per type for mixed queries), hard
constraints and deterministic ranking. The variant derives no new intent: it
uses the existing parsed `themes` and emits at most three Russian/English
thematic phrases. It has a maximum of six additional TMDB Search calls for a
mixed request, at concurrency three.

The telemetry below is test-only. It reports counts at Discover, thematic
Search, de-duplication, cheap pre-filter, bounded hydration, hard constraints
and semantic filtering. It is supplied through an internal callback and is not
returned by public endpoints.

## Results

| Metric | Baseline | Expansion enabled |
|---|---:|---:|
| Technical completion | 10/10 | 10/10 |
| Hard-constraint violations | 0 | 0 |
| Returned recommendations | 51 | 51 |
| Empty-result coverage failures | 2 | 2 |
| Movie / TV output | 46 / 5 | 46 / 5 |
| Independent semantic relevance | 60.8% | 60.8% |
| Cold p50 / p95 | 5,051 / 6,395 ms | 4,979 / 6,532 ms |
| Warm p50 / p95 | 114 / 213 ms | 89 / 136 ms |
| TMDB calls, cold + warm | 588 | 616 |
| TMDB critical errors | 0 | 0 |

The result membership and order were unchanged for all ten final lists. The
extra 28 TMDB calls did not improve semantic relevance or coverage.

## Pipeline loss analysis

| Query | Baseline raw → bounded → semantic matches | Expansion raw → bounded → semantic matches | Finding |
|---|---:|---:|---|
| Лёгкие романтические комедии | 80 → 36 → 8 | 100 → 36 → 8 | 26 Search rows became 20 new IDs; five failed cheap filters and the bounded pool still produced the same eight. |
| Научная фантастика о космосе | 80 → 36 → 6 | 80 → 36 → 6 | Two expansion terms returned no TMDB Search rows. |
| Детективные сериалы с неожиданной развязкой | 40 → 36 → 0 | 40 → 36 → 0 | Search produced no rows; all hydrated Discover candidates lacked trustworthy twist evidence. |
| Российские комедийные сериалы последних лет | 3 → 3 → 3 | 3 → 3 → 3 | Strict country/genre Discover was the limiting source, not filtering. |
| Фильмы Гая Ричи | 22 → 22 → 22 | 22 → 22 → 22 | Exact person credits are authoritative; expansion intentionally does not run. |
| Фильмы Кристофера Нолана | 19 → 19 → 19 | 19 → 19 → 19 | Exact person credits are authoritative; expansion intentionally does not run. |
| Атмосферные фильмы о путешествиях во времени | 40 → 36 → 2 | 61 → 36 → 2 | 21 Search rows did not add a final semantically verified match. |
| Фильмы с интеллектуальным юмором | 40 → 36 → 0 | 41 → 36 → 0 | One Search row; all hydrated candidates lack both verified humour and intellectual evidence. |
| Лучшие фантастические фильмы и сериалы последних пяти лет | 80 → 36 → 12 | 80 → 36 → 12 | No parsed thematic expansion; mixed type imbalance remains upstream. |
| Российские фильмы и сериалы 2024–2026 годов | 2 → 2 → 2 | 2 → 2 → 2 | Strict country/year Discover is the limiting source. |

`semantic matches` is the verified pre-diversity count; final lists may be
shorter because of the requested limit and diversity/type balance.

## Confirmed constraint

TMDB `/search/movie` and `/search/tv` are title-oriented. They do not provide
reliable recall for abstract themes such as *space science fiction*, *twist
ending* or *intelligent comedy*, which mostly occur in overview/keywords rather
than titles. Therefore query expansion cannot recover the missing candidates
without a keyword-capable source or a maintained local keyword index. Expanding
further would raise calls while weakening neither hard constraints nor this
recall limitation.

Discover's first two popularity pages are also the principal upstream limit for
mixed and regional requests. The bounded hydration stage is deliberately
responsible for 44 of 80 popular mixed candidates being skipped; increasing it
without a better pre-rank would increase cold latency rather than establish
semantic relevance.

## Decision

**BLOCKED.** The release criteria are not satisfied: relevance is below 80%,
coverage is unchanged, and expansion adds calls without benefit. Query
expansion remains available only with `AI_QUERY_EXPANSION_ENABLED=true`; it is
off by default. No public API, database schema, production PostgreSQL, or
playback integration was changed.

The next justified step is not another synonym heuristic. It requires a
bounded candidate source capable of searching TMDB keywords/metadata (or a
local, synchronized keyword index) plus an offline labelled evaluation proving
that it raises recall before hydration.
