# M7-1 Platform Ledger Part 2 (Offer 8: 67 Compiled Bucket C Parity Rows)

- **Branch / Base:** `platform/m7-1-offer8-parity` merged cleanly with `origin/main` @ `3946caf47a9492a44fff7622e78084b1e5b54862` (post-SURFACES Wave 6).
- **Decision Authority:** `decision:L3-2026-11-25-platform-wave6-q1-q8` (`Q1 Option A`, `Q2 Option A`) stacked on `decision:L3-2026-11-24-m71-platform-ledger-q1-q5`.
- **Ledger Delta (Prefix-Disjoint `http.*`, `sse.*`, `cli.server.*`):**
  - `green-rewrite`: `1,511 -> 1,578` (`+67`)
  - `open` (`planned`): `199 -> 132` (`-67`, zero `http.*` / `sse.*` / `cli.server.*` rows remaining in Offer 8 scope)
  - `c15-exercised`: `18 -> 0` (all `18` prior candidate-only rows promoted to `green-rewrite` with prior `M1-1`/`M1-9` notes preserved in `candidate.citation`)
  - `0` pre-existing `green-rewrite` entries altered; `source-audit.ts --check` exit `0` (`missing: []`, `extra: []`, `altered: []`).
- **Companion Boundary:** `scripts/packaged/tests.json` is untouched (`git diff --name-only origin/main -- scripts/packaged/tests.json` is empty).

## Executed Binary Digests (Step 3)

