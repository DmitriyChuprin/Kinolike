# Experimental AI semantic reranking

Date: 2026-11-14. This is an isolated experiment only. It used RouterAI, real
TMDB and the disposable `kinolike-ai-live` PostgreSQL 16 Compose project. It
did not access production PostgreSQL, playback services, Lampac or Jellyfin.
`AI_SEMANTIC_RERANK_ENABLED` remains **false** by default.

## Design and safeguards

The query-only pipeline first resolves intent, retrieves TMDB candidates and
applies deterministic hard constraints. The experiment then sends at most 12
already verified candidates to RouterAI, containing only TMDB ID, media type,
title, year, genres and a 420-character overview. RouterAI must return JSON
with the supplied `tmdbId`, `mediaType`, a `0..100` semantic score and a short
grounded reason.

The response is accepted only when its `(mediaType, tmdbId)` is in that
shortlist. It cannot introduce a work, bypass post-rerank hard checks, or add
an extra request for exact director filmographies. Invalid JSON, a provider
error, a global cancellation, or the local rerank deadline retain the
deterministic order.

The per-rerank cap is 1,800 ms and it is additionally bounded by the common
request deadline. A controlled test proved that a provider which ignores its
abort signal now returns the deterministic fallback rather than keeping the
request open.

## A/B protocol

Both variants used the same ten control queries and the same implementation of
intent parsing, TMDB retrieval, hard constraints and deterministic candidate
shortlist. A was run with the flag disabled. B was run sequentially with the
flag enabled on a fresh test volume. Assessment uses the pre-defined, manual
independent rubric in `ai-recommendations-live-evaluation.md`; RouterAI is not
the judge.

| Variant | Cold p50 / p95 | Warm p50 / p95 | TMDB calls | Hard violations | Coverage |
|---|---:|---:|---:|---:|---|
| A — deterministic | 4,986 / 10,143 ms | 88 / 139 ms | 594 | 0 | 51 results; 2 empty queries |
| B — initial rerank implementation | 5,664 / 13,781 ms | 1,486 / 4,878 ms | 594 | 0 | Same 51 results; same 2 empty queries |

The initial B output contained the same candidate membership as A. It only
changed the order in four non-director lists (for example, `Interstellar`
preceded `Project Hail Mary` for the space-SF query). Therefore its independent
score distribution is unchanged: **31 fully relevant of 51 returned = 60.8%**.
It did not reach the required 80% and it did not improve coverage.

## Confirmed timeout defect and correction

The first B run showed that the RouterAI SDK's `timeout` option alone was not
enough: individual rerank spans were 4.8 seconds and total cold p95 rose to
13.781 seconds. The experimental module now owns an internal
`AbortController`, races the request against its local limit, and propagates
the common request abort. A unit test uses a transport which deliberately
ignores abort and confirms that no request waits indefinitely.

After this correction, a fresh B execution encountered a separate TMDB
transport failure: every Discover request was rejected and every result set was
empty (`discover_failed`, with selected thematic/expansion failures). This is
not usable evidence for reranking quality or latency; it is recorded as a
coverage failure rather than treated as a pass. No retry loop or timeout was
increased to mask it.

## Per-query comparison from the valid initial A/B run

| Query | A count | B count | Observed change | Decision |
|---|---:|---:|---|---|
| Лёгкие романтические комедии | 8 | 8 | Same titles; weak items remain | No improvement |
| Научная фантастика о космосе | 6 | 6 | `Interstellar` moved to first; weak tail remains | Partial ordering only |
| Детективные сериалы с неожиданной развязкой | 0 | 0 | No verified twist evidence | Coverage unchanged |
| Российские комедийные сериалы последних лет | 3 | 3 | Same outdated/children's candidates | No improvement |
| Фильмы Гая Ричи | 10 | 10 | Rerank intentionally skipped exact director search | Correctly unchanged |
| Фильмы Кристофера Нолана | 10 | 10 | Rerank intentionally skipped exact director search | Correctly unchanged |
| Атмосферные фильмы о путешествиях во времени | 2 | 2 | Same titles | No improvement |
| Фильмы с интеллектуальным юмором | 0 | 0 | No verified candidates | Coverage unchanged |
| Лучшие фантастические фильмы и сериалы последних пяти лет | 10 | 10 | Same titles; order changed only | No improvement |
| Российские фильмы и сериалы 2024–2026 годов | 2 | 2 | Same titles | No improvement |

## API cost and fallback behaviour

The valid B run made one additional RouterAI request for each non-empty,
non-director shortlist: eight rerank calls per cold or warm ten-query pass,
with `max_tokens: 700`, zero temperature and at most 12 candidates. Exact
director queries make no extra call. The RouterAI request contains no user
profile or credentials. TMDB call count is unchanged (594), because reranking
happens after hydration.

Fallback is deterministic on unavailable client, insufficient time budget,
invalid JSON, invalid IDs, provider error and cancellation. Unit coverage
checks invalid JSON, provider error, unknown TMDB IDs, insufficient budget and
a provider that ignores cancellation.

## Recommendation

**Do not enable the feature flag.** The adoption criteria are not met:

- semantic relevance remains 60.8%, below 80%;
- coverage is not better than baseline;
- the initial live B p95 exceeded 9 seconds;
- the post-fix live B run was invalidated by real TMDB Discover failures.

The experiment is safe to retain behind its disabled flag. Before another
trial, improve candidate retrieval/metadata evidence for tone, twist and
intellectual-humour queries, and obtain a stable TMDB transport window for a
fresh reproducible A/B measurement.
