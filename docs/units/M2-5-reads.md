# M2-5 unit a · Show and History

Task `68d39601-1ea0-4fee-971c-4d4c3539d0e6` stays open for List in unit b. This unit starts at `ca4f2c56115ce692520e779f293b241260499be8`, the landed M2-4b baseline. The baseline frozen install and full compile both exited 0.

## Query and storage contracts

- Domain exports `showTask`, `TaskShow`, `TaskShowRead`, `taskHistory` and `TaskHistoryRead`. The pure callers forward an exact Task ID to a synchronous capability. Store exports `readTaskShow` and `readTaskHistory`. Bind the authorized Profile and Task ID inside `Store.readCut` so the caller receives the result and its Generation and seq together.
- Candidate 15 authenticates before it applies the authorized Profile absence fallback. Authorized absence gives generic Show NotFound and empty History. A readable Profile gives null for an unknown or deleted Show target and empty History for a Task ID with no related log entries. A credential denial remains a failure. M2-7 owns credential binding and the eventual HTTP result mapping.
- Show reads the exact visible Task and checks for any Dependency in its Profile using the scoped index. When the Profile has a Dependency, Show includes the graph fields even for an isolated Task. It uses incident Dependencies and walks the unresolved upstream facts. MP-1 supplies ordering of the direct IDs, Ready, Blocked and Remaining energy. A closed Task still shows what it blocks. The live Task uses `version` and omits `search_matches`.
- History v5 adds `task_history(profile, task_id, seq)` with that primary key, a secondary seq index for updates, and a foreign key to `op_log`. Raw snapshots keep `entity_version` and `row_version`. The persisted codec drops unknown annotations and fails on malformed declared fields. Contract retains live HTTP schemas, SSE framing and `operation_position`.
- `history-relevance.ts` encodes candidate 15 `store/history-reads.ts:13–55`. It selects the Task references specified for each kind, deduplicates keys, and indexes both received endpoints of a rejected attempt only when both are nonempty text. Witnesses and replay Version arrays do not create History keys. INSERT, UPDATE and rebuild all use the same extraction. The log and projection commit together, including refusal persistence.
- Purge maintenance can change the event while leaving key upkeep to the trigger. The proof drops the log's UPDATE guard inside the private transaction and restores it before commit, as in candidate 15 `store/purge.ts:168–174`. Only Operation log content, the Purged Task and trigger-derived keys change in the test. The live log guards and all three projection guards are tested after the transaction.

## Native proof

