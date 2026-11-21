# M2-4a · Task commands and reviewed Delete

Task `e7465486-832f-4536-bda1-69ad1163f71b` on
`platform/m2-4-core-commands`. This is unit a of two. The author proof
level is **logic passes** on macOS arm64 with the pinned SQLite 3.54.1
Engine. Visual capture and Owner use remain open.

## Server handoff

Import `createTask`, `editTask`, `transitionTask`, `deleteTask`, and
`TaskAppend` from `@todo/domain`. A caller supplies a Task id and the
decoded M2-6 input. The server allocates the id for Create. It binds
authorization, actor, Profile, Generation, time, observation, and wake
to the one scoped Store Append.

```ts
const write: TaskAppend = (command) =>
  append(store, { actor, profile, generation, occurredAt, command, observe }, wake);

const result = await transitionTask(taskId, {
  from_version: visibleTask.version,
  action: "complete",
}, write);
```

The four callers forward a single typed intent. Create and Edit keep
the M2-3 field limits and Store validation. Edit, Transition, and Delete
map the wire `from_version` to the Store's `expectedVersion`. The
Task command overload returns `TaskWriteResult`. The Dependency
overload still returns its changed and unchanged results.

A `Committed` result carries the current Task, committed sequence,
and wake delivery status. A `Conflict` carries the authorized latest
Task if visible. A `Refused` result carries the durable refusal reason
and any Dependency witness. `Failed` identifies command admission,
the write, or refusal persistence. A Delete preview has `kind: "Preview"`,
`dry_run: true`, and `seq: null`. Preview refusals and Conflicts also
have `seq: null`. The server can map the Task and Delete report to
`TaskWrite`; only a durable result has a position. Configure the future
HTTP adapter to use the existing 422 `InvalidTaskInput` envelope for
ordinary Task validation and the temporary internal `invalid_args`
reason. The contract and generated document are unchanged.
[Domain exports](../../packages/domain/src/index.ts) ·
[Typed port](../../packages/domain/src/commands/task-append.ts) ·
[Store Append](../../packages/store/src/append/append.ts)

M2-4b supplies Project and Tag ids and names, external ids, initial URI
Attachments, and create-with-Dependencies. In this unit the presence of
any of those wire fields causes a durable `invalid_args` refusal,
including an explicit null or empty array. The received input is subject
to the existing History bound. No field is applied on a refused command.
Managed uploads and Series operations remain in their assigned units.

## Lifetime, Version, and source precedence

| Candidate 15 source at `d9a9ef9a` | Carried behavior |
| --- | --- |
| `commands.ts:861–890,1154–1200` | Transition and Delete start with a visible Task in the authorized Profile. A missing, deleted, or foreign target yields the scoped refusal. |
| `store/store.ts:1433–1463,1496–1513` | Complete and Cancel check Version before Status, and accept open or snoozed. A done or cancelled Task at the current Version is refused. An Occurrence with no resolved Series yields validation. Only Complete sets `completed_at`. The complete and cancel events have before, after, and `next_occurrences`. |
| `commands.ts:957–1001,1082–1099,1154–1156` | Reopen checks Version before Status, and accepts done, cancelled, or snoozed. It clears `completed_at`, keeps the Occurrence origin, and records before and after without successors. |
| `dependency-rules.ts:114–174` | Completion reports unresolved direct blockers. Reopen reports done direct dependents in id order, with follow-up advice for the first. Store passes scoped incident facts to MP-1's shared Status check while it holds the Writer. |
| `commands.ts:892–942,957–963,1124–1153` | Delete checks edge approval and a supplied fingerprint before Version. Preview implies approval and still checks a supplied fingerprint. c15 applies the preview to a fork. This implementation resolves the same report on the Writer lease without persisting an event, refusal, projection change, or wake. |
| `dependency-delete.ts:4–19`, `store/dependencies.ts:35–64,86–96` | The fingerprint is SHA-256 of the same canonical sorted JSON edge triples. It is independent of neighbor metadata or Versions. Delete increments the target and each surviving dependent once. An upstream-only blocker keeps its Version. |
| `store/store.ts:1185–1245`, `store/projection.ts:188–226` | An edge-free Delete is event v1 with before and after. Incident cleanup upgrades it to v2 and records the removed edges and affected Versions in the same event. |
| `apps/server/src/server.ts:167–195` | c15 maps a graph refusal to its witness, a Version Conflict to the latest Task, and other Task validation to the tagged InvalidTask message. L2 approved the M2-6 envelope for the eventual handler. |

A confirmed Delete recomputes current facts under the Writer. It uses
the supplied preview base Version, which is `confirm_from_version`,
and the fingerprint of the reviewed incident set. The projected Task
in the preview carries the proposed next Version. An agent may confirm
with `with_dependencies` alone, as in c15. The primary Task, removed
edges, and surviving dependents commit together with one History event
and one post-commit wake when a callback is supplied. An update that
affects zero rows rolls back the event and all projection changes.

