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

## Addendum, M6-3 (2026-11-21): secure_delete

Every Store connection runs `PRAGMA secure_delete = ON`. `store/sqlite/pragmas.ts` sets it in `configure` for the Writer, the readers, the maintenance handle and the Dependency preview, and refuses to open a connection that reports another value.

Purge must erase the Task's text. That includes copies in database pages that earlier rewrites freed, such as the overflow pages of a long description that an Edit shortened, and rows that Purge or its redaction rewrote. Turning the setting on only for the Purge transaction cannot reach pages freed before it, so it stays on for the life of every connection. Candidate 15 never sets it; this is a guarantee beyond parity, accepted as an approved difference. It is not observable on the wire.

It does not cover WAL frames, which hold page images written before the Purge. Purge therefore still checkpoints with `TRUNCATE` after commit, and Snapshot copies are produced with `VACUUM INTO` and `VACUUM`ed again after redaction.

## Addendum, P1 7fd79a4f (2026-11-22): the Purged-id journal at Purge, and the write admission that waits for it

`snapshots/purged.json` holds the ids of every Purged Task and no content. Candidate 15 writes it only at Restore, so an older database copy that is swapped in before any Restore brings a Purged Task's text back: the open-time reconcile has nothing to read. The Purge now writes it too: union of the journal and `purged_tasks`, as a temporary file, fsync, rename and directory fsync (`snapshots/files.ts` `writeJson`). This is a guarantee beyond parity, accepted as an approved difference (L3, 2026-11-22 01:26), like `secure_delete`. It is not observable on the wire.

- **After the commit, never before.** `withPurgeWriter` takes an `afterCommit` that runs inside `serialize("write")` once `inTransaction` has returned, still holding the Writer reservation, so a Restore's read-modify-write of the file cannot interleave. A rollback never reaches it, so a Purge that refuses leaves the journal byte for byte as it was, and no id names a live Task.
- **Open.** Opening a Store rewrites a journal that lacks ids of `purged_tasks`, or is zero-length, torn or not a list of Task ids. A damaged file is never read as an empty list. The ids come from the cut that already opens the Store, so an open with no journal, no migration and nothing Purged makes the one measured read it made before.
- **A fault after the commit** (L3, 2026-11-22 04:48). The Purge stays committed and answers success. The Store logs "Purge committed, purged-id journal pending" at error level and sets an in-memory flag. Before the next Writer admission, ahead of its body, the Store rewrites the journal. While that fails, the write is refused with the error that a WAL at its limit gives (a plain `Error` thrown at admission, `wal.ts` `admit`; over HTTP the 500 `Storage operation failed`). Erasure outranks availability here. The Purge's own cleanup, the rest of that Purge operation (it truncates the WAL and erases the queued Attachment files), is the one write exempt from the refusal (L3, 2026-11-22 04:53): `completeOwnPurgeCleanup` in `store/sqlite/store.ts` is its only caller, through the `cleanupWriters` grant. `completePurgeCleanup`, which Restore and the open-time reconcile use, and the open path stay behind the refusal.

It does not cover an older copy swapped in before the next open (or the next write) after a Purge whose journal write failed: the heal reads the swapped-in database's `purged_tasks`. Ids that only a damaged journal held are lost; atomic writes make that need a fault outside the Store.
