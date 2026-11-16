# AI recommendations: final live quality evaluation

Date: 2026-11-14. The evaluation used RouterAI, real TMDB and an empty,
isolated PostgreSQL 16 database (`kinolike-ai-live`). It did not use production
PostgreSQL, playback services, Lampac or Jellyfin. The runner exited with code
`0`; no credential is stored in this report.

## Evaluation protocol

The rubric was defined before scoring the resulting titles. It does not use an
LLM or the recommendation model to assign a score.

| Score | Rule |
|---:|---|
| 2 | All explicit hard constraints plus the central semantic intent are supported by known TMDB metadata and established work identity. |
| 1 | Hard constraints hold, but the central tone/theme or a vague recency request is only partially supported. |
| 0 | A known conflicting intent is present (for example family animation for a light adult romcom, superhero material for an explicit scientific-SF ask, or an anthology/short instead of a feature recommendation). |

`relevance = score-2 results / all returned results`. Empty responses are not
removed from the denominator; they are reported as coverage failures. Hard
constraints were evaluated independently through `matchesHardConstraints` on
the hydrated TMDB record.

## Aggregate result

| Metric | Result |
|---|---:|
| Returned results | 51 |
| Score 2 | 31 |
| Score 1 | 8 |
| Score 0 | 12 |
| Semantic relevance | **60.8%** (31 / 51) |
| Hard-constraint violations | 0 |
| Coverage failures | 2 empty queries; 2 mixed queries without the full 50/50 target |
| Movie / TV output | 46 / 5 |
| Cold p50 / p95 | 5,531 / 7,219 ms |
| Warm p50 / p95 | 105 / 262 ms |
| TMDB calls, cold + warm | 594 |

The 80% quality criterion is **not met**. This is an evidence-based BLOCKED
result, not a transport failure: all ten requests returned valid JSON with real
TMDB IDs and no unhandled timeout, 429, 5xx, JSON parse or PostgreSQL error.

## Per-query scorecards

### 1. Лёгкие романтические комедии

Coverage: 8 / 10; movie / TV: 8 / 0; hard violations: 0.

| TMDB ID | Title | Score | Reason |
|---:|---|---:|---|
| 194 | Amélie | 2 | Adult romantic comedy with light tone. |
| 1302904 | Practical Magic 2 | 2 | Adult romance/comedy; fantasy does not replace the romantic-comedy core. |
| 1032863 | The Love Hypothesis | 2 | Direct adult romantic-comedy match. |
| 792307 | Poor Things | 0 | Dark/surreal drama is not a light romcom. |
| 1325734 | Вот это драма! | 1 | Comedy/romance evidence, but light tone is not established. |
| 2105 | American Pie | 1 | Comedy and romance, but juvenile tone only partially matches the request. |
| 9582 | Bachelor Party | 0 | Comedy without the requested romantic core. |
| 11141 | Laws of Attraction | 2 | Adult romantic comedy. |

### 2. Научная фантастика о космосе

Coverage: 6 / 10; movie / TV: 5 / 1; hard violations: 0.

| TMDB ID | Title | Score | Reason |
|---:|---|---:|---|
| 687163 | Project Hail Mary | 2 | Scientific space exploration. |
| 157336 | Interstellar | 2 | Scientific space exploration and cosmology. |
| 693134 | Dune: Part Two | 2 | Space science-fiction setting. |
| 57243 | Doctor Who | 2 | Science-fiction series with space/time exploration. |
| 1083381 | Закулисье реальности | 0 | Insufficient established evidence for a space-SF match. |
| 1275779 | День разоблачения | 1 | Science-fiction evidence, but space theme is weak. |

### 3. Детективные сериалы с неожиданной развязкой

Coverage: **0 / 10 — failure**; movie / TV: 0 / 0; hard violations: 0.

No candidate had independently confirmed twist evidence. Returning an empty
list is safer than replacing this request with generic detective series.

### 4. Российские комедийные сериалы последних лет

Coverage: 3 / 10; movie / TV: 0 / 3; hard violations: 0.

| TMDB ID | Title | Score | Reason |
|---:|---|---:|---|
| 32651 | Interny | 1 | Russian comedy series, but not recent. |
| 46080 | Masha and the Bear | 0 | Children’s animation is not an appropriate default adult comedy-series answer. |
| 45994 | Kitchen | 1 | Russian comedy series, but not recent. |

### 5. Фильмы Гая Ричи

Coverage: 10 / 10; movie / TV: 10 / 0; hard violations: 0.

