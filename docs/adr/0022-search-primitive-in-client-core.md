# 0022. Search is a primitive that runs in client-core

Status: accepted, 2026-11-21 (owner directive; docs/research/search-filter.md; amends candidate 15 ADR-0014)

## Context

Candidate 15's UI search waited on a server round trip per keystroke, behind a 250 ms debounce. Its matcher is sound and matches what Lucene and Meilisearch do for typos.

## Decision

- The matcher stays candidate 15's: Unicode folding (pinned Unicode 17 table and hash), `Intl.Segmenter` words, bounded Damerau-Levenshtein with 0, 1 or 2 edits by word length, phrase and exclusion rules, whole-word UTF-16 Match ranges, the deterministic work meter with the Too broad refusal (CLI exit 2, HTTP 422).
- The pure matcher lives in `packages/domain/task-query/search/`; query orchestration and a bounded prepared-field table live in `packages/client-core/query/`. Fields are prepared during sync and after Patches, off the input path.
- Amends candidate 15 ADR-0014: UI search runs in client-core over the synced store; legacy HTTP list and Catalog routes keep the same contract over the same domain functions. The 250 ms debounce is dropped for local search; obsolete requests are cancelled.
- A runtime whose segmentation differs on the shared corpus uses the server matcher until aligned.

## Rejected

- A persistent full-text index or relevance ranking: not candidate 15 behaviour; revisit only with identical membership and ranges.

## Consequences

Search response order is a formal model at the final gate. The latency estimate (8 to 20 ms median warm) must be measured by Bench before it counts.
