# Release Candidate review

Date: 2026-11-14 (UTC)  
Scope: working tree at review time; no production service, database, image, or
Git index was changed.

## Verification result

| Check | Result |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm test` | PASS |
| `npm run test:frontend` | PASS — 8 files, 30 tests |
| `npm run build` | PASS — only the existing Vite >500 kB chunk warning |
| `git diff --check` | PASS |
| `npm run test:postgres:migration-034` | PASS on isolated PostgreSQL 16 |
| `npm run test:postgres:tmdb-hydration` | PASS on isolated PostgreSQL 16 |
| Isolated custom-format backup / `pg_restore --list` / restore | PASS |

The restore validation compared the source and restored test databases:

| Entity | Source | Restored |
| --- | ---: | ---: |
| `users` | 1 | 1 |
| `phantom_watch_positions` | 0 | 0 |
| `jellyfin_watch_positions` | 0 | 0 |
| `recommendation_feedback` | 7 | 7 |
| `schema_migrations` | 33 | 33 |

The temporary test archive was 111,229 bytes, had a verified SHA-256, and was
restored with `pg_restore --exit-on-error` into a separate PostgreSQL 16
container. It was not a production backup and is not an RC artefact.

## Worktree inventory

### PostgreSQL hydration and migrations 033–034

- `server/db/migrations/033_genres_identity_and_hydration.sql`
- `server/db/migrations/034_recommendation_quality_feedback.sql`
- `server/services/tmdb.js`
- `server/tests/integration/tmdbHydration.test.js`
- `server/tests/integration/migration034.test.js`

033 removes the legacy uniqueness constraint on `genres.name`; the application
uses the TMDB genre ID and `ON CONFLICT (id)` for writes. 034 broadens the
existing feedback action check with `relevant` and `irrelevant`, then adds a
partial index for those labels. The migration test seeds every legacy action,
confirms rows remain byte-for-byte equivalent at the selected-column level,
then verifies the new labels and migration journal idempotency.

### Single-flight cancellation

- `server/services/tmdb.js`
- `server/tests/integration/tmdbHydration.test.js`
- `package.json` (`test:postgres:tmdb-hydration`)

This group depends on migration 033 because hydration writes `genres` and
`media_genres`. The integration test covers shared hydration, cancellation,
late results, rollback and connection release using PostgreSQL 16.

### AI recommendations and feedback

- `server/services/aiSearch.js`
- `server/services/recommendationConfig.js`
- `server/services/recommendationHistory.js`
- `server/services/personSearch.js`
- `server/services/queryRanking.js`
- `server/services/recommendationConstraints.js`
- `server/services/recommendationIntent.js`
- `server/services/recommendationIntentCache.js`
- `server/services/recommendationRuntime.js`
- `server/services/semanticRelevance.js`
- `server/routes/recommendations.js`
- `server/tests/aiSearch.test.js`
- `server/tests/personSearch.test.js`
- `server/tests/queryRanking.test.js`
- `server/tests/recommendationRuntime.test.js`
- `server/tests/semanticReranker.test.js`
- `server/tests/tmdbRetries.test.js`
- `server/tests/recommendationFeedback.test.js`
- `src/pages/RecommendationsPage.tsx`

Runtime dependencies are strict: `aiSearch.js` imports every listed AI service,
and feedback requires both migration 034 and `recommendationHistory.js`.
`relevant` / `irrelevant` remain evaluation labels: they do not modify ratings,
list status, cached recommendations, or taste-profile inputs.

### Frontend and API boundary

- `src/services/api.ts`
- `src/services/api.test.ts`
- `src/styles.css`
- `src/services/segmentSkip.ts`
- `src/services/segmentSkip.test.ts`
- `.env.example`

The environment example explicitly keeps the following experiments disabled:

```dotenv
AI_SEMANTIC_RERANK_ENABLED=false
AI_QUERY_EXPANSION_ENABLED=false
```

### Playback / Phantom / Jellyfin

- `src/components/PhantomPlayer.tsx`
- `src/pages/DetailPage.tsx`

These are pre-existing dirty changes from the playback workstream. They are not
required by migrations 033–034 or the AI feedback feature, and were not edited
or revalidated by this RC review. Do not silently include them in an AI-only
release without their own approved playback gate.

### Other functional changes

- `server/routes/streaming.js`
- `server/services/segments.js`
- `server/services/segmentCachePolicy.js`
- `server/tests/segments.test.js`
- `server/routes/tmdb.js`
- `server/services/kinoapi.js`
- `server/services/kinoapiEnrichment.js`
- `server/services/kinoapiRateLimit.js`
- `server/services/kinoapiBackfill.js`
- `server/tests/kinoapi.test.js`
- `server/tests/kinoapiEnrichment.test.js`
- `server/tests/kinoapiBackfill.test.js`
- `server/tests/integration/kinoapiEnrichmentPostgres.test.js`
- `server/tests/tmdbAdminRoutes.test.js`

`streaming.js` requires `segmentCachePolicy.js`; `routes/tmdb.js` requires
`kinoapiEnrichment.js`; and `kinoapi.js` requires `kinoapiRateLimit.js`.
These changes are independently covered by the unit suite, but are outside the
AI-only feature scope.

### Documentation and explicitly excluded experimental/temporary material

Keep as release documentation only if desired:

- `docs/release-gate-ai-stabilization.md`
- `docs/release-candidate-review.md`

Exclude from a release commit and production image context:

- `AUDIT_REPORT.md`, `plan.md`, `kinoapidocs.md`
- `docs/ai-candidate-retrieval-evaluation.md`
- `docs/ai-recommendations-live-evaluation.md`
- `docs/ai-reranking-experiment.md`
- `docs/kinoapi-audit.md`, `docs/kinoapi-enrichment.md`
- `docs/semantic-retrieval-feasibility.md`
- `docker-compose.ai-live.yml`, `docker-compose.semantic-prototype.yml`
- `server/cli/__pycache__/`
- `server/cli/kinoapi-contract-probe.js`
- `server/cli/kinoapi-enrich.js`
- `server/cli/run-ai-live-tmdb.sh`
- `server/cli/semantic-embedding-worker.py`
- `server/cli/semantic-retrieval-prototype.js`
- `server/tests/fixtures/kinoapi-live/`
- `server/tests/integration/liveLlmIntentComparison.js`
- `server/tests/integration/liveTmdbRecommendations.js`

No credential, backup, checksum, or generated build artefact is present in the
Git inventory. The repository ignores backup and temporary artefact patterns;
the Docker build configuration also excludes `.env`, backups, tests and the
known browser/integration runners.

## Proposed release-commit allowlist

Do **not** stage this automatically. The following is the full functional RC
allowlist if the owner approves a combined release:

```text
.env.example
.gitignore
package.json
server/db/migrations/033_genres_identity_and_hydration.sql
server/db/migrations/034_recommendation_quality_feedback.sql
server/routes/recommendations.js
server/routes/streaming.js
server/routes/tmdb.js
server/services/aiSearch.js
server/services/kinoapi.js
server/services/kinoapiBackfill.js
server/services/kinoapiEnrichment.js
server/services/kinoapiRateLimit.js
server/services/personSearch.js
server/services/queryRanking.js
server/services/recommendationConfig.js
server/services/recommendationConstraints.js
server/services/recommendationHistory.js
server/services/recommendationIntent.js
server/services/recommendationIntentCache.js
server/services/recommendationRuntime.js
server/services/segmentCachePolicy.js
server/services/segments.js
server/services/semanticRelevance.js
server/services/tmdb.js
server/tests/aiSearch.test.js
server/tests/integration/kinoapiEnrichmentPostgres.test.js
server/tests/integration/migration034.test.js
server/tests/integration/tmdbHydration.test.js
server/tests/kinoapi.test.js
server/tests/kinoapiBackfill.test.js
server/tests/kinoapiEnrichment.test.js
server/tests/personSearch.test.js
server/tests/queryRanking.test.js
server/tests/recommendationFeedback.test.js
server/tests/recommendationRuntime.test.js
server/tests/segments.test.js
server/tests/semanticReranker.test.js
server/tests/tmdbAdminRoutes.test.js
server/tests/tmdbRetries.test.js
src/pages/RecommendationsPage.tsx
src/services/api.test.ts
src/services/api.ts
src/services/segmentSkip.test.ts
src/services/segmentSkip.ts
src/styles.css
docs/release-gate-ai-stabilization.md
docs/release-candidate-review.md
```

The two playback files are deliberately absent from this list. A combined RC
must either add them after their independent approval or retain them unstaged.
If an AI-only RC is desired, split the shared modified files (`package.json`,
`src/services/api.ts`, `src/styles.css`) by reviewed hunks rather than using
`git add -A`.

## Migration 034 runbook and rollback

### Preconditions

1. Take and validate a fresh custom-format production backup.
2. Restore it into a separate PostgreSQL 16 instance and run the migration
   runner there first.
3. Confirm the running application image contains both the updated feedback
   validation and migration 034.
4. Ensure only one migration runner starts; `db.initSchema()` takes the
   `kinolike-schema-migrations` PostgreSQL advisory lock and records each SQL
   file transactionally.

### Apply

Run the established application migration one-shot mechanism. It applies 033
before 034 in lexicographic order. Verify:

```sql
SELECT filename, applied_at
FROM schema_migrations
WHERE filename IN (
  '033_genres_identity_and_hydration.sql',
  '034_recommendation_quality_feedback.sql'
)
ORDER BY filename;

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'recommendation_feedback'::regclass
  AND contype = 'c';

SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'recommendation_feedback'
  AND indexname = 'idx_recommendation_feedback_quality';
```

### Failure handling and rollback

- If 034 fails, its transaction rolls back and it is absent from
  `schema_migrations`; do not update the application image.
- If 034 succeeds but the application must be rolled back, application rollback
  is schema-compatible: old code continues to write only the original action
  values and ignores the extra partial index.
- Do not automatically restore production PostgreSQL. A restore would discard
  newer user activity. Use the validated backup only after an explicit
  incident decision.
- 033 removes an unnecessary uniqueness constraint on display names. Rolling
  that schema change back is unsafe if duplicate names with different TMDB IDs
  have been inserted; prefer application rollback while retaining the schema.

## Release notes draft

- Hardened TMDB metadata hydration against concurrent genre writes and
  duplicate local genre names.
- Added bounded, validated AI recommendation intent handling and safe empty
  results for strict requests.
- Added neutral recommendation-fit feedback controls. Their data is collected
  separately and does not automatically tune user recommendations.
- Kept semantic LLM reranking and query expansion opt-in and disabled by
  default.

## Status

**BLOCKED for a combined release commit.** All technical checks in this review
pass, and the AI/hydration subset is ready for a reviewed RC. The working tree
still mixes an unapproved playback workstream, Kino API enrichment, streaming
cache changes, diagnostics and experimental artefacts. Owner approval is
required to select either the stated combined allowlist or a narrower, hunk-
reviewed RC before any staging or commit. No production deployment is implied.
