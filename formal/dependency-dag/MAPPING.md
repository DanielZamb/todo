# Dependency DAG Safety Mapping (`DependencyDag.tla`)

This document maps `formal/dependency-dag/DependencyDag.tla` to the rewrite domain graph engine (`packages/domain/src/graph/`) and store write boundary (`packages/store/src/append/`, `packages/store/src/projection/`) per `ADR-0021` and `ADR-0026`.

## Code Anchors

| File | Symbol | Role |
| --- | --- | --- |
| `packages/domain/src/graph/dependency-policy.ts` | `export function dependencyCycleRefusal(` | Shortest-path cycle detection returning closed loop witness (`dependency_cycle`) |
| `packages/domain/src/graph/dependency-policy.ts` | `export function dependencyLimitRefusal(` | Enforces direct-blocker upper bound (`const limit = 13`, `too_many_dependencies`) |
| `packages/domain/src/graph/dependency-policy.ts` | `const limit = 13;` | Literal maximum direct blocker limit (`13`) per dependent Task |
| `packages/domain/src/graph/dependency-policy.ts` | `export function checkDependencyChange(` | Same-profile check, idempotent `unchanged` short-circuit, cycle check, limit check, and done-blocker check |
| `packages/domain/src/graph/dependency-policy.ts` | `if ((action === "add") === exists) return { kind: "unchanged", warnings: [] };` | Idempotent `unchanged` short-circuit returned before CAS or degree limit |
| `packages/domain/src/graph/status.ts` | `export const unresolved = (task: Task) =>` | Defines unresolved statuses (`open` and `snoozed`) |
| `packages/domain/src/graph/status.ts` | `export function checkDoneBlockers(` | Refuses (`blocked`) when a `done` Task has any `open` or `snoozed` direct blocker |
| `packages/domain/src/graph/status.ts` | `export function checkReopenedDependents(` | Refuses (`blocks_done_task`) when reopening a closed Task that blocks any `done` dependent |
| `packages/domain/src/graph/status.ts` | `export function checkTaskStatusChange(` | Combines `checkDoneBlockers` and `checkReopenedDependents` on status changes |
| `packages/domain/src/graph/traversal.ts` | `export function shortestPath(` | BFS shortest path over code-unit-sorted upstream neighbors |
| `packages/domain/src/graph/traversal.ts` | `export function closedCycle(upstreamPath: Path): TaskId[] {` | Reverses upstream path into blocker->dependent direction, rotates to minimum Task id, and closes loop |
| `packages/domain/src/graph/traversal.ts` | `export function walk(start: TaskId, adjacent: Adjacent): Set<TaskId> {` | Reachability traversal helper |
| `packages/domain/src/graph/task-graph.ts` | `export class TaskGraph {` | Immutable per-Profile visible Task & Dependency graph index |
| `packages/domain/src/graph/task-graph.ts` | `static from(input: GraphFacts): TaskGraph {` | Rejects committed graphs containing a cycle via `dependencyOrder` |
| `packages/domain/src/graph/task-graph.ts` | `changeDependency(intent: DependencyIntent): DependencyChange {` | Evaluates `checkDependencyChange` and returns updated immutable graph |
| `packages/domain/src/graph/task-graph.ts` | `withoutTask(id: TaskId): TaskGraph {` | Strips deleted/hidden Task and all its incident edges |
| `packages/domain/src/graph/dependency.ts` | `export type DependencyRefusal =` | Union of dependency refusals (`dependency_profile_mismatch`, `dependency_cycle`, `too_many_dependencies`, `blocked`) |
| `packages/domain/src/graph/dependency.ts` | `export type TaskStatusRefusal =` | Union of status refusals (`blocked`, `blocks_done_task`) |
| `packages/store/src/append/resolve-dependency.ts` | `export function resolveDependency(` | Loads upstream/direct subgraph, checks `unchanged` BEFORE `expectedVersion` CAS (`before.version !== command.expectedVersion`), then checks `refused` |
| `packages/store/src/append/resolve-dependency.ts` | `if (decision.kind === "unchanged")` | Short-circuits idempotent add/remove with `seq: null` before CAS |
| `packages/store/src/append/resolve-dependency.ts` | `if (before.version !== command.expectedVersion)` | Per-Task Version CAS check on dependent Task |
| `packages/store/src/append/resolve-transition.ts` | `export function resolveTransition(` | Evaluates `complete`, `cancel`, `reopen`, `SkipOccurrence`; skips graph status check on `cancel` |
| `packages/store/src/append/resolve-transition.ts` | `if (action !== "cancel") {` | Runs `checkTaskStatusChange` only when `action !== "cancel"` (`complete` or `reopen`) |
| `packages/store/src/append/resolve-transition.ts` | `return checkTaskStatusChange(graph, task);` | Invokes domain status safety checks on neighborhood subgraph |
| `packages/store/src/append/resolve-delete.ts` | `function dependencyFingerprint(edges: readonly DependencyEdge[]) {` | SHA-256 fingerprint over sorted incident edges for preview confirmation |
| `packages/store/src/append/resolve-delete.ts` | `export function resolveDelete(` | Enforces incident-edge fingerprint and `--with-dependencies` check before CAS, and computes `incidentRemoval` |
| `packages/store/src/append/resolve-delete.ts` | `if (before.version !== expectedVersion)` | Per-Task Version CAS check on deleted Task |
| `packages/store/src/append/incident-removal.ts` | `export function incidentRemoval(` | Collects all incident edges for removal and bumps versions only on direct dependents (`blocker_id === task.id`) |
| `packages/store/src/append/move.ts` | `export function commitMove(` | Atomically removes incident dependencies, bumps dependent versions, and moves Task across Profiles |
| `packages/store/src/projection/dependencies.ts` | `export function readIncidentDependencies(` | Reads both outgoing and incoming `task_dependencies` rows for a Task |
| `packages/store/src/projection/dependencies.ts` | `export function projectDependency(` | Inserts or deletes one row in `task_dependencies` inside the write transaction |
| `packages/store/src/projection/upstream-graph.ts` | `export function upstreamSubgraphSql(seedCount: number): string {` | Recursive CTE loading visible upstream Tasks and edges within one Profile |
| `packages/store/src/projection/upstream-graph.ts` | `export function readUpstreamSubgraph(` | Loads minimal upstream subgraph for `AddDependency` cycle/limit/status checks |
| `packages/store/src/projection/upstream-graph.ts` | `export function readDirectDependencySubgraph(` | Loads minimal endpoint subgraph for `RemoveDependency` |
| `packages/store/src/projection/task-neighborhood.ts` | `export function readTaskNeighborhood(reader: ReadLease, task: Task) {` | Loads direct blockers, direct dependents, and visible incident edges for transition & delete checks |

