# Local semantic retrieval feasibility

Date: 2026-11-14. This was a disposable prototype, not a production feature. No production PostgreSQL schema, data, image or runtime was modified.

## Catalog and platform findings

| Measure | Result |
|---|---:|
| PostgreSQL | 16.14 |
| Movies / TV / total | 221,844 / 47,013 / 268,857 |
| Movie / TV with overview | 185,484 / 24,821 |
| Movie / TV with TMDB keywords | 68,552 / 0 |
| `media_metadata` / `media_genres` | 978 MB / 32 MB |
| pgvector | Unavailable in current `postgres:16-alpine` image |

The VPS has 7.1 GiB RAM, approximately 3.5 GiB available before the test, four CPUs, and 4 GiB swap with 2.4 GiB already used. Local `fastembed` multilingual MiniLM works (384 dimensions, multilingual, reported model size about 220 MB); configured RouterAI rejected `text-embedding-3-small` with HTTP 400 (`Model not found`). Therefore API embedding cost/quality could not be measured.

## Isolated prototype

The independent `kinolike-semantic-prototype` Compose project used PostgreSQL 16 on loopback port 55435 and a separate volume. It created only `semantic_prototype_embeddings(media_metadata_id primary key, media_type, tmdb_id, source_text, embedding real[])`. The sample text was title, overview, TMDB genres and cached keywords. SQL cosine similarity used `real[]`; no extension was installed.

| Metric | Result |
|---|---:|
| Sample | 180 TMDB-derived works |
| Build time | 19.2 s |
| Dimensions | 384 |
| Table size, initial / after re-embedding | 540,672 / 991,232 bytes |
| Local embedding + SQL retrieval | 2.48–3.11 s/query |
| Isolated PostgreSQL RSS | ~50 MB |

Raw vectors alone require about 393 MB for the full 268,857-work catalog. The observed table ratio projects to roughly 0.8 GB before an ANN index, source-text overhead and vacuum headroom. The small-batch build is not a full-catalog estimate, but proves that rebuilding must be offline and resumable.

## A/B observation

A is the current deterministic pipeline: 60.8% independent relevance, 51 returned works, two coverage failures and cold p95 6.395 s. B used the 180-work vector sample as an additional source, then applied the same hard constraints and deterministic semantic filter. Person queries were deliberately retained in the authoritative TMDB credits pipeline.

| Query class | Result |
|---|---|
| Romantic comedy | Six verified vector candidates, but coverage was lower and weak candidates remained. |
| Space Sci-Fi | `Interstellar`, `Dune`, `Doctor Who` and `Project Hail Mary` were recovered, but weak current titles remained. |
| Detective/twist and intellectual humour | Zero after final semantic filtering: metadata has no reliable evidence. |
| Time travel | `Interstellar`, `Tenet`, `Back to the Future` appeared; promising but too small and biased to claim an improvement. |
| Mixed Sci-Fi and Russian 2024–2026 | Coverage was worse because the sample lacked matching TV/regional works. |

This is not an ≥80% A/B proof: B searched a 180-work, retrieval-biased sample and was not merged with A under a fixed candidate budget. It demonstrates that embeddings cannot substitute hard constraints or exact credits, and brute-force sample retrieval does not meet coverage.

## Recommendation: NO-GO

Do not enable local semantic retrieval in production. Current blockers are: no pgvector/ANN support, no proof of ≥80% relevance or non-worse coverage, 2.5–3.1 seconds added by per-request model startup, zero TV keyword coverage, and no verified RouterAI embeddings model.

A future GO requires a vector-enabled test image, persistent resource-capped embedding worker, resumable offline backfill, representative labelled movie/TV data, and a merged evaluation proving ≥80% relevance, non-worse coverage and cold p95 below 9 seconds.
