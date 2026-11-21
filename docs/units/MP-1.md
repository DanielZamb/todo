# MP-1 Graph

Task `73ceb5ec-cc38-4367-918c-9909a48c9c09`. The graph implementation and tests are on `platform/mp-1-graph` at `6260a93cfc755274630cdf8f9e6467ecd691b39f`. The author clean clone passed on tree `193d7cf8f091fc2f479a85c17e881c69a69e7adc`. [ADR-0021](../adr/0021-graph-primitive.md)

## Caller contract

`TaskGraph.from({ profile_id, tasks, edges })` indexes committed facts for one Profile. It excludes deleted and foreign Tasks and edges whose endpoints are absent from the visible index. It rejects duplicate visible Task ids and cyclic committed input. Duplicate edge rows index as one Dependency. Use `task`, `tasks`, `blockers`, `dependents`, and `edges` to read the facts.

If B depends on A, pass `dependent_id: B` and `blocker_id: A`. A Dependency points from A to B in cycle and redundant-path witnesses.

```ts
import { TaskGraph } from "@todo/domain";

const graph = TaskGraph.from({ profile_id, tasks, edges });
const decision = graph.checkDependencyChange({
	action: "add",
	dependent_id: taskB.id,
	blocker_id: taskA.id,
});
```

| Decision kind | Result |
| --- | --- |
| `added`, `removed` | Resolved `DependencyEdge` and warnings. |
| `unchanged` | Empty warnings. An existing add or an absent remove takes this branch after both exact endpoints pass visibility. |
| `refused` | Original c15 witness code, details, and exit code 2. The timestamp comes from the caller. |

M2-3b supplies the current authorized Tasks and edges from the Writer transaction. Endpoint visibility, the dependent's complete direct blocker set, and paths between the endpoints all affect the decision. The caller checks validated input, Generation, and authorization first. It handles `unchanged` before the per-Task Version check for a real change, then constructs the event and commits under the Writer. `checkTaskStatusChange(graph, task)` checks a single proposed Status against that graph and returns the `blocked` or `blocks_done_task` witness when applicable. [ADR-0019](../adr/0019-per-task-version-cas.md)

`changeDependency(intent)` calls the same check and returns a graph on added, removed, or unchanged. To try another edge, use the returned graph so the new check sees the earlier change. `withTask(task)` applies a committed Task fact, including Status changes. `withoutTask(id)` removes both directions of incident edges. An edge update replaces the two affected adjacency lists. A Task update shares the adjacency maps unless it removes a visible Task. Queries read the resulting facts and compute derived values on demand.

| Query | Result |
| --- | --- |
| `dependencyOrder(graph, remaining?)` | Kahn order across the Profile. Eligible Tasks tie by priority, due value with missing last, creation time, and id. The optional Energy map puts remaining Energy ahead of those ties. |
| `reachable(graph, id, direction)` | Structural reachability, excluding the starting Task. Both directions include paths through closed Tasks. |
| `dependencyState(graph, id)` | Ready or Blocked for open and snoozed Tasks, from their direct blockers. Closed and absent Tasks are neither. |
| `remainingEnergy(graph, id)` | Known Energy and unweighted count across the unresolved root and its distinct unresolved ancestors. Closed Tasks cut the traversal. |
| `lightestNext(graph, id)` | Ready Tasks in that remaining set, by Energy with missing last, then by Dependency order. |
| `criticalPath(graph)` | One unresolved chain from blocker to dependent with the highest known Energy sum. Missing Energy contributes zero and increments `unweighted`. On equal totals the earlier terminal Task wins. Equal paths into one Task use the earlier immediate blocker in Dependency order, recursively. All missing Energy can yield a one-Task chain. An empty chain means the Profile has no unresolved Tasks. |

Cycle witnesses use c15's upstream breadth-first traversal across all Statuses. Paths reverse into the blocker-to-dependent direction, rotate to the lowest id, and repeat the start. A redundant direct edge is kept with its implying-path warning. Eight direct Dependencies yield no count advice, nine through thirteen yield `many_dependencies`, and fourteen yields `too_many_dependencies` and exit 2. The advice uses the L3-approved wording about intermediate Tasks. Critical path is a new capability under ADR-0021. Its CLI and Electron entry points belong to later units.

## Proof

All runs listed here ended. Long runs used bounded process groups and reported no survivors. Evidence paths are relative to the author's worktree.

| Run | Exit | Evidence |
| --- | --- | --- |
| Frozen offline install and full baseline compile, including the native Engine sidecar | 0 each | `.scratch/baseline.log` |
| Five isolation controls with Node before launching the native consumer | 0 | `.scratch/controls.log` and `.scratch/isolation.sb` |
| Browser-target bundle and its independent Node run | 0 each | `.scratch/consumer.log` |
| Native pure consumer compile and isolated runtime | 0 each | `.scratch/consumer.log` |
| Candidate 15 pure source differential | 0 | `.scratch/differential.log` |
| 72 focused rule mutants | 1 each as expected, driver 0 | `.scratch/mutants-corrected.log` and `.scratch/mutants/*.log` |
| Restored locked `pnpm check` | 0 | `.scratch/check-production.log` |
| Author production clean clone | 0 | `.scratch/gate-production.log` |

The controls used the shared sandbox-controls lock. Node owned both listeners, including port 14310. The outside connection to that port succeeded. The same connection and the external address returned `EPERM` inside. The ephemeral loopback port connected and the real home read returned `EPERM`. A child repeated all four inside results. The production baseline binaries were built and removed without launching them.