## State Variable Mapping

| TLA+ Variable | Source Representation |
| --- | --- |
| `edges` | Committed rows in `task_dependencies` (`Edge(dep, blk) == <<dep, blk>>` for `(dependent_id, blocker_id)`) |
| `tasks[t]` | Committed row in `tasks` (`status` in `{open, snoozed, done, cancelled}`, `alive` (`deleted_at === null`), `profile`) |
| `versions[t]` | Per-Task monotonic `version` column in `tasks` |
| `lock` | Exclusive Writer lock (`withWriter` + SQLite `BEGIN IMMEDIATE`) |
| `txEdges`, `txTasks`, `txVersions` | Consistent subgraph read (`readUpstreamSubgraph`, `readDirectDependencySubgraph`, `readTaskNeighborhood`) inside Tx 1 |
| `history` | Committed events in `op_log` (`DependencyAdded`, `DependencyRemoved`, `TaskCompleted`, `TaskCancelled`, `TaskReopened`, `TaskDeleted`, `TaskMovedOut`/`TaskMovedIn`) |
| `rejected` | Refused attempts recorded in `op_log` (`TaskAttemptRejected` with `reason` and cycle witness) |

## Rewrite Semantics Modeled

1. **Same-profile & visibility guard**: Both endpoints must be visible (`alive = TRUE`) in the target Profile (`dependency_profile_mismatch`), enforced by `TaskGraph.proposed` + `checkDependencyChange` and SQLite foreign keys `(dependent_id, profile_id)` / `(blocker_id, profile_id)`.
2. **Idempotent `unchanged` before CAS/limit**: `resolveDependency` checks `decision.kind === "unchanged"` (lines 120–128) BEFORE checking `before.version !== command.expectedVersion` (line 132), returning `Unchanged` with `seq: null` and zero version bump.
3. **Cycle detection & closed witness**: `dependencyCycleRefusal` finds `shortestPath(blocker_id, dependent_id, upstream)` and formats `closedCycle(cycle)` (blocker-to-dependent direction rotated to minimum Task id, closed at start = end). Self-loops (`dep = blk`) produce `[t, t]`.
4. **Degree limit (`limit = 13`)**: `dependencyLimitRefusal` allows up to 13 direct blockers (`boundary13` passes) and refuses the 14th (`too_many_dependencies`, `boundary14`).
5. **Done-blocker & reopen rules (`status.ts`, `resolve-transition.ts`)**:
   - `complete` runs `checkTaskStatusChange` (`checkDoneBlockers` refuses `blocked` if any direct blocker is `open` or `snoozed`; `done` and `cancelled` blockers are allowed).
   - `cancel` skips `checkTaskStatusChange` (`resolve-transition.ts:149`: cancelling a Task never triggers `blocked` or `blocks_done_task`).
   - `reopen` runs `checkTaskStatusChange` (`checkReopenedDependents` refuses `blocks_done_task` when transitioning a `done` or `cancelled` Task to `open` if any direct dependent is `done`).
   - `AddDependency` runs `checkDoneBlockers` on the dependent Task (`dependency-policy.ts:77-82`): adding an unresolved (`open`/`snoozed`) blocker to a `done` Task is refused (`blocked`).
