# M2-3 unit 1 · Append and Version

Branch `platform/m2-3-append`. Production commit
`a357dfb139fa6399958541711c5d9b2643bad12b`. Author proof shows
**logic passes** on the packaged macOS arm64 runtime with SQLite
`3.54.1`. Visual capture and Owner use are unproven. M2-3 remains
open for the opposing Dependency proposals in unit 2.

## Append contract

A server caller passes its authorized Profile, actor, Generation,
time, and `CreateTask` or `EditTask` intent to
[`append`](../../packages/store/src/append/append.ts). Create takes a
supplied Task id and title and assigns Version 1. Edit takes a Task id,
an expected Version, and changed fields. The
[command schema](../../packages/store/src/append/command.ts) accepts
the plain Task fields title, description, priority, due and scheduled
times, energy, estimate, and source. Candidate 15 defaults and
applicable input limits are preserved.

`Committed` returns the Task, Operation log sequence, and wake
delivery status. A stale Edit returns a `Conflict` with its durable
refusal sequence and the current Task if it is visible to the Profile.
A Create ID collision returns a `Conflict` with `latest: null`.
`Refused` returns the durable refusal sequence and reason. `Failed`
identifies command admission, the write transaction, or refusal
persistence. Its cause is for the server. An unrecognized command
variant fails admission. A known command with unsupported graph
fields records a validation refusal.

Append uses the scoped Store's Writer and its existing
`BEGIN IMMEDIATE`. Under the lease, Append reads Generation and
Profile, resolves against current Task facts, and writes the Operation
log and guarded projection together. The update predicate includes
Task id, Profile id and Version, and Append requires exactly one
projected row. A refusal rolls back the decision transaction. The
same Writer then checks Generation again, records
`TaskAttemptRejected`, and reads any authorized latest Task under that
lease. If Generation changes between transactions, the result is
`Failed` at refusal persistence. Stale-at-entry refusals omit the old
Task id, expected Version and received content. Wake runs after
commit. Failure to deliver the wake leaves the result committed.

The [stored facts](../../packages/store/src/append/facts.ts) follow
candidate 15's `events.ts`, `store.ts` and `store.test.ts` at
`d9a9ef9a`. `TaskCreated` carries the Task and empty related facts.
`TaskEdited` carries before and after and empty related facts. Their
stored Tasks use `entity_version: 1` and `row_version`. Domain Tasks,
the projection and Conflict use one `version`. A rejected attempt's
`violations[0]` retains the received intent up to 32,768 JSON
characters, or the character count and truncation marker. The
rejection includes a Task id only up to 200 characters. A rejection
uses null `to_version`. These formats follow [ADR-0015](../adr/0015-domain-rules-carried.md)
and [candidate 15 ADR-0007](../adr/c15/0007-operation-log-is-the-source-of-truth.md).

Migration 2 adds the [guarded Task projection](../../packages/store/src/migrations/0002.ts).
A virtual SQLite Version column reads the Version in the Task payload.
Migration recognizes both existing schema versions by application id
before selecting WAL. Migration 1 stored Profiles, Operation log
rows, and Generation. It shipped without a Task projection or
production Task writer. Candidate 15 import and replay remain
separate units.

For MP-1, the internal
[resolver](../../packages/store/src/append/resolve.ts) receives a
transaction-local read lease and the authorized Profile. A Dependency
intent can use the same lease to read edge facts and apply MP-1's pure
rules before passing resolved facts to Append. The Writer stays
private. Unit 2 owns the Dependency rule, projection changes for
edges, and the opposing proposals proof. M2-4 owns application
commands and wire naming.

## Packaged proof

The [compiled caller](../../packages/store/test/fixtures/append-runtime.ts)
imports the public Store entry point. Its only internal imports seed
schema 1 and inject a test Generation change under the existing
Writer. Each [literal test](../../packages/store/test/append-runtime.test.ts)
uses a fresh private scratch database. The final opt-in suite has 17
cases. The default check skips them by design.

| Case | Observed result |
| --- | --- |
| Two callers propose edits from Version 1 | Create commits at sequence 1. Exactly one edit commits at sequence 2 and Version 2. The other returns Conflict and writes `TaskAttemptRejected` at sequence 3 with reason `conflict` and null `to_version`. Reopen shows those three entries and the winner's Task at Version 2. |
| Wake follows commit | Wake Read cuts have sequences 1 and 2 and include the corresponding Task and committed event. Conflict and failed writes emit no wake. An asynchronous wake failure returns `Committed`, Version 2, with `wake: "failed"`. |
| Stale Generation with matching Version | An edit from Generation 1 and Version 1 against Generation 2 and Version 1 records a sanitized refusal and keeps the Task at Version 1. |
| Generation changes after a Conflict decision | The write observer advances Generation after rollback. The second transaction returns `Failed` at refusal persistence. Reopen has the generation-1 winner's sequence and Version in the synthetic database and no rejected event. The caller receives neither the previous latest Task nor an acknowledgement. |
| Projection and refusal failure | Deferred foreign keys fail the actual COMMIT for a projection write and, separately, for refusal persistence. Reopen shows the prior projection and log. A trigger that forces zero updated rows also rolls back the committed event insert. |
| Scope and validation | Missing and other-Profile Task edits return the same refusal code. A colliding create id exposes latest only in the authorized Profile. An absent Profile, overlong refused input or id, whitespace-only title, and graph input exercise fail-closed outcomes. |
| Task fields | A later edit preserves unchanged fields, uses candidate 15's date and zoned instant forms, and clears description and scheduled time with null. |
| Guard and migration | Direct Task insert, update and delete are refused. Fresh storage creates the projection. A v1 database keeps both Profiles, the unrelated log row and Generation 7 through migration and reopen. A foreign v2 database keeps its row, version stamp and DELETE journal mode. |

