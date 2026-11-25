# Append CAS and Atomic Commit Mapping (`AppendCAS.tla`)

This document maps `formal/append-cas/AppendCAS.tla` to the rewrite implementation in `packages/store` (`ADR-0004`, `ADR-0018`, `ADR-0019`, `ADR-0026`).

## Code Anchors

| File | Symbol | Role |
| --- | --- | --- |
| `packages/store/src/sqlite/transactions.ts` | `export interface WriteLease extends ReadLease` | Exclusive SQLite write capability passed inside `inTransaction` |
| `packages/store/src/sqlite/transactions.ts` | `export function requireSynchronous<A>(value: A): A` | Enforces synchronous transaction body so no async await interleaves under the lock |
| `packages/store/src/sqlite/transactions.ts` | `db.exec(mode === "write" ? "BEGIN IMMEDIATE" : "BEGIN DEFERRED")` | Acquires SQLite write lock before reading state in write transactions |
| `packages/store/src/sqlite/store.ts` | `export function withWriter<A>(store: Store, write: SyncBody<WriteLease, A>): A` | Single-writer serialization gate for `store/append` |
| `packages/store/src/sqlite/store.ts` | `if (writerLeased) throw new Error("SQLite Writer is already leased")` | In-process mutex check inside `serialize("write", ...)` |
| `packages/store/src/sqlite/store.ts` | `export function withPurgeWriter<A>(` | Exclusive writer reservation for Purge generation bumps |
| `packages/store/src/sqlite/store.ts` | `export function withRestoreWriter<A>(` | Exclusive writer reservation for Restore content replacement & generation bumps |
| `packages/store/src/sqlite/generation.ts` | `export function generationOf(reader: ReadLease)` | Reads authoritative `store_state.generation` inside the active lease |
| `packages/store/src/append/append.ts` | `async function commitTask(` | Two-transaction boundary: Tx 1 (`withWriter`) apply/throw, Tx 2 (`withWriter`) refusal persistence |
| `packages/store/src/append/append.ts` | `if (generationOf(writer) !== cause.generation)` | Rejects Tx 2 refusal persistence if database generation changed between Tx 1 and Tx 2 |
| `packages/store/src/append/append.ts` | `export function applyTaskCommand(` | Synchronous Tx 1 decision & atomic record + projection pipeline |
| `packages/store/src/append/append.ts` | `const preview = command.kind === "DeleteTask" && command.dry_run === true;` | Dry-run delete preview returns `Preview`/`Conflict`/`Refused` with `seq: null` without writing `op_log` |
| `packages/store/src/append/append.ts` | `if (!applied) throw refuse("conflict");` | Forces Tx 1 rollback on duplicate-insert projection conflict |
| `packages/store/src/append/log.ts` | `export function record(` | Inserts committed or rejected row into append-only `op_log` and returns `seq` |
| `packages/store/src/append/task-version.ts` | `export function advanceTask(task: Task, occurredAt: Instant): Task` | Monotonic per-task `version + 1` transition |
| `packages/store/src/append/resolve.ts` | `export function resolveTask(` | Resolves `CreateTask`/`EditTask`/Series commands; skips version CAS on create, checks `taskIdInUse` and `before.version !== target.value.expectedVersion` |
| `packages/store/src/append/resolve-dependency.ts` | `export function resolveDependency(` | Enforces `before.version !== command.expectedVersion` CAS check on dependency updates |
| `packages/store/src/append/resolve-transition.ts` | `export function resolveTransition(` | Enforces `before.version !== expectedVersion` CAS check on task status transitions |
| `packages/store/src/append/resolve-delete.ts` | `export function resolveDelete(` | Enforces `before.version !== expectedVersion` CAS check and returns `Preview` (`seq: null`) when `dry_run` is true |
| `packages/store/src/append/rejection.ts` | `export class Refusal extends Error` | Carries captured `generation`, `reason`, `fromVersion`, and `TaskAttemptRejected` from Tx 1 rollback to Tx 2 |
| `packages/store/src/projection/tasks.ts` | `export function insertTask(writer: WriteLease, task: Task)` | Idempotent task projection insert (`ON CONFLICT(id) DO NOTHING`) |
| `packages/store/src/projection/tasks.ts` | `export function updateTask(writer: WriteLease, before: Task, after: Task)` | Projection-layer CAS guard (`WHERE id = ? AND profile_id = ? AND version = ?`) |

## State Variable Mapping

| TLA+ Variable | Source Representation |
| --- | --- |
| `dbTasks[t]` | Committed row in `tasks` projection (`exists`, `version`, `content`, `deleted` corresponding to `deleted_at !== null`) |
| `dbOpLog` | Committed sequence of rows in `op_log` (`seq = 1..Len(dbOpLog)`) |
| `dbGen` | `store_state.generation` read by `generationOf(writer)` |
| `writerLock` | `writerLeased` in `store.ts:serialize("write", ...)` plus SQLite `BEGIN IMMEDIATE` in `transactions.ts` |
| `cmd[w]` | `AppendInput` (`command`, `expectedVersion`, `generation` captured at caller read view, authorization check) |
| `txTasks[w]`, `txGen[w]` | Snapshot read inside Tx 1 `withWriter` (`BEGIN IMMEDIATE` + `requireSynchronous`) |
| `pendingTask[w]`, `pendingEntry[w]` | Uncommitted SQLite writes inside Tx 1 between `record()` / `insertTask()` / `updateTask()` and `COMMIT` |
| `refusal[w]` | `Refusal` instance thrown out of Tx 1 (`append.ts:494`) and caught by `commitTask` (`append.ts:309`) |
| `result[w]` | Return value of `append`/`commitTask` (`Committed`, `Conflict`, `Refused`, `Preview`, `Failed`) |