| Side | Artifact | SHA-256 |
| --- | --- | --- |
| Rewrite (compiled + vendored SQLite `3.54.1`) | `todo-server` | `44c635ee74417953ed90a468a59bae7452f4136b8a3cdf3270990066c87980f2` |
| Rewrite | `todo` | `810b6d358a7d0f1d96b5989b72eeb15c36f1247e70454a54c72519485825b202` |
| Rewrite | `libtodo-sqlite3.dylib` | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |
| Rewrite (in-process SQLite `3.54.1` witness) | `http-store-witness` | `0a2f238bf1fd67ae26bcfbd468e7041af2e904bbfc1e721c89ff42562d7af020` |
| Candidate 15 (`d9a9ef9a`, read-only retained, unchanged) | `todo` | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` |
| Candidate 15 (`d9a9ef9a`, read-only retained, unchanged) | `todo-server` | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Candidate 15 (`d9a9ef9a`, read-only retained, unchanged) | `receipt.json` | `c65d62121f95cce01e66730cf843d89deac3fd563b86a947eb21e927ac3fe1fa` |

All rewrite and candidate executions ran inside `/usr/bin/sandbox-exec` with `TODO_PORT=0` and ephemeral kernel-assigned loopback ports; `PORT_14310_FREE`, `~/.todo` absent, and zero test artifacts in pre-existing live `~/.todo-cli` were verified after completion.

## Step 3 Parity Batches (`67/67` Rows, `6/6` `matched: true`)

| Batch | Scenario id | Rows | Matched | Diffs | Process Groups | `summary.json` SHA-256 |
| --- | --- | ---: | --- | ---: | ---: | --- |
| `batch1-system-auth-openapi` | `http-m71-system-auth-openapi` | 3 | `true` | 0 | 41 | `56d559ecdc4ed386227c61a5195de0cab37afb4d63351a8fdb84b93e465d83cd` |
| `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | 21 | `true` | 0 | 119 | `ee989990df08820511d86a7827ffd49383827406b0dfe100899a81a864b15b5c` |
| `batch3-payload-boundaries` | `http-m71-payload-boundaries` | 2 | `true` | 0 | 29 | `b3b82dc6d4ce479246e7542af7860cc91f231860738026d0f1896130549154c9` |
| `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | 8 | `true` | 0 | 55 | `81c8c4d83513722bb572d0c44039c0c061b1e3197c6f0f0d0c69765e5665366c` |
| `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | 25 | `true` | 0 | 105 | `78ca6859b68bd319cd808cc0ed943345048aa05fa9efd8167da56d5b9fcd7768` |
| `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | 8 | `true` | 0 | 61 | `9b16fd9861e51a9e971bfa387e045a01d894cdad6896bc2498a375da7d03dd78` |
| **Total** | — | **67** | **6/6** | **0** | **410** | — |

## Q1 & Q2 Option A Witnesses & Documented Side Notes

- **`Offer 8 Q1` (`http.conflict-null.{create,createseries}`):** Stock HTTP `POST /profiles/:p/tasks` and `POST /profiles/:p/series` mint fresh UUIDs, so `append-create` duplicate-`TaskId` `Conflict` (`latest: null`) is proven via compiled `apps/server/test/fixtures/http-store-witness.ts` + `apps/server/test/packaged-store-http.test.ts` (`2/2` passed inside `/usr/bin/sandbox-exec` on vendored SQLite `3.54.1`: `create_conflict=409`, `create_series_conflict=409`, `latest: null`) paired with candidate 15 source/unit witness and `batch2`.
- **`Offer 8 Q2` (`http.operation.profiler.*`):** Shared ingest (`dry_run`, duplicate, invalid `400`), `runs`, `show`, `export`, and `compare` parity passed in `batch6` alongside `docs/units/M6-8c.md` L3-approved differences (`Q1` `404`/`409`/`403` split, `Q2` monotonic integer export cursor, `Q3` `RecordingStatus.batches`/`loss.admission_bytes`, `run.engine` SQLite `3.54.1`) and compiled `apps/server/test/packaged-profiler.test.ts` (`503 ServiceUnavailable` and `loss_incomplete`).
- **Explicit Side Mechanics Verified by Invariants:**
  - *Purge (`batch2`, `batch5`):* Candidate 15 has no HTTP `POST .../purge` endpoint and purges exclusively via `todo rm <id> --force --direct` (`harness/scripts/m71-purge-helper.ts`). Both builds redact history identically (`TaskHistoryRedacted` + all `10/10` raw History snapshot paths in `verifyHistoryEventVersions`).
  - *Snapshots (`batch4`):* SQLite `schema_version` (`7` vs `10`) and raw SQLite file `size`/`sha256` differ across engines while snapshot `seq`, `seq_after`/`seq_before`/`seq_delta`, `generation`, `task_counts`, restore/reload ordering, and prune parity match.
  - *`cli.server.usage` (`batch6`):* Candidate 15 logs usage/unexpected-argument errors to `stdout` (`exit 1`) whereas rewrite logs to `stderr` (`exit 1`, documented in `docs/units/M6-7-lifecycle.md`).

## Step 2 Lease-Free Checks & Mutant Kill Summary

- `pnpm exec biome check`, `pnpm --filter @todo/server typecheck`, `pnpm --filter @todo/harness typecheck`, `bun --no-install scripts/check-structure.ts`, and `bun --no-install scripts/packaged/suite.ts check --root .` all exit `0`.
- `@todo/harness` Vitest (`test/ledger.test.ts`, `test/ledger-source-snapshot.test.ts`, `test/m71-offer8-parity.test.ts`, `test/port-free-membership.test.ts`): `4/4` files, `33/33` tests pass.
- `6/6` targeted rule-removal mutants killed (`M1`–`M6`, exit `1`) across `harness/src/m71-offer8-model.ts` and `harness/src/m71-offer8-verifiers.ts` with byte-identical SHA-256 restore verified.

## 67-Row Parity Inventory Coverage

| id | Batch | Scenario id | Policy |
| --- | --- | --- | --- |
| `http.operation.signin.signin` | `batch1-system-auth-openapi` | `http-m71-system-auth-openapi` | `parity` |
| `http.operation.system.health` | `batch1-system-auth-openapi` | `http-m71-system-auth-openapi` | `parity` |
| `http.openapi.serving` | `batch1-system-auth-openapi` | `http-m71-system-auth-openapi` | `parity` |
| `http.conflict-null.create` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.conflict-null.createseries` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.dependency.no-op-version` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.reads.catalog` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.reads.history` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.reads.view` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.tasks.create` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.tasks.delete` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.tasks.list` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.tasks.show` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.tasks.transition` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.after` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.before` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.details.witness.details.blockers.item` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.details.witness.details.done-dependents.item` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.next-occurrences.item` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.replay.tasks.item.after` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.replay.tasks.item.before` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.task` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.tasks.item.after` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.task-version.reads-history.200.item.event.tasks.item.before` | `batch2-reads-and-tasks-edges` | `http-m71-reads-and-tasks-edges` | `parity` |
| `http.operation.tasks.uploadattachment` | `batch3-payload-boundaries` | `http-m71-payload-boundaries` | `parity` |
| `http.request-body.limit` | `batch3-payload-boundaries` | `http-m71-payload-boundaries` | `parity` |
| `http.operation.snapshots.create` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `http.operation.snapshots.list` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `http.operation.snapshots.prune` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `http.operation.snapshots.restore` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `http.operation.snapshots.show` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `sse.frame.reload` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `sse.replay.generation` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `sse.scope.null-profile` | `batch4-snapshots-and-reload` | `http-m71-snapshots-and-reload` | `parity` |
| `http.operation.changes.stream` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.attachmentadded` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.attachmentremoved` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.dependencyadded` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.dependencyremoved` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.reminderfired` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskcancelled` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskcompleted` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskcreated` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskdeleted` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskedited` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskhistoryredacted` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskmovedin` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskmovedout` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskreopened` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.event.taskreverted` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.raw-task-version` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.replay.filtered-cursor` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.replay.last-event-id` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.replay.terminal` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.scope.absent-profile` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.scope.committed-only` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.scope.purge-redaction` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.scope.rejected-attempts` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `sse.scope.subscription` | `batch5-sse-events-scope-reminders` | `http-m71-sse-events-and-scope` | `parity` |
| `http.operation.profiler.compare` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `http.operation.profiler.export` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `http.operation.profiler.ingest` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `http.operation.profiler.runs` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `http.operation.profiler.show` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `cli.server.serve` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `cli.server.usage` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
| `cli.server.version` | `batch6-profiler-and-server-cli` | `http-m71-profiler-and-server-cli` | `parity` |