| Run | Result | Local evidence |
| --- | --- | --- |
| Exact sandbox profile with five Node controls under the shared lock | Exit 0. Owned `14310` connected outside and refused inside, the external port and home reads were refused, the owned ephemeral listener connected, and the child inherited the restrictions. | `.scratch/controls.log` |
| Persisted codec move `d02b0662eab171c22329c68d76a892d2564961de` | Locked check and clean clone exit 0. The declaration-text audit passed after omitting imports and normalizing the validation-exit helper expansion. Domain and Contract share Schema objects. Historical legacy wording and validation exits decode as before. | `.scratch/history-move-{audit,check,clone}.log` |
| OpenAPI and contract fingerprint | Generation check exit 0. The OpenAPI file is byte-identical at 578,960 bytes. The fingerprint remains `c526a46f0e2aa1a908662d2f9e1c566d1bf0fffac00b705ec4b925bf8331fbdb`. | `.scratch/history-move-audit.log`, locked checks |
| Show differential | Candidate 15's compiled filter and exact selection agreed with all nine rewrite Show cases after the approved live Version mapping. The rewrite also skipped the malformed Task behind a closed upstream Task and the malformed Task in an unrelated component. | `.scratch/c15-show.log`, `.scratch/show-final.log`, `.scratch/show-differential.log` |
| Real pre/post Purge facts and v4 upgrade | Rebuild and migration rerun matched the exact pre-redaction keys and History. Candidate 15's compiled `redactTaskHistory` produced the replacements. Its original relevance SQL and the rewrite both returned A `[1,3,4,5]` and B `[2,3,4,5]` before redaction. After redaction A still had `[1,3,4,5]` and B had `[2,3,5]`. Both matched full event bodies at both cuts. Dropping and rebuilding the projection matched exact keys and returned History at both cuts. All runs exited 0. | `.scratch/c15-run.log`, `.scratch/purge-genuine.log`, `.scratch/purge-differential.log` |
| Actual History plan | `SEARCH key USING PRIMARY KEY (profile=? AND task_id=?)` followed by `SEARCH op USING INTEGER PRIMARY KEY (rowid=?)`. No full Profile scan. | `.scratch/purge-differential.log` |
| Generated mixed log | 37 cases per Profile plus a null-Profile fact. Imported task, Dependency, Attachment, Reminder, recurrence, move, revert, refusal and redaction variants exercised with duplicate IDs and malformed received references. Literal expected associations matched maintained and rebuilt keys. Histories matched at both Profiles. Exit 0. | `.scratch/mixed-final.log` |
| Refusal rollback and pressure | A failure on the second key rolled back the Operation log row and first key. The retried Conflict recorded both keys. WAL admission pressure during the refusal left neither the Operation log row nor a key. Exit 0 for each test. | `.scratch/final-point-read-runtime-test.log` |
| Final native regressions | Point reads 8, Append 18, Dependency changes 15, Task fields 15, command callers 6. All five suites exited 0 with fixtures compiled for the pinned 3.54.1 Engine and run under the sandbox. These are separate from the runtime cases skipped by default in `pnpm check`. | `.scratch/final-*-runtime-test.log` |
| Commit gate | Full compile, locked `pnpm check`, and the clean-clone gate on `b34c67c0b5f399b178f3fab09bda5341022d60fd` all exited 0. The first locked check found an untyped test array and exited 1. The wrapper ended a remaining TypeScript worker and returned 125. The typed array fixed the gate in one round. | `.scratch/final-full-compile.log`, `.scratch/final-locked-check{,-rerun}.log`, `.scratch/point-reads-clean-clone.log` |

The scoped incident lookup moved from `append/` to `projection/` for Show, Delete and Transition. Its declaration-text comparison exited 0 in `.scratch/neighborhood-audit.log`.

## Rule removal

Nineteen compiled rule-removal runs built with exit 0 and the named test exited 1. The SHA-256 of each binary and the failure output are in `.scratch/mutant-*.log` and `.scratch/mutant-*-binary.txt`. The closed binaries and Bun temporaries were removed after each run.

| Rules removed | Observed failures |
| --- | --- |
| Show exact equality, Profile scope or visibility | Prefix or case alias resolved, a foreign Task returned, or a deleted Task returned. |
| Show's Profile Dependency trigger, recursive upstream, or closed upstream stop | A Profile without Dependencies gained graph fields, the diamond lost Energy, or a malformed Task beyond a closed blocker was decoded. |
| History Profile scope, point-index predicate, or declared codec | The other Profile's malformed row reached the decoder, the plan lost its Task ID seek, or a malformed event returned as data. |
| Excess-property override restored | The compiled Store refused the valid Reminder at `event.annotation`; the declared codec returned the required fields and omitted the annotation. |
| INSERT trigger, UPDATE trigger or backfill | Imported keys or migrated keys disappeared. With the UPDATE trigger removed, B still read seq 4 until a complete rebuild removed it. |
| History direct-write guard | An out-of-band projection write succeeded. |
| Received blocker selector, text check or nonempty check | The second refusal key disappeared, or malformed received endpoint records gained keys. |
| Cut-specific observer, refusal WAL admission | Samples reached the wrong observer, or refusal persistence continued under pressure. |