The 18 existing packaged M2-2 storage cases also passed under the
same profile. The pinned reader held 20 frames and 82,432 WAL bytes
against the 32,768-byte limit. The Writer refused the write and
Snapshot copy, then recovered after reader release. The Read cut and
frame tests passed. The original foreign file stamped 1 still
refused with its row and DELETE mode intact. Its fixture stays
unchanged.

## Rule removal

All 26 distinct mutants compiled with exit 0. Each selected test
exited 1 at the named assertion. The restored opt-in suite exited 0.
Assertion diffs and process-group exits are in `.scratch/append-mutant-*.log`.

| Removed or broken rule | Observed assertion change |
| --- | --- |
| Version check, stored fact shape, or durable refusal insert | The second proposal could commit, `version` leaked into a legacy stored Task, or reopen lacked the rejection. |
| Post-commit wake or wake failure status | Wake read sequences 0 and 1 instead of 1 and 2, or a failed wake was reported delivered. |
| Span delivery | The expected `domain` and `projection` samples were absent. |
| Entry or refusal Generation check | The older edit committed, or the post-rollback Conflict persisted and returned latest across the new Generation. |
| Atomic event and projection commit, or one-row update | The injected projection failure left a committed event behind, or a zero-row update returned committed. |
| Refusal acknowledgement after durability | A refusal COMMIT failure returned Conflict. |
| Profile-scoped read or Profile presence check | The caller could see another Profile's Task, or an absent Profile failed at write instead of producing a sanitized refusal. |
| Graph variant or excess-field guard, received-input bound, refused-id bound, or title guard | An unknown graph variant entered the write path, a graph field was ignored while applying an edit, oversized input or id was retained, or whitespace-only title could reach a create Conflict. |
| Duplicate handling or changed-field application | Duplicate create reported committed, or the update dropped the submitted fields. |
| Projection guard for insert, update, or delete | The corresponding direct SQL write succeeded. Each trigger had a separate mutant. |
| New projection on fresh open, v1 Generation preservation, or v2 application id | The fresh projection was missing, Generation 7 was reset, or the foreign v2 database opened and changed to WAL. |

## Spans and budget rows

The Append observer delivers the shared `domain` and `projection`
Spans after the transaction. The WAL observer records `wal.queue`,
`wal.begin`, `wal.body`, `wal.commit` and `wal.rollback`. The
committed fixture emitted 19 samples accepted by the profiler decoder.
These are representative durations from the captured proposal run
at `2026-11-21T09:14:50Z`, in milliseconds.

| Attempt | Domain | Projection | Commit or rollback |
| --- | ---: | ---: | --- |
| Create | 0.616 | 0.035 | Commit 0.097 |
| Winning edit | 0.951 | 0.034 | Commit 0.111 |
| Conflict | 0.080 | unknown | Rollback 0.007, refusal commit 0.132 |

The existing Budget rows are generated by
[`interactionBudgets`](../../packages/profiler/src/budget.ts) from
the [Interaction inventory](../../packages/profiler/src/interaction-categories.ts).

| Budget row | Endpoint | Median | p99 |
| --- | --- | ---: | ---: |
| I11 `quickAdd`, `sheetAdd` | rendered result | 20 ms | 300 ms |
| I12 `save`, `saveDates` | rendered result | 20 ms | 300 ms |
| C03 `add`, `edit` | stdout drain | 20 ms | 300 ms |

No new Interaction category is needed for this server entry point.
Transport, projection for refused decisions, render duration, and
end-to-end samples are unknown in this run. The table reports
individual acquired phases. Budget attainment requires an
end-to-end run.

## Author gates and review handoff

| Completed run | Exit | Local evidence |
| --- | ---: | --- |
| Baseline offline install and full compile with native sidecar | 0, 0 | `.scratch/baseline.log` |
| All five Node controls on exact profile | 0 | `.scratch/controls.log`, `.scratch/append-controls-restored.log` |
| Production `pnpm compile` | 0 | `.scratch/append-full-compile.log` |
| Committed packaged Append before foreign-v2 coverage | 0 | `.scratch/append-committed.log`, 16 cases |
| Packaged M2-2 regression on v2 | 0 | `.scratch/append-m2-2-runtime.log`, 18 cases |
| Restored Append including foreign-v2 coverage | 0 | `.scratch/append-restored.log`, 17 cases |
| Actual Span capture | 0 | `.scratch/append-spans.log`, `.scratch/append-spans.json` |
| Locked production `pnpm check` | 0 | `.scratch/append-locked.log` |
| Production clean-clone gate | 0 | `.scratch/append-gate-production.log` |

