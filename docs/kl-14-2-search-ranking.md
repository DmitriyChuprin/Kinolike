# KL-14.2 — Search Ranking Hotfix

Branch: `kl-14-search-ranking`, based on `e76e2a460d907c2ba5e4e97bc418159b178faf37`. No merge, push, deployment, or production database change was made.

## Cause and fix

The previous JavaScript normalizer retained only Latin and Cyrillic letters. The original Telugu title `బెదురులంక 2012` therefore became `2012`, received the same exact-match score as the movie titled `2012`, and won because its local candidate came first. This was reproduced with the restored production catalog (269,001 metadata rows) plus a fixed TMDB result for movie ID 14161. The old first result was `Bedurulanka 2012` (ID 1055200); the candidate now puts `2012` (ID 14161) first.

Normalization now retains Unicode letters, numbers, and meaningful combining marks in every script. Latin and Cyrillic accents are folded as before. Ranking separately scores a literal Unicode title match above a match produced by accent or punctuation folding, and gives query transliterations a lower priority than a direct query match. Exact original titles remain valid. The title/year detection in both search paths recognizes the new exact score. SQL candidate retrieval is unchanged, so the existing trigram and two-character prefix indexes remain available. PostgreSQL `lower()` was checked on Telugu and CJK text: both scripts remain intact before JavaScript ranking. Accent folding is intentionally a ranking step after SQL candidate retrieval; accent-only fuzzy matches still depend on the existing trigram candidate threshold and 30-row limit.

Schema 037 is compatible; no migration was added or changed.

## Ranking comparison

The fixed [117-query corpus](../server/tests/fixtures/searchRankingQueries.json) covers exact and numeric titles, title/year, Latin, Cyrillic, East Asian, Arabic, Thai and other scripts, mixed scripts, diacritics, typos, transliteration, actors, directors, homonyms, short prefixes, and absent results. [Full before/after top-five data](kl-14-2-ranking-comparison.json) uses the previous production ranker from `eea2516af803bb1cdb4bdb317f4dd560d4d79f9d` and the candidate ranker on the **same SQL candidate sets from schema 037**. It is a controlled ranking comparison, not a replay of 117 live TMDB HTTP calls. The `2012` fixture includes the known TMDB exact result absent from the local cache.

| Result | Count |
| --- | ---: |
| Control queries | 117 |
| Exact-title controls | 87 |
| Changed top five | 19 |
| Exact-title priority failures | 0 |
| Duplicates within top five | 0 |

Substantial changes: `2012` and `Action` now put literal titles above punctuation/script-folded alternatives; nine East Asian and six other-script queries now retain their matching local results instead of being erased by normalization. `Кино東京` no longer returns unrelated Cyrillic-only matches. `1984` still returns four literal `1984` titles first, while an unrelated script-stripped result leaves the top five. Six expected IDs were not first because another item has the same literal or original title; all six remained in the top five. The other 98 top-five lists were unchanged.

## Performance on the restored production catalog

PostgreSQL 16 was restored from the fresh KL-14 dump into a separate container on `127.0.0.1:55434`; migration 037 was applied there. The existing read-only production-catalog test confirmed trigram and prefix index plans and no full metadata-table scan for its representative queries. Times below measure the **local lookup** separately from external TMDB. The first-pass column is the first query after restarting only the isolated PostgreSQL container; OS file cache may still be warm. Warm p95 is from repeated requests.

| Query class | First pass example | Warm p50 | Warm p95 | Target |
| --- | ---: | ---: | ---: | ---: |
| Ordinary (`Interstellar`, `Матрица`, `1917`) | `Interstellar` 594 ms | 54 ms | 297 ms | ≤500 ms |
| Typo and transliteration | `Интерстелар` 43 ms | 29 ms | 121 ms | ≤1000 ms |
| Numeric and year | `2012` 927 ms | 39 ms | 541 ms | ≤2000 ms complex query |
| Two-character prefix | `Ин` 57 ms | 70 ms | 166 ms | ≤2000 ms complex query |
| No local result | 30 ms first pass | — | — | ≤2000 ms |

Eight concurrent `Interstellar` local queries completed in 1308 ms. A simulated 1500 ms TMDB failure returned the local `Interstellar` result in 681 ms. External API latency was excluded from local p95. An absent local query took 42 ms in the repeated performance test. This preserves the KL-14.1 local-search targets; the single 594 ms first-pass `Interstellar` result exceeds the 500 ms warm p95 target and is reported separately.

Additional read-only `EXPLAIN (ANALYZE, BUFFERS)` checks on the restored catalog used the existing title and original-title trigram indexes with no full `media_metadata` scan: `2012` 642 ms, `1917` 161 ms, and Telugu title `బెదురులంక 2012` 6 ms. These are SQL execution times, not complete HTTP response times.

## Verification

- Backend suite: PASS.
- Isolated PostgreSQL integration suite: 10/10 PASS; Unicode search integration rerun PASS. Tests cover numeric-title ordering, CJK retrieval, Telugu retention, and SQL/JS normalization agreement.
- TypeScript, ESLint, frontend tests: PASS (39 frontend tests).
- Production Vite build: PASS.
- Full Playwright: PASS (111 tests).
- Restored-catalog performance and 117-query quality tests: PASS.

## Remaining limitations

- The comparison holds SQL candidates constant. It does not compare the previous production image's full HTTP responses for all 117 queries; doing so would involve live TMDB state and the previous image's slow SQL path.
- The local cache does not contain every TMDB item, including exact movie `2012`; the quality test injects that confirmed TMDB result. Live TMDB availability and ordering can change independently.
- Accent-insensitive matches may be absent from the 30 SQL candidates on very common queries. This is unchanged from KL-14.1 and is separate from the false-exact defect.
