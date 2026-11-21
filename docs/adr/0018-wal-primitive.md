# 0018. WAL is a primitive owned by store/sqlite

Status: accepted, 2026-11-21 (owner directive; detail from docs/research/occ-wal-convex.md)

## Context

WAL behaviour was implicit in candidate 15; checkpoint and disk pressure were unmeasured.

## Decision

- `store/sqlite/connections.ts` takes an exclusive ownership lock on the database file, opens the one Writer first (recovery and migrations), checks the returned journal mode, then opens a small bounded set of read-only readers (`query_only=ON`). Files are `0600` in a private directory.
- Settings: `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `wal_autocheckpoint=1000`, `mmap_size=0`, a short busy timeout (starting at 50 ms) with contention queued in the server.
- `store/sqlite/transactions.ts`: writes use `BEGIN IMMEDIATE` on the Writer; reads use `BEGIN DEFERRED` leases that read scope, data and Cursor in one Read cut and close before any encoding or waiting. A read lease is never upgraded to a write.
- `store/sqlite/wal.ts`: checkpoints run on the Writer under one queue; PASSIVE baseline; RESTART or TRUNCATE under pressure or after Purge; growth limits in bytes; at the limit, ordinary writes and Snapshot copies pause.
- Snapshots use `VACUUM INTO` or the backup API on a maintenance handle, never a file copy of the live database.
- Profiler signals: queue, BEGIN, body and COMMIT times; busy counts by phase; checkpoint mode, result, frames, backlog, WAL bytes, oldest read-lease age; the Engine version with every run.

## Rejected

- A separate WAL-like log in the application: SQLite's WAL already provides it; `op_log` is the domain log.

## Consequences

The Engine is ADR-0027.