All ten results — Snatch (107), Lock, Stock and Two Smoking Barrels (100),
The Covenant (882569), Dirty Money (1122573), Sherlock Holmes: A Game of
Shadows (58574), Aladdin (420817), Wife and Dog (1290000), Swept Away (12779),
The Gentlemen (522627), and Wrath of Man (637649) — score **2**: each has a
confirmed TMDB `Director` credit for Guy Ritchie.

### 6. Фильмы Кристофера Нолана

Coverage: 10 / 10; movie / TV: 10 / 0; hard violations: 0.

| TMDB IDs | Score | Reason |
|---|---:|---|
| 155, 157336, 27205, 1368337, 872585, 77, 1124 | 2 each | Feature works with confirmed Christopher Nolan director credit. |
| 804706, 126444, 352114 | 0 each | Short/anthology works are weak feature-film recommendations despite correct credits. |

### 7. Атмосферные фильмы о путешествиях во времени

Coverage: 2 / 10; movie / TV: 2 / 0; hard violations: 0.

| TMDB ID | Title | Score | Reason |
|---:|---|---:|---|
| 157336 | Interstellar | 2 | Time dilation, space atmosphere and scientific theme are established. |
| 1101383 | Edge of Oak Street | 2 | Hydrated metadata contains the requested time-travel evidence. |

### 8. Фильмы с интеллектуальным юмором

Coverage: **0 / 10 — failure**; movie / TV: 0 / 0; hard violations: 0.

No candidate simultaneously had verified comedy and intellectual-theme evidence.
The system did not fill the list with unrelated dramas or action titles.

### 9. Лучшие фантастические фильмы и сериалы последних пяти лет

Coverage: 10 / 10; movie / TV: 9 / 1; hard violations: 0.

| TMDB ID | Title | Score | Reason |
|---:|---|---:|---|
| 1400940 | Clayface | 0 | Superhero material is not a reliable scientific-SF match. |
| 1058424 | Hope | 1 | SF evidence exists; quality/theme evidence is limited. |
| 1275779 | День разоблачения | 1 | SF evidence exists; thematic fit is partial. |
| 289219 | Star Wars: Maul — Shadow Lord | 1 | Sci-fi TV is present, but it is franchise/action-led rather than the strongest broad SF recommendation. |
| 1375646 | Colony | 2 | Established science-fiction series. |
| 1101383 | Edge of Oak Street | 2 | Verified science-fiction/time theme. |
| 1083381 | Закулисье реальности | 1 | Partial metadata evidence only. |
| 1228710 | The Mandalorian & Grogu | 1 | Space-SF setting, but franchise/action emphasis weakens broad fit. |
| 1081003 | Supergirl | 0 | Superhero title. |
| 454639 | Masters of the Universe | 0 | Fantasy/superhero-adjacent material, not reliable scientific SF. |

### 10. Российские фильмы и сериалы 2024–2026 годов

Coverage: 2 / 10; movie / TV: 2 / 0; hard violations: 0.

| TMDB ID | Title | Score | Reason |
|---:|---|---:|---|
| 586353 | Master and Margarita | 2 | Russian movie in the exact requested period. |
| 1267217 | Why You? | 2 | Russian movie in the exact requested period. |

The request explicitly asks for both types; no verified TV candidate was
available in the bounded TMDB retrieval, so this remains a coverage failure.

## Confirmed fixes in this run

- The targeted `romantic_comedy` semantic marker rejects family/animation
  candidates only for this intent; it does not globally ban animation.
- Mixed requests now receive separate 18-item movie and TV hydration budgets.
  The previous movie-first truncation was confirmed and removed. Query 9 now
  returns a TV title.
- Explicit thematic searches add one bounded TMDB source for time travel,
  intellectual humour and twist requests; final semantic validation remains
  strict.

## Decision

**BLOCKED.** Cold performance and hard-constraint integrity meet the targets,
but semantic relevance is 60.8%, not 80%, and coverage is inadequate for four
control queries. Remaining blockers are:

1. A reliable non-LLM source or classification for tone, twist and intellectual
   humour is needed; TMDB overview/keyword data is too sparse.
2. Candidate retrieval needs quality-aware feature-work filtering for person
   filmographies.
3. Mixed-country queries need a bounded, verified TV retrieval strategy beyond
   the current popular Discover pages, without weakening country/year/type.
4. The generic science-fiction query needs a stronger science-fantasy versus
   superhero classifier before it can be considered high quality.

Do not release this recommendation change as READY until a new frozen-fixture
evaluation reaches at least 80% score-2 relevance and eliminates the coverage
failures above.