The compiled consumer executed one literal graph case. The browser bundle repeated it. The consumer proposed an edge, applied it, read the graph, refused an opposing edge, and removed an incident Task. The diamond returned D Remaining energy `{energy: 10, unweighted: 0}`, lightest next `["A"]`, and critical path A, C, D with `{energy: 8, unweighted: 0}`. These two launches are separate from the default skipped packaged tests. The locked check and author clean clone each ran 70 domain tests, including 18 graph cases. They also recorded 17 skipped profiler cases, 18 skipped store cases, and 7 skipped server cases.

The differential loaded candidate 15's graph functions at `d9a9ef9a8f7f1c49ba309025d33016471389669f`. It compared 69 graphs, 832 per-Task query sets, 8,824 prospective additions, and 3,328 Status checks. It exercised both Dependency orders, Ready and Blocked, reachability, Remaining energy, lightest next, and the edge and Status witnesses. The only projected fields were the caller timestamp `$.generated_at`, the approved advice `$.message` on `too_many_dependencies`, and `$[*].message` on `many_dependencies`. It checked both advice suffixes before projecting those messages. This source differential covers domain behavior. The compiled public Scenario and the Ledger remain for their owning units.

Mutants covered endpoint scope and exact ids, unchanged operations, the shared check, the cycle algorithm and witness, redundant paths, both count thresholds, and completion and Reopen witnesses. Query mutants covered structural reachability, Ready and Blocked, distinct Energy and closed cuts, order ties, and critical path selection and accounting. Incremental mutants removed updates to the Task index and to each direction of adjacency. One initial scope mutant hit a setup cycle before its assertion. The first driver run exited 1 with 71 valid red cases. The revised fixture used a foreign edge that would leave the graph acyclic. The full rerun reached all 72 focused assertions, exited 0, and restored the sources. This took one proof-only fix round. An earlier test edit had a missing parenthesis. The formatter, typecheck and test commands each exited 1 on that edit and 0 after the syntax fix.

## Spans and Budgets

The consumer used the existing profiler `graph` Span at the pure call boundaries. Each runtime decoded three samples. The accepted and refused checks recorded `tasks.write` operations and the query recorded `graph`. The graph code reads no clock and emits no metrics. The recorded samples show those boundaries were observed. An end-to-end Budget result requires the consuming interaction.

| Consuming Interaction | Existing Budget rows |
| --- | --- |
| Read graph and derived Task results | I23 `showDependencyDiagram`, I05 `order` and `applyFilters`, C02 `graph` and `list` |
| Add or remove Dependencies | I21 `toggleDependency`, I22 `applyDependencyBatch`, C04 `depend`, `undepend`, and `batch-depend` |
| Complete, cancel, or reopen with Dependency checks | I12 `complete`, `cancel`, and `reopen`, C03 `done`, `cancel`, and `reopen` |

All referenced rows have a 20 ms median and 300 ms p99 Budget. There is no new Interaction here. The later critical path entry points own their Interaction instrumentation and Budget coverage. [Profiler Budget definitions](../../packages/profiler/src/budget.ts)

## Files and review

| Files | Responsibility |
| --- | --- |
| `packages/domain/src/index.ts`, `graph/dependency.ts` | Public exports, edge schema, intent, decision, and witnesses. |
| `packages/domain/src/graph/task-graph.ts` | Committed graph and incremental updates. |
| `packages/domain/src/graph/dependency-policy.ts`, `status.ts`, `traversal.ts` | Dependency decisions, lifecycle witnesses, and graph walks. |
| `packages/domain/src/graph/dependency-order.ts`, `queries.ts`, `critical-path.ts` | Dependency order, derived reads, and maximum-Energy chain. |
| `packages/domain/test/graph/` | Public API fixtures and assertions. |

Author structure review found one owner for edge policy and one for the direct blocker refusal on done Tasks. Index updates and queries have separate modules. The largest graph source is 196 lines. The domain has no runtime dependency changes, added Task fields, or IO imports.

Author post-implementation review found the MP-1 scope complete. The compiled consumer exercised usability, including recovery via the unchanged result and an actionable cycle witness. The interface follows the Task facts and Dependency direction. The core is simple to call, sound on the tested cases, instructive through its decision variants, and composable for transaction-local rechecks and incremental derivation. The latter two integrations need their own runs. L2 review is pending.

Proof level shown is **logic passes**. Visual capture, owner use, compiled public-surface Parity, real Interaction Budgets, and the physical opposing-edge CAS remain unproven by MP-1. M2-3b owns the Writer test. No Todo CLI friction entries were added. There was no owner CLI use, install, signing, push, or Task closure.

## L2 review

**Server-core structure.** Pass. The Profile index owns visible facts and adjacency lists. Both prospective checks and immutable updates use the same edge decision. The query functions and proposed Status checks take that index as input. None of these modules acquires a Writer, admits a credential or assigns a Version. M2-3b can recheck an edge using its transaction's current facts.

**Post-implementation review.** Pass for the graph unit. A caller using only the domain package built a diamond, proposed four Dependencies, checked its critical path, attempted a cycle and checked completion. Remaining Energy counted 8 with one unweighted Task. The winning chain, draft then review, had Energy 6. The opposing proposal returned the closed path art, publish, draft, art. The completion refusal named both unresolved blockers. Removing draft cleared its incident edges in the new graph and preserved the old graph. Visibility preceded the no-op decision for a removed endpoint. These outcomes establish completion and usability for the caller and support the documented update and query model.

The independent clean clone on `06c65a3c186b5283dbc8357ea1f22bf9f01bd43f`, the independent Bun caller under the proven profile, and the locked integration check all exited 0. All three runs ended. The last was the locked check. Local evidence is in `.scratch/l2/gate-graph-worker.log`, `.scratch/l2/graph-consumer.log` and `.scratch/l2/graph-locked.log`. Review found no implementation defect. The source differential, physical transaction proof and public-surface Parity have separate scopes as described above.
