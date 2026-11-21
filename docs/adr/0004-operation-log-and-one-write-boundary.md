# 0004. The operation log is the source of truth and store/append is the one write boundary

Status: accepted, 2026-11-21 (carried from candidate 15 ADR-0007 and ADR-0008)

## Context

Candidate 15's write boundary was right: `op_log` with resolved events, Version compare-and-swap under the writer lock, event and projection in one transaction, refusals recorded. Its problem was that the policy above it was written twice, once for the CLI and once for HTTP.

## Decision

- Every attempted change is a row in `op_log`, committed or rejected. Projections are derived and rebuildable from it. Purge redacts content and keeps the facts (candidate 15 ADR-0008, carried).
- `packages/store/append` is the one write entry point. Each write intent is one file in `packages/domain/commands/` that builds a typed command and calls `append`. Details of the check are in ADR-0019.
- A rejected attempt is recorded through the same writer queue, and acknowledged only after it commits.
- Guard triggers refuse direct writes to projection tables.

## Rejected

- A generic event store with a separate read database: no second process needs it.

## Consequences

A test of any command reaches `append` on a scratch database. The migrator (ADR-0011) carries every event kind, redacted ones included.