6. **Atomic delete & move (`resolve-delete.ts`, `incident-removal.ts`, `move.ts`)**:
   - `resolveDelete` checks `dependency_fingerprint` and `--with-dependencies` BEFORE CAS (`resolve-delete.ts:107-137`).
   - Accepted delete/move atomically removes ALL incident edges (both where the Task is `dependent_id` and where it is `blocker_id`), bumps versions on `{target} \cup directDependents`, and commits Task + edges + `op_log` in one transaction.

## Invariants Proven

| Invariant | Guarantee |
| --- | --- |
| `TypeOK` | All graph, Task, version, lock, and witness variables stay within declared finite domains |
| `Acyclic` | Committed `edges` contains no directed cycle (`DAG(edges)`) |
| `NoDanglingEdges` | Every committed edge connects two visible (`alive = TRUE`) Tasks |
| `SameProfileEdges` | Every committed edge connects two Tasks in the same Profile |
| `DegreeBound` | No Task ever has more than `Limit` (`13`) direct blockers |
| `DoneBlockerSafety` | No `done` Task directly depends on an unresolved (`open` or `snoozed`) Task |
| `CycleWitnessSound` | Every `dependency_cycle` rejection records a valid simple closed cycle in `candidateEdges` containing `(blocker, dependent)` rotated to minimum Task id |
| `DeleteAtomicity` | Every committed delete atomically removes `Incident(preEdges, target)`, leaves `target` deleted with zero incident edges, bumps `{target} \cup Dependents(removed, target)` by `+1`, and never exposes a split half-delete state |

## Sensitivity Mutants

| Config | Scenario | Mutation | Expected Violated Invariant |
| --- | --- | --- | --- |
| `configs/mutant-no-cycle-check.cfg` | `concurrent-add` | `no_cycle_check` (skips cycle detection) | `Acyclic` |
| `configs/mutant-no-lock.cfg` | `concurrent-add` | `no_lock` (concurrent writers without `withWriter`) | `Acyclic` |
| `configs/mutant-reopen-unchecked.cfg` | `reopen` | `reopen_unchecked` (skips `checkReopenedDependents`) | `DoneBlockerSafety` |
| `configs/mutant-split-delete.cfg` | `delete-with-deps` | `split_delete` (marks Task deleted before edge/neighbor update) | `NoDanglingEdges` / `DeleteAtomicity` |
| `configs/mutant-cross-profile.cfg` | `self-and-profiles` | `cross_profile` (skips same-Profile check) | `SameProfileEdges` |
| `configs/mutant-limit-off-by-one.cfg` | `boundary14` | `limit_off_by_one` (`Limit + 1 = 14` allowed) | `DegreeBound` |
| `configs/mutant-bad-witness.cfg` | `transitive-cycle` | `bad_witness` (malformed cycle path) | `CycleWitnessSound` |

## Modeling Scope & Abstraction Boundaries

- Finite task universes (`N = 3` for concurrency/cycle/reopen/delete/move scenarios; `N = 15` for degree boundary 13/14 checks) and 1–2 concurrent writers (`Writers`).
- Covers single-Task `AddDependency`, `RemoveDependency`, `TransitionTask` (`complete`, `cancel`, `reopen`), `DeleteTask`, and `commitMove`; multi-item `appendDependencyBatch` / `appendImport` / `appendRevert` batch loops compose these same per-command checks under `withWriter`.
- Assumes SQLite schema triggers and foreign keys hold under `withWriter` (`BEGIN IMMEDIATE`), and abstracts UUID/timestamp generation to deterministic step ordering.