The production gate ran on tree
`7b20531c8dfa91d58c0628ef50c83c10563ac97e`. Its default test run
passed 52 domain, 27 profiler and 6 Store tests. It skipped the 16
Append, 18 storage, and 5 server startup opt-in cases. The final
report-head gate and packaged run are recorded in
`.scratch/append-gate-final.log` and `.scratch/append-report-head.log`.

The first repeated controls wrapper omitted the Node script's
`outside` argument. It exited 1, with sandbox-exec exit 65 for the
missing profile argument. The corrected call on the same exact file
exited 0. A revised compile using its output directory for `TMPDIR`
exited 1 with Bun EEXIST. Moving `TMPDIR` into its own directory
restored compile exit 0. One revised fixture check expected the create
timestamp in a stale edit refusal. The runner exited 1. Correcting
the expected edit timestamp restored exit 0. The original stopped
compound command did not run. All completed proof groups were empty
on exit.

Author structure trace follows the public entry point through the
Writer, resolver, facts, Operation log, and projection. The compiled
caller exercised create, edit and Conflict handling through the
exported Store entry point. The longest file is the runtime test
suite, which holds the literal case expectations. L2 owns the
structure and post-implementation verdicts. No L2 fix rounds have
started. The source adds no domain files, dependencies, or Todo CLI
friction entries. Differential Parity, live application commands,
end-to-end Budgets, and the Dependency transaction proof remain open.

## L2 review

**Server-core structure.** Pass for CreateTask and EditTask. The public Append entry owns admission, the Writer transaction, durable refusal and post-commit wake. Its private resolver reads current state through the lease. Projection writes and recorded facts use the same resolved Task. The 616-line packaged test file exercises this one public boundary against a shared fixture. Dependency resolution joins this transaction in the next unit.

**Post-implementation review.** Pass for this slice. An independent compiled caller created a Task at Version 1 and submitted two proposals expecting 1. One committed Version 2. Its wake read the committed title and Version before throwing, and Append reported the write as committed with failed wake delivery. The other proposal received a Conflict with the authorized title and Version 2. Reopening found two committed facts and one durable `TaskAttemptRejected` at sequence 3. The live Task carried only `version: 2`; the edit event's `after` carried `entity_version: 1` and `row_version: 2`. A subsequent edit expecting 2 committed Version 3.

The highest-impact integration finding was a stale assertion in the recorder Snapshot proof. The compiled case failed when migration 2 legitimately added the Task table. It now compares the entire copied table inventory to the live Task inventory, checks for the Operation log and individually excludes the four recorder tables. Two compiled negative controls failed at their intended assertions: one added a table only to the staged copy, and one included a recorder table in both inventories. The restored packaged suite passed both cases. One parallel run hit Vitest's five-second default while waiting for five sequential process launches. The suite deadline now allows their bounded execution; every individual launch retains its nine-second limit. A formatter check and a typecheck of raw SQLite result rows also needed corrections. The final locked check exited 0.

The independent clean-clone gates on production `a357dfb139fa6399958541711c5d9b2643bad12b` and final worker head `3c278e7410d566e24dba20c232f1950bbb791105` both exited 0. All runs behind this review ended. The final run was the restored two-case packaged Snapshot/startup suite, exit 0. L2 evidence is in `.scratch/l2/gate-append-worker.log`, `.scratch/l2/append-consumer.log`, `.scratch/l2/append-version.log`, `.scratch/l2/append-snapshot-before.log`, `.scratch/l2/append-typed-extra.log`, `.scratch/l2/append-typed-recorder-table.log`, `.scratch/l2/append-snapshot-final.log` and `.scratch/l2/append-locked-final.log`.

**M2-3 remains open.** The next slice must pass MP-1's shared edge policy the live Reader view under the Writer and prove that two opposing proposals produce one committed Dependency and one durable cycle refusal. Commands that introduce a Project, Tag or Series must resolve and store their associated facts when those commands ship. Owner use, visual capture, CLI/HTTP Parity and measured end-to-end Budgets remain open.

### Create ID collision

The M2-6 source audit found that candidate 15 passes null to the Conflict response for every rejected creation. The packaged Append on the reviewed head returned the existing same-Profile Task at Version 1. The corrected refusal keeps that Task at Version 1, records the refusal at sequence 2, returns `latest: null`, and sends zero wakes. A stale Edit still returns the visible Task and its Version. Append owns this distinction so every caller receives the same result.

One fix round closed the finding. The original package and a compiled mutant with the Create guard removed each failed the literal null assertion with exit 1. All 17 packaged Append cases passed on the fix and after restoration. The locked full check exited 0. The first reproduction used a nonprivate database directory and the second reused its seeded fixture. A fresh mode-0700 directory produced the reported pre-fix result. All runs ended. The final run behind this review was the locked check. Evidence is in `.scratch/l2/create-identity-before.json`, `create-identity-red.log`, `create-identity-mutant.log`, `create-identity-restored.log` and `create-identity-check.log` under the same evidence directory.