Live witness Tasks have `version`. Stored event and witness Task
snapshots have `entity_version` and `row_version`. The existing
second refusal transaction persists real refusals after rollback.
The same task-id, Profile, and Version predicate guards every Task
projection update. Existing M2-3 Dependency order and the full Profile
load remain in place. No migration was needed.
[Transition resolver](../../packages/store/src/append/resolve-transition.ts) ·
[Delete resolver](../../packages/store/src/append/resolve-delete.ts) ·
[Facts](../../packages/store/src/append/facts.ts) ·
[c15 Dependency ADR](../adr/c15/0016-task-dependencies-form-a-dag.md) ·
[c15 Dependency replay ADR](../adr/c15/0018-dependencies-are-replayable-history.md)

## Native proof

The compiled fixture uses the four public domain callers with a typed
binding to actual Store Append. It reopens its scratch SQLite database
to read durable effects. Two same-Version proposals entered the one
Writer before the caller awaited either result. The edit committed and
the transition conflicted. A subsequent stale edit returned the same
authorized latest Task. Cross-Profile edit, transition, and Delete
refused. Tests also exercise all seven pending Create fields, the five
pending Edit fields, a seeded snoozed Task, and a seeded orphan
Occurrence.

A blocked completion and a reopen of a blocker of two done Tasks
returned exact live and historical witnesses. In the Delete case,
an unrelated edit and a neighbor title edit left the fingerprint
stable. Adding a new incident edge caused both a confirmation and
a preview with the old fingerprint to refuse. A refreshed preview
reported the updated affected Versions. Using its projected Version
in a confirmation conflicted. Using its base Version committed a
single v2 event and wake. Reopen showed the tombstone, two bumped
dependents, the unchanged blocker, and the separate Profile's edge.
An injected neighbor compare-and-swap failure preserved the earlier
event sequence, target, edge and neighbor.
[Packaged assertions](../../packages/store/test/command-runtime.test.ts) ·
[Native fixture](../../packages/store/test/fixtures/command-runtime.ts)

| Completed run | Exit | Evidence under `.scratch/` |
| --- | ---: | --- |
| Frozen offline install and baseline full compile | 0 each | `baseline-install.log`, `baseline-compile.log` |
| Five Node controls on exact §5 profile under shared lock | 0 | `controls.log`, `isolation.sb` |
| Dependency Span follow-up clean clone | 0 | `span-gate.log` |
| Seven direct native case captures | 0 each | `commands-direct.log`, `command-*.json` |
| Rule-removal native compile and 31 focused assertions | Compile 0, tests 1 each, driver 0 | `m24-mutants.mjs`, `commands-mutants.log`, `m24-mutants/*.log` |
| Full restored compile with native Engine and four fixtures | 0 each | `commands-final-build.log` |
| Packaged Task command, Append and Dependency suites | 0, 40 cases | `commands-final-packaged.log` |
| Packaged WAL storage suite | 0, 18 cases | `commands-final-storage.log` |
| Actual M2-6 wire inputs typecheck through the server binding, and strict decode of 68 captured events and 4 reply or witness bodies | 0 each | `m24-contract-handoff.ts`, `commands-handoff-final.log`, `commands-handoff-fixed.log` |
| Locked full check | 0 | `commands-final-check.log` |
| Committed clean-clone gate | Recorded against final SHA | `commands-final-gate.log` |

The full check's default Store run passed 6 cases and skipped 58
opt-in cases. The native regression runs separately passed those 58,
including 7 new command cases. The first packaged assertion run exited
1 because two asymmetric array matchers expected whole nested rows.
The first fixture typecheck exited 1 on inferred test helper types.
Both were corrected before the native regression and locked check.
The scratch handoff typecheck initially loaded two ambient Node
declaration versions. It used `skipLibCheck` on the separate scratch
configuration for its final run. The repository typecheck retains its
normal configuration. The codec run passed independently.

### Mutants

All 31 focused tests exited 1 at the literal assertion after running
the compiled fixture. The native mutant package selected one mutation
per run. The driver restored all source before the final build.

| Removed rule | Failed literal |
| --- | --- |
| Edit Version, Transition Version, Profile scope, deleted-target visibility | A stale command or a hidden Task could change. The returned outcome or reopened projection differed. |
| Create and Edit field forwarding, explicit pending-field refusal, durable refusal row | A request silently applied, returned validation in place of `invalid_args`, or lacked its rejected sequence. |
| Open Reopen refusal, terminal finish refusal, orphan Occurrence refusal, completion timestamp, lifecycle Version increment | A refused transition applied, its timestamp differed, or the new Version failed to advance. |
| Blocked completion, reopening a blocker of a done Task, stored blockers and done dependents | A protected transition applied, or the legacy nested witness fields differed. |
| Delete approval, fingerprint, and Version | The stale or unapproved request returned the wrong result or applied before confirmation. |
| Preview commit guard, preview refusal persistence guard, preview confirmation base Version | Preview changed storage or returned a committed position, or returned the projected Version for confirmation. |
| Edge and neighbor projection, neighbor update rollback guard, Delete wake | A stale edge or Version remained, the faulted Delete committed, or the committed wake was missing. |
| Delete v1 and v2 event selection, Transition graph Span, Delete graph Span | A stored event carried the wrong version, or the observer omitted an expected graph Span. |