Four domain caller mutants changed ID forwarding or swallowed an injected denial. Two codec-move mutants removed legacy decoding and constructor validation-exit defaults. All six focused source tests exited 1. The initial UPDATE mutant capture used a scratch subdirectory with the wrong mode and failed before reaching SQLite. The rerun used a private directory and reproduced the intended stale B read.

## Spans and Budgets

Observed `database` with `tasks.show` or `history` and `store.read`, `task_materialization` for Show, and `history_decode` for History. Packaged tests decode the samples against the shared vocabulary and pin completed and failed observations. A cut can pass its Interaction's observer. Dispatch runs after the lease closes and isolates the default observer, nested cut failures and observer exceptions.

The applicable existing Budgets are `C02/show`, `C02/history`, `I07/task.selection.pointer`, `I07/task.selection.keyboard`, `I07/openInspector`, `I15/openHistory` and `I15/retryHistory`. Each uses 20 ms median and 300 ms p99. This unit measures Store phases. Input to stdout or rendered result remains unmeasured.

## Delivery

New domain files are `src/history/{dependencies,entries,index,rejection-details,sequence,task-events,task-snapshot}.ts`, `src/queries/{show-task,task-history}.ts`, and `test/queries/point-reads.test.ts`. There were no dependency changes or CLI friction entries. The fixture adjustments and persisted codec compatibility finding were resolved in one round each.

Proof levels. Logic passes on the packaged scratch Store. A visual capture and hands-on use remain unproven. The candidate 15 differentials exercise Store-level outcomes. Route binding, full surface Scenarios, and final interaction Budgets are later work.

## Independent L2 review

**Server-core structure — PASS.** Show and History have separate query modules.
The caller binds both to its authorized Profile and the same Store read lease
as the result's position. Show shares the incident lookup with Delete and
Transition, and MP-1 owns its graph rules. History reads event content from
the Operation log. One SQL definition selects the relation keys for insertion,
event replacement and rebuild. I inspected the three pre-existing packaged
test files over 600 lines. Their changes pin the new schema version and table.

**Post-implementation review — PASS for point reads.** An independent
compiled caller used the two public capabilities with exact Task IDs in a
diamond. Show returned Version 2, two blockers and Remaining energy
`{energy:6,unweighted:1}`. A different Profile returned null for Show
and an empty History. An unrelated malformed Task left the requested Show
readable. History returned the Edit's historical Version pair.

For a refused edge proposal, both endpoints initially found the recorded
attempt at sequence 9. Replacing only its event with the redacted form
reduced the relation table from 15 keys to 14. The purged endpoint retained
the redaction and the other endpoint lost the relation. Dropping the table,
running its migration SQL twice, and comparing every key gave the same
answer before and after redaction. The query plan selected the relation
primary key by `profile` and `task_id`, then the log's integer primary key.
The caller observed 29 read-phase Spans and reopened the Store successfully.

The public read and History types make absence and raw event Versions clear.
The shared lease makes the point reads usable in M2-7's authorization cut.
The indexed relation handles refusal persistence and redaction without a
second copy of an event. These checks establish completion, usability and
composition for Show and History. List remains the second M2-5 unit.

One functional finding closed in one round. Candidate 15's
`store/history-reads.ts` lines 56–63 decode declared fields and omit an
unrecognized annotation. The proposed excess-field override refused a valid
stored reminder. Its compiled reproduction failed before the correction.
The independent caller read the reminder after correction and observed the
annotation omitted. Malformed declared fields still fail their scoped read.

All runs supporting these verdicts ended. Independent clean clones of the
Store implementation and report head, the merged locked check, and the
separately selected eight packaged cases exited 0. Two early L2 fixture runs
held a raw inspection connection across the second schema rebuild and got
`SQLITE_LOCKED`. Closing the raw connection before each rebuild yielded
the key equality above. The final independent feature run was the eight-case
suite in `.scratch/l2/point-read-packaged.log`. Logic passes. HTTP,
rendered capture, hands-on use and end-to-end Budgets remain open.
