# M6-7 Part (a): reminders and the snooze wake

Task `rw-m6-7`, PLATFORM worker, branch `platform/m6-7-scheduler`. Base: `platform/offer-d2546c83` `31afd5cc` (main `66bc59dc`, M6-6's credential cleanup job, and P2 d2546c83's `actor_kind`). The comparison target is candidate 15 at `d9a9ef9a`, read with `git show d9a9ef9a:<path>`. **No candidate 15 binary was run** (the owner's pause, L3 13:04), so every candidate 15 witness below is "source only, unproven by execution". This is the first of two offers for M6-7: part (a) (this report) and part (c), the `todo-server` lifecycle verbs, which has not started. Part (b), a snooze command, was dropped (see "Finding F1"). A report cannot cite the commit that holds it, so its own SHA is in the hand-off message.

| Commit | What |
| --- | --- |
| `5430fe093c0113f2f5f2d6f70cf5c00f2eddac9f` | `DailyClock` is `JobClock` (a pure rename, proven by script), with the fallout plan in its message |
| `dd07addba2b1d281e8d02bef862b515743019394` | the store: `runDueWork`, `nextScheduledWake` and the four files under `packages/store/src/scheduled/`, with the fixture and test |
| `d7fadf1cfbb0fe49d91e6c235a4532ba0128a4ff` | the job `apps/server/src/reminders.ts`, its fork and the shared `FeedWake` in `lifetime.ts`, the `reminders` Span, the job fixture and test, the packaged real-server test |
| `16ad451ecbd13bdb6d9a515265ba12d5b0835f53` | two test-only fixes the first runs showed (announced to the L2 before the commit) |

## Status

| What | State |
| --- | --- |
| A server pass wakes a snoozed Task whose scheduled Instant is reached, and reminds an open Task whose due Instant is reached, once | Done on the committed tree; "Tests and mutants". |
| The Kiritimati witness: the Add at Version 1, one pass, the next write one position later, the reminder naming the Add's Task id, Version and due Instant | Done at three levels: store fixture, job fixture, and the compiled server on the real clock. Against compiled candidate 15: **unproven by execution** (paused). |
| R and G | R red on all three files, G green on all three, on `d7fadf1c`. |
| Mutants | 17 store mutants and 8 job mutants and 1 fork mutant: all red (26 of 26), and M14 only through its effect. |
| Gate | The L2's: `pnpm check` and the clean-clone gate. Not run by this worker. |
| Full packaged suite | Green on `16ad451ecbd13bdb6d9a515265ba12d5b0835f53`: `suite.ts all`, rc 0, **66 files, 315 passed, 0 failed, 0 skipped, bad-runs 0**, "census clean: no process group or listener left", 17:48:50 to 17:52:51 -05, under `lockf`. M6-6's suite was 58 files and 295 tests; this part adds three files and three tests, and the rest is the other merges in the base. |
| Fix rounds | **0 of 3 used on a review finding or a failing gate**: the full suite needed no fix. Three corrections to my own new work, found by my own runs before any gate, each named: (1) W1a, the store test's expected list lacked the one row my fixture plants itself (a literal, not the code); (2) 3b, the packaged test's missing timeout; (3) 3b, `catalog-runtime.test.ts`'s past-due dates (the fallout named in the first commit). The last two were announced to the L2 before the commit. |
| Builds of `16ad451e` | server `c5dfc2661da40d4312009453e8a3e7ba04e902bc64e8b149ef963c857174ac2f`, CLI `7d74180b1207bd3b5e79755aaf5825a362de2c35fd6cd2af259363f92364864e`, engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` (the engine M6-6 recorded), the store fixture `44b31e54…ed2e` and the job fixture `c687cbe5…0bb4` (both as in G above). All deleted after the run. |

## Findings that changed the plan

- **F1. Candidate 15 has no snooze command, CLI verb or History event.** `entities.ts:18` has the status value `snoozed`; `help.ts:434, 459, 523` and `main.ts:969` filter by it; `diagnostic-labels.ts:118` and `interaction-categories.ts:156` name a "snooze" Interaction that no UI performs. A snoozed Task arises only from a legacy import (`import-tasks.ts:330, 389`) or a direct Store append in a test (`apps/cli/test/cli.test.ts:1883-1935`). The only candidate 15 code that acts on one is the scheduler's wake, below. So there is no part (b): inventing a snooze command would be a new capability with no parity target and needs a product call.
- **F2. The scheduler's two writers.** `packages/domain/src/store/scheduled-work.ts` `runDue`, per pass: (1) every snoozed Task with an Instant `scheduled_at` whose deadline has been reached is reopened (`TaskReopened`, actor `scheduler`); (2) every open, not deleted Task with an Instant `due_at` whose deadline has been reached, and with no committed `ReminderFired` for that Task and due, gets one `ReminderFired` (actor `scheduler`, its Profile, no Versions). Wakes run first, and reminders re-read the Tasks, so a Task woken in a pass whose due has also passed is reminded with the Version the wake gave it.
- **F3. Label collision (part (c)).** Candidate 15's default service label would let a rewrite `install` take over the owner's live service. The L3 ruled 17:10: `com.todo.server`. Not part of this offer.

## The rows of part (a)

c15 is `d9a9ef9a`; rewrite paths are as of `16ad451e`. Parity is the outcome (L3 12:30): what fires and when, the History of accepted changes, the events a client receives in order.

| # | Behaviour | c15 | Rewrite | Verdict | Proof |
| --- | --- | --- | --- | --- | --- |
| 1a | one pass does the Task work, the cleanup and the daily Snapshot, in one fiber | `apps/server/src/scheduler.ts:8-35` | three jobs, `lifetime.ts` forks `daily.follow`, `cleanup.follow` and `due.follow` | equal in outcome; a difference by class (separate failure domains) | job fixtures |
| 1b | wait = clamp(min(next Task, next credential) - now, 1 ms, 1 s), none: 1 s, failed pass: 1 s | `scheduler.ts:14-17, 28-30` | `reminders.ts` `tick` (Task half), `credential-cleanup.ts` (credential half) | equal | job `firstDelay`, `timeline`, `failed`; J2, J6 |
| 1c | the first pass runs at start, before serving | scheduler fiber at start | `lifetime.ts` `due.tick()` before the listener binds | equal | job `beforeInit`; compiled server on the real clock |
| 1d | the wake and the reminder, the deadline rule, the receipt rule | `scheduled-work.ts:67-145` | `packages/store/src/scheduled/` | equal | store fixture; M1-M17 |
| 1e | `ReminderFired` shape, History, Revert, redaction | `events.ts:240-248`, `history-reads.ts:37`, `purge.ts:186` | `history/entries.ts:35-43`, `projection/history-relevance.ts:50`, `redact-history.ts:152-172`, `operation-read.ts:148` (not revertible) | equal; read side already carried | by source, existing fixtures |
| 1f | the stream is woken after a pass that wrote | `apps/server/src/stream-wake-store.ts:71-81` | one shared `FeedWake`, `reminders.ts` calls `wake` after a pass that wrote | equal in outcome; the faster-than-the-250 ms-fallback timing is **unproven** | job fixture (J3, J4); packaged test (the event reaches an open `/events` stream) |
| 1g | Diagnostics: scheduler wake sample, pending reminders, last ReminderFired | `diagnostics.ts:214, 336-341`, `scheduler.ts:19-23` | none | missing, by decision (M6-8's, no hooks built) | none |
| 1h | the native notification for a delivered ReminderFired | `apps/electron/src/main.ts:148-171` | none | missing, SURFACES' (RW-1 28-32) | none |
| 1i | the Kiritimati witness | the M5-6 packet | the store fixture's `witness`, the packaged test | equal in outcome | store, packaged; W against c15 unproven |
| 2 | Snooze | none (F1) | none | equal: nothing to add; the wake is 1d | by source |

## Design

Four small files in `packages/store/src/scheduled/` and one job.

- **`deadline.ts`** holds the two rules that have one owner each: `deadline` (the Instant, plus one millisecond when it carries a non-zero digit beyond the millisecond) and `receiptKey` (the due Instant's fraction without trailing zeros, padded to three digits). Both are candidate 15's, copied by behaviour.
- **`due.ts`** reads: `openInstantDues` and `snoozedInstants` (id order, as candidate 15 read every Task in id order), `reminded` (is a `ReminderFired` already committed for this Task and this due), `dueWakes` and `dueReminders`. A date-only due or schedule has no `utc`, so it is never a candidate.
- **`run-due.ts`** is the command `runDueWork(store, now)`. It reads quietly first (the poll is not a storage observation) and returns at once when nothing is due, so an idle pass takes no Writer. Otherwise one Writer transaction: re-select the wakes, apply each by `applyTaskCommand` with actor `scheduler` and a `TransitionTask reopen` (the same write path as the Owner's Reopen: the next Version, the same event; a snoozed Task is unresolved before and after, so the graph rules never refuse it), then re-select the reminders (after the wakes, so a woken Task is reminded with its new Version) and insert one `ReminderFired` row each. A reminder changes no Task, so it is one Operation log row with no Versions, as candidate 15 recorded it (`store.ts:243-256`), written by an INSERT like the cleanup's `AuthChanged` row.
- **`next-wake.ts`** is the query `nextScheduledWake(store, now)`: the earliest snoozed Instant and the earliest due Instant not yet reminded.
- **`reminders.ts`** (server) is the job: `tick` runs the pass, tells the streams when it wrote, records a `reminders` Span (completed when it wrote, failed when it threw), and returns the wait. `follow` is the other jobs' loop. `lifetime.ts` forks it and creates the one `FeedWake` before the jobs, so the job and the feeds share it.
- **Fold or third job.** A third `{tick, follow}`, not a fold into `min(tick_i())`: the credential job already polls at most once a second, so a reminder job costs nothing extra; candidate 15's single pass meant one failing `runDue` skipped the cleanup and the snapshot for that second; a fold would run the daily job every second or need a shared scheduler type M6-6 deliberately did not build; and each part has its own hand-moved clock.
- **Vocabulary.** `reminders` joins `DiagnosticRouteOperation` (`packages/profiler/src/vocabulary.ts`), as `credentials` did. `pnpm typecheck` over all workspaces (Electron included) rc 0 is the proof nothing else needed a label.
- **`packages/domain`.** Files added: none. One export line, `ReminderFired` in `history/index.ts`, so the writer can type its row.

## Differences from candidate 15

1. **The "already reminded" check reads `task_history`, not the whole Operation log.** Candidate 15 asked `SELECT 1 FROM op_log WHERE kind = 'ReminderFired' AND task_id = ? AND due_at = ?`, a scan, once per open instant-due Task per pass, for `nextAt` too. The rewrite asks `task_history` (indexed by Profile and Task) joined to `op_log`, across every Profile, so a Task that was moved keeps the reminders it already had, as in candidate 15. The outcome is the same; the store fixture plants a reminder in another Profile (`moved`) and M13 proves the lookup is not scoped to the Task's own.
2. **A due still ahead is not looked up.** A reminder cannot exist for an Instant not yet reached, so `nextScheduledWake` asks `reminded` only for reached dues. If the clock were set back after a reminder, the Task would be a candidate for one extra pass (it is then reminded already and dropped); candidate 15 dropped it at once.
3. **Diagnostics.** A Span only for a pass that wrote or failed. Candidate 15 recorded a scheduler wake and a sample on every pass; those belong with M6-8.
4. **The cleanup job does not wake the streams** (M6-6 difference 2, unchanged); this job does.
5. **Failure domains.** One failing reminder pass no longer delays the credential cleanup or the daily Snapshot.
6. **An unrefusable wake.** Candidate 15 threw "Snooze wake-up was rejected" if the append was not committed, rolling back the pass. The rewrite does the same (`run-due.ts` `wake`): the pass is undone and tried again after a second. A snoozed Task is never refused by the graph rules, so this is a fault path.

## Rows added

| Row | actor | actor_kind | profile | When | State |
| --- | --- | --- | --- | --- | --- |
| `ReminderFired` (`task_id`, `due_at` as the receipt key, `task_version`, `title`) | `scheduler` | `scheduler` | the Task's | once per open Task per due Instant, in the pass that reaches it | NEW: no part of the rewrite wrote it before this part; the schema, History, replay and redaction already handled it |
| `TaskReopened` (before/after, `snoozed` to `open`) | `scheduler` | `scheduler` | the Task's | once per snoozed Task, in the pass that reaches its scheduled Instant | NEW: as the Owner's Reopen, by the scheduler |

Each adds one to the Operation log sequence, so a past due Instant on a running server now moves the position of the next write by one, as in candidate 15 (M5-6: `initial:11` to `initial:13`). By source no merged harness Scenario creates a Task with a past Instant due or a snoozed Task with an Instant schedule (`harness/scenarios/http-m53-quick-add.json` carries `scheduled_at` instants on an open Task, which nothing acts on). **This part gets the position batch at its offer:** SURFACES reruns the position-comparing Scenarios and the two M5-6 witnesses on this head.

**Accepted operations this part adds:** `ReminderFired` and `TaskReopened` by the scheduler. **Client events it adds:** the same two, as `operation` events on the legacy `/events` stream (and, by source, on the Patch stream); nothing else, and no HTTP route, CLI command or Electron screen.

Client events: a `ReminderFired` row reaches an open `/events` stream as an `operation` event in order; the packaged test shows it for the legacy stream. **The Patch stream (`/patches`) was not watched:** by source `sync/src/replay/replay.ts:130` treats it as applied with no Task facts. Unproven by execution.

## Tests and mutants

New manifest entries: builds `store-scheduled-work` and `reminders-job`, variables `TODO_SCHEDULED_WORK_FIXTURE` and `TODO_REMINDERS_JOB_FIXTURE` (each with `binDir` and the sidecar), files `store-scheduled-work-runtime`, `server-reminders-job` and `server-packaged-reminders` (all outer). 63 to 66 files, 61 to 63 variables, 42 to 44 builds. Nothing sleeps in the two fixtures; the packaged test waits for the event itself, within a bound.

- **Store test** (`packages/store/test/scheduled-work-runtime.test.ts`, fixture `scheduled-work-runtime.ts`): a store with nothing scheduled does nothing, takes no Writer (`empty`); the first pass wakes `both` and `late` (id order), then reminds `both` (the Version the wake gave it, 2), `due` (the Kiritimati due, `2026-11-20T10:05:00.000Z`) and `elsewhere` (the other Profile), in one Writer transaction and five rows; the Task already reminded in the other Profile (`moved`), the done and the deleted Task, the date-only due and the scheduled-only open Task get nothing (`first`); the same instant again does nothing (`again`); a due carrying digits beyond the millisecond is reached one millisecond later and stored as `.0001Z`; `.5Z` is stored `.500Z` and `Z` as `.000Z`; every due is reached at its own millisecond and not before (`sub`, `half`, `exact`); a snoozed Task wakes at its scheduled millisecond (`sleeper`); a due edited after its reminder is reminded again at the new Instant with the edited Version, and a due reached while no pass ran is reminded at the next pass (`edited`, `last`); the History holds exactly eleven scheduler rows in order with exact actor, kind, Profile, Versions and event; and the Kiritimati witness on a second store (the Add at Version 1, a pass at the next moment, the Delete one position later, the reminder naming the Add's id, Version and due).
- **Job test** (`apps/server/test/reminders-job.test.ts`): nothing scheduled waits the 1 s cap, records nothing and wakes nothing (`beforeInit`); a due 2.5 s away gives a first wait of 1000 and then 1000, 1000, 500 and 1000; a Task added at 2.6 s while the job sleeps until 3.5 s, due at 2.9 s, is reminded at 3.5 s in the same pass that wakes the snoozed Task scheduled for 3.5 s; the streams are told only by passes that wrote (twice in all); a trigger-forced failure records `failed`, writes nothing, wakes nothing and waits 1 s; a wake that throws changes nothing (`restarted`: still completed, same wait); a restart catches up.
- **Packaged test** (`apps/server/test/packaged-reminders.test.ts`): the compiled server on the real clock. The Kiritimati Add through HTTP, then an open `/events` stream shows `TaskCreated` then `ReminderFired`, within a 6 s bound, with actor `scheduler`, `task_id` the Add's, `due_at` `2026-11-20T10:05:00.000Z`, `task_version` the Add's Version and `seq` the Add's `operation_position` plus one; the Task's History holds that one row; the next Delete returns the reminder's position plus one. It is the only proof of the `lifetime.ts` fork.

Each run is `subset.ts all` under the section 5 profile (controls 1 to 5 passed in every run, with node), wrapped in `lockf`, with the tree restored after every mutant by `git checkout --` and `git status --short` and `git diff --stat` compared with their baseline. Failing lines are lines of the committed test files at the commit of the run. Only one fixture binary was on disk at any time, and each build overwrote the last.

**Store, on `dd07addb`** (window 3; one test file; binary sha256 of the compiled fixture):

| Run | What changed | rc | First failing assertion | Binary sha256 |
| --- | --- | --- | --- | --- |
| G | none | 0 | none, census clean | `44b31e54…ed2e` |
| R | both functions stubbed | 13 | `first` (102): woken 0, reminders 0 | `27256d68…3227` |
| M1 | the wake is not performed | 13 | `first` (102): reminders 2 | `8167a2df…440a` |
| M2 | the deadline loses its +1 ms | 13 | `first` (102): `next` | `96e8c7a9…01b5` |
| M3 | `receiptKey` returns the due unpadded | 13 | `first` (102): reminders 4 | `85d9fb8e…e78c` |
| M4 | done Tasks are reminded | 13 | `first` (102): reminders 4 | `2b469646…576a` |
| M5 | deleted Tasks are reminded | 13 | `first` (102): reminders 4 | `403e1d67…90ec` |
| M6 | a date-only due fires | 13 | `first` (102): woken 3, reminders 4 | `c0d6094f…bc49` |
| M7 | the already-reminded check is removed | 13 | `first` (102): reminders 4 | `f507448c…2a98` |
| M8 | reminders chosen before the wakes | 13 | `first` (102): reminders 2 | `8f6ba1b4…2bb2` |
| M9 | `<` for `<=` on reminders | 13 | `sub` (112) | `a4137323…adac` |
| M10 | `<` for `<=` on wakes | 13 | `sleeper` (128) | `7def259e…0928` |
| M11 | the idle pass takes the Writer | 13 | `empty` (95) | `88ad7f43…9746` |
| M12 | the next wake ignores snoozed Tasks | 13 | `exact` next (122) | `a2653882…b98c` |
| M13 | a reminder in another Profile does not count | 13 | `first` (102): reminders 4 | `fb4d5b05…015f` |
| M14 | the reminder row has no Profile | 13 | `first` (102): `next` | `8c745950…dfd2` |
| M15 | the reminder row's actor kind is unknown | 13 | `rows` (150) | `aa987f1b…da98` |
| M16 | the key keeps its trailing zeros | 13 | `rows` (150) | `bba57eaf…f4f3` |
| M17 | the next wake counts a reminded due | 13 | `first` (102): `next` | `0d768a68…8277` |

**Two things to read with the table.** (1) M2, M14 and M17 show "equal-looking" numbers in the runner's summary because the differing field is `next`, which the summary elides; the saved report names it. (2) **M14 is killed by its effect, not at the Profile column.** With no Profile the Task's History keys (`task_history.profile`) are never written for the row, so the "already reminded" lookup never finds it, the due stays a candidate and `next` is a past time. The literal Profile in `rows` (line 150) is not reached first. The rule "the row carries the Task's Profile" is real (History reads by Profile) but is proved by effect here.

**Job and fork, on `d7fadf1c`** (window 4b; the job test, and for L1 the packaged test; line numbers are of the file at that commit):

| Run | What changed | rc | First failing assertion |
| --- | --- | --- | --- |
| G | none, all three files | 0 | none, census clean |
| R | the store functions stubbed | 13 | store `first` (102); job timeline (47); packaged: runner timeout |
| J1 | the job does not run the pass | 13 | timeline (47) |
| J2 | the 1 s cap removed | 13 | `firstDelay` (40): `expected 2500 to be 1000` |
| J3 | the streams are never told | 13 | timeline (47): `wakes` |
| J4 | every pass is a completed pass that tells the streams | 13 | `beforeInit` (38): `outcomes 1, wakes 1` on an idle pass |
| J5 | a failed pass records no Span | 13 | `failed` (105) |
| J6 | a failed pass waits 1 ms | 13 | `failed` (105): `delay: 1` |
| J7 | a pass that wrote records no Span | 13 | timeline (47): `outcomes` |
| J8 | a failing wake fails the pass | 13 | `restarted` (112) |
| L1 | the job is never forked | 13 | packaged: **runner timeout** at 5 s (see below) |

**L1 and R failed the packaged test by vitest's 5 s timeout, not by the test's own bound.** The test's bound was 6 s and its timeout the default 5 s, so a missing reminder was reported as a timeout. Commit `16ad451e` gives the test `{ timeout: 20_000 }`. **L1 was rerun on `16ad451e`** (17:48:26 to 17:48:43): rc 13, restored, and the failure is now the test's own bound, `The operation timed out.`, the open `/events` stream's 8 s abort (the bound plus two seconds), with `todo-server` sha256 `dfabe80c…3595`. R was not rerun on `16ad451e`; its packaged failure in the table is the runner's timeout and the store and job failures are as shown, so the R row's packaged cell is the weaker evidence.

Binary hashes, rc and the first failing assertion of every run are in `.scratch/m67/evidence/` (`w2-pass2.jsonl` for the store, `w4.jsonl` for the job), manifest of 22 entries (the logs, the typecheck and structure outputs, the rename proof and the three scripts that ran the windows) with SHA-256 `36868248c46c33aa41fe23085a92fada49e0a36c044f43ac89b04adde5044d5c`, in `.scratch/m67/evidence/SHA256SUMS`. An earlier pass over the store mutants (`w2-first-pass.jsonl`) recorded only rc 13 and is kept as the first record; the second pass added the failing assertion.

## The Kiritimati witness

The M5-6 packet: an open Task named `Due today`, due `2026-11-21T00:05:00+14:00[Pacific/Kiritimati]`, which is `2026-11-20T10:05:00Z`, already past; candidate 15 committed `ReminderFired` at the next position with actor `scheduler`, the Add's Task id, Version 1 and the due Instant, and the next recoverable Delete moved from the expected position to one higher.

| Level | Result |
| --- | --- |
| Store fixture, hand-moved clock | the Add (Version 1) at position `p`, one pass at `2026-11-22T02:37:19.502Z` writes one row at `p + 1` with `due_at` `2026-11-20T10:05:00.000Z`, `task_version` 1, `title` `Due today`, actor `scheduler`, Profile `work`, no Versions; the Delete is at `p + 2` |
| Compiled rewrite server, real clock | the same relation, positions relative to the Add's `operation_position`; the event also arrives on an open stream; a bound of 6 s |
| Compiled candidate 15 | **unproven by execution** (paused). By source only: `scheduled-work.ts:130-145`. SURFACES' paired Scenario is the proof after the lift |

Absolute positions do not bind (L3 12:30); the relation does.

## Spans and budgets

One `job` Span, operation `reminders`, only for a pass that wrote (completed) or threw (failed). A background job adds no Interaction and no Budget row.

## Reviews (section 9)

### server-core-structure (author)

- **One job per file.** `deadline.ts` the two rules; `due.ts` the reads and the receipt check; `run-due.ts` the one command; `next-wake.ts` the one query; `reminders.ts` the policy (wait, Span, tell the streams). No file is near 600 lines. Commands apart from queries: held (`runDueWork` writes, `nextScheduledWake` reads).
- **One owner per invariant.** The deadline rule and the key rule have one owner (`deadline.ts`) and are used by the pass and the query alike; the receipt check has one owner (`reminded`), used by both. The wake goes through the one write path (`applyTaskCommand`), so what a Reopen must obey is enforced once.
- **Thin adapters.** The job decides nothing about reminders; the store decides what is due, what is written and the Versions.
- **Where it is not clean.** The reminder row is written by a raw INSERT beside `record` (Task events) and `authChanged`: three writers of an `op_log` row with the same columns, so the next column added (as `actor_kind` was in P2) touches three places. The `{tick, follow}` skeleton and the `sample` wrapper now exist in three files.

### post-implementation-review (author)

1. **Complete: yes** for rows 1a to 1f, 1i, with each rule tied to a test and a mutant; no for 1g (Diagnostics, by decision) and 1h (SURFACES'). The compiled candidate 15 side and the Patch stream are unverified.
2. **Usable by a new caller: partly.** `runDueWork(store, now)` and `nextScheduledWake(store, now)` say what they do; `now` is a function, and the only place that shows how a job uses them (a pass, then the wait, then `follow(tick())`) is `lifetime.ts` and the fixtures, as in M6-6. A failed pass tells the caller nothing about its cause.
3. **Form follows function: partly.** The behaviour follows the task (a reminder within a second of its due Instant). Two shapes come from convenience: a poll once a second reads every open Task with an Instant due, twice per pass, because the Task rows keep their times inside a JSON payload and nothing wakes the job when a Task is written; and the job's Span operation lives in a route vocabulary.
4. **Core abstraction** (a due reader, one write path, a deadline and a receipt key, and a job's `{tick, follow}`): **simple** yes, four concepts; **sound** yes for the boundary, the +1 ms, the key, the receipt, the order of the two steps and the idle pass (mutants), with the caveat that a Restore of an older Snapshot rolls back receipts and reminds again, as candidate 15 would; **instructive** partly, the comments cite candidate 15 but `receiptKey` is named for what it is used for, not for what it stores; **composable** yes: a future snooze command only has to write `status: snoozed` and an Instant `scheduled_at`, and the wake already handles it.

### Findings, ranked by impact

1. **Three copies of the job skeleton** (`credential-cleanup.ts`, `daily-snapshots.ts`, `reminders.ts`): the `sample` wrapper and `follow` are the same code, and `JobClock`/`systemClock` still live in `daily-snapshots.ts`. Smallest fix: one `job.ts` with `jobSpan(operation)` and `follow(clock, tick)`, and move the clock into it. Not applied; it touches M6-6's files. An L2 call.
2. **The poll reads every open instant-due Task twice a second-pass.** Parked P1 99257c47 ("wake on issue") covers it: a job that sleeps until the next Instant and is woken by a Task write would read once and rarely.
3. **A failed pass records no cause** (as M6-6 finding 2). `DiagnosticMetadata` already has `error`.
4. **Three writers of an `op_log` row** (`record`, `authChanged`, the reminder INSERT). Smallest fix: one `appendOperationRow(writer, actor, profile, event, versions)`.
5. **Job names in a route vocabulary** (as M6-6 finding 3).
6. **M14 is killed by its effect, not by the Profile literal.** A direct test of the row's Profile in the packaged History would need a second Profile.

## Friction log

No `todo` CLI run and no friction entry. Two near-misses of mine, neither harmful: (1) at 17:26 my first window command contained a stray `rm -f /dev/null` I typed by habit; `scripts/guard-bash.ts` refused it before anything ran ("a deletion shares this command with other commands"), and I reissued it without. (2) At 17:42 a `pgrep -fl todo-server` matched the owner's server (pid 605) and printed its command line; I only listed it and touched nothing; from then on my patterns are tied to my scratch paths. One tool note: a new fixture must be staged before `suite.ts check` sees it (`git grep`).

## What this unit leaves

- **Part (c)**, the `todo-server` lifecycle verbs, with the L3's rulings of 17:10 (label `com.todo.server`, a c15-shaped plist left byte-for-byte untouched by install and uninstall, c15's plist and exit 1 for a claim loser, and the report line that cites where the CLI connects to a running service before spawning).
- **Parked P1 99257c47: wake on issue**, now for two jobs.
- **Findings 1 to 6** above.

## Unproven

- **Unproven by execution, pending the owner's lift of the candidate 15 pause:** (1) the Kiritimati witness against compiled candidate 15, and (2) the position batch for `ReminderFired` and for the scheduler's `TaskReopened` (SURFACES reruns the position-comparing Scenarios and the two M5-6 witnesses at the offer).
- **The Patch stream** carrying a `ReminderFired`: by source only.
- **The stream reaching the event faster than the 250 ms fallback** (the point of sharing the `FeedWake`): a timing claim, not tested. The tests show the event arrives and that the job wakes the streams only when it wrote.
- **The position batch and Ledger credit** for `sse.event.reminderfired`: SURFACES'.
- **`pnpm check` and the clean-clone gate** on the head: the L2's.
- Nothing here is shown "used for real".

## Proof levels

**Logic passes** for the store, the job and the compiled server on the real clock, with 26 killed mutants and a red R against a green G. "Looks right in a capture" does not apply (no UI). "Used for real" is not shown.