## Spans and Budgets

Transition measures its scoped reads, TaskGraph construction, and Status
decision when completing or reopening. Delete measures incident facts,
fingerprint, and approval. Both reuse the `graph` Span with
`{ operation: "tasks.write", statement: "store.graph" }`. Append
delivers those samples after leaving the Writer. Its domain, projection,
and WAL observations continue to describe the surrounding phases.
Cancel has no required graph decision. A preview has no projection
phase.

The direct capture in `commands-direct.log` was at
`2026-11-21T10:25:32Z`, with load averages 3.09, 3.51, and 3.40.
The strictly decoded graph durations were 0.1190 ms for blocked
completion, 0.1182 ms for refused Reopen, and 0.0751 ms for the confirmed
Delete review. They are individual phase diagnostics. No new
Interaction category or Budget row was needed.

| Existing Budget row | Endpoint | Median | p99 |
| --- | --- | ---: | ---: |
| I11 `quickAdd`, `sheetAdd` | rendered result | 20 ms | 300 ms |
| I12 `save`, `saveDates`, `taskTransition`, `complete`, `cancel`, `reopen` | rendered result | 20 ms | 300 ms |
| I14 `delete`, `reviewDelete` | rendered result | 20 ms | 300 ms |
| I16 `openLatest`, `retryAction` | rendered result | 20 ms | 300 ms |
| C03 `add`, `edit`, `done`, `cancel`, `reopen`, `rm` | stdout drain | 20 ms | 300 ms |

End-to-end Budget attainment, HTTP assembly, replay, and the compiled
public Oracle remain open. [Interaction inventory](../../packages/profiler/src/interaction-categories.ts)

## Changes and review

The Domain additions are `commands/create-task.ts`,
`commands/edit-task.ts`, `commands/transition-task.ts`,
`commands/delete-task.ts`, and `commands/task-append.ts`, with their
exports in `src/index.ts`. The Domain has zero Node, engine, or Store
imports. Store owns the scoped read, mutation facts, guarded projection
writes, and wake. The longest production file in the change is Append
at 365 lines. The 759-line literal test file exercises the public
command result, reopened SQL projection and History in one suite.
No dependencies or CLI friction entries changed.

The author structure trace followed Create and a confirmed Delete from
the exported callers through the same Writer and into persisted facts.
The native scenario used the preview report to confirm, recovered from
a changed fingerprint, and observed the accepted wake and durable
refusal. The exported binding has one command per intent and stable
M2-6-compatible inputs. The typed port can accept the remaining
Create and Edit policy without changing its binding or event positions.
The L2 review below covers this command slice. M2-4 remains open for
the Create and Edit fields listed above.

## L2 review

**Server-core structure — PASS.** Each domain caller sends one typed
intent to the injected Append capability. Store owns the scoped
incident-edge reads, the Version check, the committed facts, the
projection update and the wake. The two indexed edge directions and a
point lookup per distinct neighbor supply the facts for lifecycle and
Delete. MP-1 owns the Status witnesses. The 759-line test file checks
the seven public command scenarios against reopened database state.

**Post-implementation review — PASS for unit a.** An independent
compiled caller created two Tasks, added a Dependency and received
the blocker witness on attempted completion. A Delete preview left
the position and wake count unchanged. Between preview and confirmation
the caller edited the surviving dependent. The same reviewed edge
fingerprint still confirmed the Delete. The committed event advanced the
survivor from its actual Version 3 to 4, and completion at 4 then
succeeded. On reopen, the contract decoder read eight History rows,
including the refusal, the v2 Delete and the final completion. Seven
commits produced seven wakes.

No L2 defect required a fix round. The principal remaining limit is
the explicitly refused Create and Edit field set. M2-4b owns its full
behavior before the HTTP routes ship. All runs behind these verdicts
ended. The independent clean clone of author head
`c22068547fc980b931dd7c50b8ca4a5109c0e151`, merged locked check and
native caller each exited 0. The last run was the separately selected
packaged command suite, which passed all seven cases. Evidence is in
`.scratch/l2/gate-commands-worker.log`, `.scratch/l2/core-commands-locked.log`,
`.scratch/l2/core-commands-consumer.log` and
`.scratch/l2/core-commands-integrated.log`. The proof level is
**logic passes**. Owner use, rendered behavior, transport Parity and
end-to-end Budgets remain open.
