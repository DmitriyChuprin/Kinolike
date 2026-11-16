# AI recommendations: release gate

## Stable path eligible for a normal release

- Versioned intent parsing with deterministic fallback and post-validation.
- Hard constraints for explicit content type, year, country, genre, people and
  exclusions. Candidates without the metadata needed to prove a constraint are
  excluded.
- Bounded 9-second recommendation context, request cancellation, bounded TMDB
  concurrency, intent cache and metadata hydration single-flight.
- Deterministic ranking and the existing frontend/API response shape.
- Empty strict results are returned as an empty list rather than populated with
  weak matches. The interface tells the viewer to refine genre, year, country
  or content type.
- `relevant` and `irrelevant` feedback is stored in `recommendation_feedback`.
  It is explicitly excluded from taste-profile and ranking signals.

## Experimental path — disabled by default

| Mechanism | Switch | Default | Release policy |
| --- | --- | --- | --- |
| Semantic LLM reranking | `AI_SEMANTIC_RERANK_ENABLED` | `false` | Do not enable without a separate quality and latency evaluation. |
| Thematic query expansion | `AI_QUERY_EXPANSION_ENABLED` | `false` | Do not enable without a separate retrieval-quality evaluation. |
| Legacy personalised LLM reranking | `AI_RERANK_ENABLED` | `false` | Unchanged, opt-in only. |
| Local semantic-retrieval prototype | no runtime switch | not deployed | Research artefact only; it has no production call path. |

## Database change

`034_recommendation_quality_feedback.sql` expands the existing
`recommendation_feedback.action` check constraint with `relevant` and
`irrelevant`, and adds a partial read index. It neither changes movie ratings
nor rewrites existing feedback. It must be verified and applied using the
normal migration runner in a staging database before any release that includes
the UI labels.

## Independent release gate

| Area | Gate | Status for this change |
| --- | --- | --- |
| Type safety | `npm run typecheck` | Required |
| Static analysis | `npm run lint` | Required |
| Backend regressions | `npm test` | Required |
| Frontend regressions | `npm run test:frontend` | Required |
| Build | `npm run build` | Required |
| Diff hygiene | `git diff --check` | Required |
| Playback / Phantom / Jellyfin | No code-path changes in this task | Not revalidated by AI changes |
| Production migration | Explicit operator approval and a fresh backup | Not performed here |

The AI quality experiment is not a release requirement for unrelated KinoLike
features while the two experimental switches remain disabled. It remains a
separate product-quality gate; do not represent it as production-validated.