## Action Mapping

| TLA+ Action | Source Behavior |
| --- | --- |
| `Propose(w)` | Caller constructs command with view `expectedVersion` (`0` for `CreateTask` / `CreateSeries`) and `callerGen = dbGen` |
| `BumpGeneration` | Exclusive `withPurgeWriter` (`appendPurge`) or `withRestoreWriter` (`replaceContent`) incrementing `store_state.generation` |
| `Tx1Begin(w)` | First `withWriter(store, ...)` call in `commitTask` (`append.ts:290`) executing `serialize` + `BEGIN IMMEDIATE` |
| `Tx1Resolve(w)` | `applyTaskCommand` checks `stale` (`generation !== currentGeneration`), `activeProfile === null`, and command resolver (`resolveTask` / `resolveDependency` / `resolveTransition` / `resolveDelete`); handles `dry_run` preview without logging or throws `Refusal` (rolling back Tx 1) |
| `Tx1Record(w)` | `record(writer, actor, { outcome: "committed", ... })` inside Tx 1 (`append.ts:506`) |
| `Tx1Project(w)` | `insertTask` / `updateTask` / series & dependency projections inside Tx 1 (`append.ts:513-550`) |
| `Tx1Commit(w)` | `inTransaction` executes `COMMIT` (`transactions.ts:112`), atomically committing `op_log` and `tasks` |
| `Tx2Begin(w)` | Catch block in `commitTask` (`append.ts:312-316`) re-acquires `withWriter` and verifies `generationOf(writer) === cause.generation` |
| `Tx2Commit(w)` | `record(writer, access.actor, { outcome: "rejected", refusal: cause })` (`append.ts:317-346`) followed by `COMMIT` |
| `Crash(w)` | Exception / process crash inside Tx 1 or Tx 2 (`transactions.ts:114-126` `ROLLBACK`), leaving `dbTasks` and `dbOpLog` intact |

## Invariants Proven

| Invariant | Guarantee |
| --- | --- |
| `TypeOK` | All model state variables remain well-typed within finite bounds |
| `AtomicCommitAndProjection` | `dbTasks` is always identical to replaying committed entries of `dbOpLog`, and every `committed` result references a matching `op_log` row |
| `VersionMonotonicityAndCAS` | Every committed `create` initializes `version = 1` on an unused id; every committed mutation/delete matches the exact prior version (`expectedVersion = fromVersion = prev.version`) and advances `toVersion = prev.version + 1` on a live task |
| `NoPartialWriteOnRefusalOrCrash` | Any in-flight writer before `COMMIT`, or any writer ending in `crashed`, `refused`, `conflict`, `preview`, or `failed_refusal`, never leaves a committed row in `dbOpLog` |
| `GenerationSafety` | Every committed row ran at `callerGen = txGen = recordedGen <= dbGen`; every rejected row ran at `recordedGen = txGen`; `stale_generation` refusals imply `callerGen # txGen` |
| `RefusalAuditCompleteness` | `DeleteTask` `dry_run` previews and failed Tx 2 generation checks write zero `op_log` rows and return `seq: 0` (`null`); non-preview `conflict` / `refused` results return a `seq` pointing to a `rejected` row with `to_version = null` and matching reason |

## Sensitivity Mutants

| Config | Broken Guard | Expected Violated Invariant |
| --- | --- | --- |
| `configs/mutant-no-cas.cfg` | `CheckCAS = FALSE` (`before.version !== expectedVersion` skipped) | `VersionMonotonicityAndCAS` |
| `configs/mutant-no-lock.cfg` | `UseWriterLock = FALSE` (`withWriter` / `BEGIN IMMEDIATE` bypassed) | `VersionMonotonicityAndCAS` |
| `configs/mutant-split-tx.cfg` | `AtomicWriteTx = FALSE` (`record` commits before projection/task update) | `AtomicCommitAndProjection` / `NoPartialWriteOnRefusalOrCrash` |
| `configs/mutant-stale-gen.cfg` | `CheckGenerationInTx1 = FALSE` (`if (stale)` check omitted in Tx 1) | `GenerationSafety` |
| `configs/mutant-refusal-wrong-gen.cfg` | `CheckGenerationInTx2 = FALSE` (`generationOf(writer) !== cause.generation` check omitted in Tx 2) | `GenerationSafety` |
| `configs/mutant-preview-logs.cfg` | `PreviewLogsOpLog = TRUE` (`dry_run` preview writes to `op_log`) | `RefusalAuditCompleteness` |

## Modeling Scope & Abstraction Boundaries

- Models 1-2 tasks (`Tasks = {1}` or `{1, 2}`) and 2 concurrent writers (`Writers = {1, 2}`) with bounded `MaxVersion = 3` and `MaxGen = 2`.
- Aggregates `EditTask`, `TransitionTask`, `AddDependency`, `RemoveDependency`, and non-preview `DeleteTask` into single-task versioned mutations (`edit`, `delete`), while modeling `CreateTask` (`create`, no prior version CAS) and `DeleteTask(dry_run: true)` (`delete_preview`, zero `op_log` persistence) explicitly. Multi-task neighbor version bumps during delete/move are modeled in `formal/dependency-dag/DependencyDag.tla`.
- Models `append()` trusted caller path (`profile_mismatch` via `activeProfile === null` or deleted/absent task); `appendAuthorized()` auth-audit denial paths (`authRejected` before `applyTaskCommand`) are outside this state machine's scope.
