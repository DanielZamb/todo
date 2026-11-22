# M6-3 CLI activation: Move, Copy, Revert and `rm --force` (`bbc3bbd9`)

Branch `surfaces/m6-3-cli-activation`, from `line/surfaces` `8f5753f6` (merge
commit `31d71d0d` before the first compile). The comparison target is candidate
15 at `d9a9ef9a`, compiled. The rewrite under test is this branch, compiled at
`7c5a7853` for the final pairs. The head SHA of the unit is in the hand-off
message, because a report cannot cite the commit that holds it.

## Status

| What | State |
| --- | --- |
| `todo move`, `todo copy`, `todo revert`, `todo rm --force` in apps/cli | Done. Each write is one dispatch through client-core, never replayed. |
| Two-sided Scenarios `cli-rm-force` (45 steps) and `cli-m63-transfer` (110 steps) | **`matched` twice each** on the compiled builds, 0 unwitnessed, on harness `7c5a7853` and the rewrite compiled at it (below). |
| `--dry-run` on move and copy | Refused with `not_yet_available` before any request (ruling D1). The two steps stay `different`, so they are not in the Scenarios. |
| The empty `attachments` key | An approved difference (the L3, 2026-11-22 02:58): row `cli.json.empty-attachments-key`, six witnessed steps. |
| Credit proposal | Below: 21 rows, one commit. Nothing in the Ledger is edited until the L2 accepts the diff. |
| The older-checksum arm and the Snapshot clauses of `http.tasks.purge` (item 3) | **Done: `cli-rm-force-snapshots` (21 steps) matched twice**, 0 unwitnessed, on harness `4848421e` ([M6-3-cli-snapshots.md](M6-3-cli-snapshots.md)). One temporary difference, the rewrite's HTTP 500 where candidate 15 says `invalid_snapshot` (the L3, 2026-11-22 03:35; retired by P2 `fc31e89c`). The credit of `http.tasks.purge` is a separate diff to the L2. |
| Mutants | apps/cli 37 of 37 red; harness 40 of 40 red (20 of the classifier, witness and plan table, 19 of the stamp, the matcher and the witness locations, and the Project retie). |

## What changed

| Area | Files | What |
| --- | --- | --- |
| Purge | `apps/cli/src/task-purge.ts`, `task-writes.ts`, `task-scope.ts` | `rm --force [--dry-run]` posts `from_version` to the Purge route. Without `--expected-version` it reads the Task's History through the caller's own credential and refuses with candidate 15's text, naming the Version. A live Task's 422 maps to exit 2 `update_failed` with `latest`. |
| Move and Copy | `task-transfer.ts`, `transfer-schema.ts`, `argv.ts`, `deferred.ts` | One command per kind: ids or a filter (`--project`, `--tag`, `--status`, `--priority`, `--today`, `--overdue`, `--inbox`), `--to` by id or name, `--expected-version`. One write per Task, the batch exits with the worst refusal (4, else 3, else 2). Each row's keys follow candidate 15's schema order. A batch that committed stamps the highest `operation_position`, last. `--dry-run` is `not_yet_available`. |
| Revert | `task-revert.ts`, `packages/client-core/src/operation-read.ts` | The Task comes from the operation, found by a bounded read of the committed-operation stream (below), then one `POST …/revert`. |
| Shared view | `task-output.ts`, `task-scope.ts`, `task-list-read.ts`, `output.ts`, `reference.ts` | A `sparse` attachment mode (the key only when the Task has one), `queryTasksIn`, `PrintedFailure`, guides and schemas. |
| Harness | `m63-driver.ts`, `m63-setup.ts`, `oracle-m63*.ts`, `oracle-m63-cli-plans.ts`, `ledger/witness-specs.ts` | A CLI session for the M6-3 driver (credential files under a scratch HOME), the classifier's CLI plans, five Version rows, and one change to how a row reads one pointer at two exit statuses. |

The Revert lookup (ruling D2, approved with conditions): `GET /profiles/{p}/events`
with `Last-Event-ID: seq-1` and the cut's generation, read-only, the caller's own
credential, closed after the first `operation` frame or a `reload`, a 1 s
deadline; no frame, a `reload` or a later sequence means candidate 15's
"Operation not found for a Task in this Profile. Read todo history <task-id>."
and exit 3. **Operations before the current generation cannot be reverted this
way**: the stream answers `reload` for a sequence outside the generation's
window, and the lookup treats that as "not found". No other code reads that
stream.

## Rulings this unit carries

| Ruling | Where it shows |
| --- | --- |
| D1 (B): `--dry-run` on move and copy refused until the server previews; an additive `dry_run` on `POST move` and `POST copy` (plus the managed-image count and bytes for copy) is a **PLATFORM P2** | `deferred.ts`, `packaged/task-cli-deferred.ts` (the compiled CLI refuses before any request: 0 listener connections), steps `move-dry-run`, `copy-dry-run` in probes 3 to 6 |
| D2 (R1): the Revert lookup above | `operation-read.ts`, `operation-read.test.ts` (8 tests from literal SSE frames, including the default 1 s deadline, the reload and a later sequence), `revert-unknown-seq` |
| D3: stop if a refusal's reason cannot be rebuilt from the wire | One case: a refused validation row's `current_version`. The 422 carries no Task, so the row takes the Version the command sent (the L2's limit: never a fresh read). A Task changed between the read and the write would show the store's newer Version in candidate 15. |
| L3: the CLI must send the real operation and the server record the refusal | Separate SURFACES **P1 `886e3d5a`**, both directions (below). Not touched here. |
| Help and `todo schema` bytes | **P2 `e1e1341a`**, a class across every command on main. Left out of both Scenarios. |

## Method

Probe first, generate from candidate 15's live bytes, rerun. Six probe runs and
six generation runs, each with the requests only and no expectations, then the
masking diff `cli-diff.py` (ids, instants, Versions, session roots, the c15 Task
shape `entity_version`+`row_version` against `version`, positions) listed what
differed. Each item became a fix in apps/cli or a ruling request; no literal was
written around one.

| Run | Time (-05, 2026-11-22) | Harness / rewrite | Steps | Result sha256 | What it showed |
| --- | --- | --- | --- | --- | --- |
| probe 1 | 01:40 | `8c2bab6b` / `cd0b9d89` | 15 of 58 | `6247be63…` | Markdown steps declared `output: json`; the driver stopped. |
| probe 2 | 01:41:50 to 01:42:06 | same | 58 / 33 | `6bae5cf6…` | The six `rm --force` arms byte-identical. The rewrite's `move` failed `stale_scope`. |
| probe 3 | 01:49:37 to 01:50:01 | `65a1f45d` | 58 / 58 | `ce884531…` | Four byte differences (below). |
| probe 4 | 01:58:20 to 01:58:49 | `8936b05b` | 77 / 77 | `0ef5619a…` | My attachments fix was wrong: candidate 15 omits the key only when the list is empty. |
| probe 5 | 02:02:54 to 02:03:28 | `26024d17` | 93 / 93 | `e8a6e7e2…` | 91 identical, 2 differ (the dry-runs). The drift's first arm named. |
| probe 6 | 02:06:36 to 02:07:17 | same | 114 / 114 | `4305b9e9…` | 112 identical, 2 differ (the dry-runs). Drift fully named; Occurrence Copy and Move identical. |
| generation 1 | 02:11:35 to 02:12:13 | same | 31 + 61 | `a25ff86b…`, `e65b3d5b…` | One difference: a Revert's graph facts. |
| generation 2 | 02:24:37 to 02:25:20 | `05713df4` | 35 + 74 | `798dbe1f…`, `dcb73b59…` | 0 differences on 109 steps. |
| generation 3 | 02:27:46 to 02:28:34 | `e2bda1c0` | 36 + 77 | `921a0b0d…`, `bad14324…` | 0 differences on 113 steps. |
| generation 4 | 02:47:25 to 02:48:18 | `3cf53c1e` / `51d5828f…` | 43 + 99 | `375775f6…`, `192be37a…` | The stamped Markdown Revert, the destination read-backs and the Version 2 arms matched; three differences: Purge refusals' empty list, Edit of an HTTP-made Task. |
| generation 5 | 02:51:32 to 02:52:30 | `6468c5be` / `7eabbce5…` | 43 + 107 | `43af32d2…`, `359923f0…` | Five CLI-made-Task probes: candidate 15 prints `attachments: []` where the rewrite omits it, and the reverse for an Edit of an HTTP-made Task. |
| generation 6 | 02:57:48 to 02:58:49 | `f2c2e0dc` / `63806209…` | 45 + 110 | `4c75aa45…`, `30f32650…` | Exactly the six witnessed steps differ, in their stated direction; 149 steps identical. |
| bundle 1 (superseded) | 02:34:49 to 02:36:42 | `ff299d16` | 36 + 77 | four `matched` | On the Scenarios before cycle 2; kept for the record, replaced below. |
| bundle 2, first try | 03:01:49 to 03:02:02 | `20e200a9` | 56 files | | Stopped at step 1: two stale literals in my own Scenario test. |
| bundle 2, second try | 03:07:02 to 03:08:35 | `3b10ee28` | | suite green; 19 mutants red; rm 1 and transfer 1 `matched` | **Stopped at rm run 2**: a Project's `created_at` in a History row, tied by equal string to the Task's, was 1 ms off in candidate 15 (the ties flaw below). |
| **opposed, `cli-rm-force` run 1** | 03:17:03 | `7c5a7853` / `7c5a7853` | 45 / 45 | `ea7041bb57b1dab864dab90d65d6fa6a7b3407cb0ca9fed40eeaa0e41b56675a` | **`matched`**, 0 unwitnessed: 76 ledger, 37 capture, 26 normalization, 362 binding, 29 bytes |
| **opposed, `cli-m63-transfer` run 1** | 03:17:46 | same | 110 / 110 | `18469ff2aac0e6bdf289577214b968b99c738cdbb57c05e7d36dbcee4860bac3` | **`matched`**, 0 unwitnessed: 211 ledger, 81 capture, 100 normalization, 292 binding, 18 bytes |
| **opposed, `cli-rm-force` run 2** | 03:18:04 | same | 45 / 45 | `cdbdd1795ff85d853c5a3e2e6a9c527b9756ed39efa15333bdf70511de433839` | **`matched`**, same counts |
| **opposed, `cli-m63-transfer` run 2** | 03:18:47 | same | 110 / 110 | `160013f9663906a669ce4ee8bb09c8a43dcdabf5769f488a7fd0abcc6406754a` | **`matched`**, same counts |

Every run ended with each process group at `remaining 0`, the scratch root
released, 14310 empty and only the owner's server running. Each build ran in its
own scratch HOME and Store, under §5.

### What the probes found, and what became of each

| # | Found | Run | Outcome |
| ---: | --- | --- | --- |
| 1 | The rewrite's `move` and `copy` wrote through a scope that the Task query's own Profile sync had ended (`stale_scope`, exit 1). | 2 | Fixed: a fresh scope for the writes. |
| 2 | `operation_position` missing from move and copy JSON; candidate 15 stamps the highest position the command committed, last, even on a partly failed batch. | 3 | Fixed, pure function `higherPosition`, mutants red. |
| 3 | A row's keys in the wrong order (candidate 15 encodes through its schema). | 3 | Fixed: `inSchemaOrder`. |
| 4 | A refused validation row lacked `current_version`. | 3 | Fixed with the L2's limit: the sent Version (`sentVersion`), never a fresh read. |
| 5 | A Revert printed `"attachments": []`. My first fix dropped the list entirely, which also removed real attachments. | 3, 4 | Fixed in a second round: candidate 15 omits the key when the list is empty and lists it otherwise, for a Revert's Task and for the `latest` of a refused move, copy or Revert. A `sparse` mode of `taskView`. |
| 6 | A Revert's receipt carried graph facts when the Profile had a Dependency; candidate 15's store Task has none. | gen 1 | Fixed: `revertView` is a plain `taskView`. |
| 7 | Positions drifted by up to 4 at the end of a run. | 3 to 6 | Not a CLI byte: **the drift table** below, P1 `886e3d5a`. |
| 8 | `--dry-run` on move and copy. | 3 to 6 | Ruling A, D1. |
| 9 | `--help`, `todo schema` for the three commands. | local | Same class as `add`, `done`, `rm` on main: P2 `e1e1341a`. |
| 10 | The Series creation prints `occurrence.series_id`, which the classifier did not name; an HTTP step sharing an id with a CLI plan took the CLI plan. | gen 2, replay | Fixed in the classifier, with tests (also the one failure of the HTTP test file, mine). |

| 11 | Candidate 15 prints an empty `attachments` list or omits the key by how the Task was stored (`add` stores `[]`, an HTTP create stores none), in Edit, a Revert receipt and the `latest` of a refused Move, Copy, Revert or Purge; the rewrite chooses by command. | gen 4 to 6 | **Approved difference** (L3, 02:58), row `cli.json.empty-attachments-key`, six witnessed steps; the rewrite's rule is in the row. |
| 12 | A refused Purge's `latest` omits an empty list. | gen 4 | Fixed: the `sparse` mode on the Purge path. |
| 13 | A Markdown Revert prints the `updated_at` the server just assigned, with no earlier step to bind it. | cycle 2 | A stamped step: the Driver splits the line off, proves it lies inside the process interval, reports it as `m63.stamp`. |
| 14 | **My generator tied instants by equal strings.** A Project's `created_at` in a History row equalled the Task's in most runs and not in one in about six (candidate 15 reads a clock of its own for a Project, commands.ts:350). | bundle 2 | Fixed: the tie table below; a Project's instants tie to each other by id, nothing ties to a clock; a pin test and a mutant. |
| 15 | Two literals of my own Scenario test went stale when the Scenarios were regenerated. | bundles 2 | Fixed; every other literal checked against the files first. |

No finding needed more than two fix rounds (#5 took two; #14 took the generator's rule and its test).

## The Scenarios

`cli-rm-force`: 45 steps. The fixture (anchor, source Task with an external id, a
Project, two Tags, an ordinary file and a managed image, a dependent Task), a
Copy of the source before the Purge, then the Purge arms in the order no
credential, absent Profile, reader, absent Task, live stale (JSON and Markdown),
live current, live `--dry-run`, Delete over HTTP, no Version, deleted stale,
owner preview (JSON, Markdown), writer preview, unscoped preview, the History
after the previews, files before, writer apply, files after, the History after
the Purge, `revert` of the Delete, the explicit read (404), the Copy's read, the
Purge again (exit 3), a Delete that reuses the Delete fingerprint (404), a small
Task deleted at Version 2 with a stale, an omitted and a correct Purge, a Task
made by the CLI's `add` refused as live (a witnessed step), and **last** the arm
where a Token of another Profile asks to purge.

`cli-m63-transfer`: 110 steps. Move and Copy of single and several ids and of
filters (`--project`, `--tag` exactly and with case and padding, `--priority`,
each with decoys that must not match), explicit and stale Versions (a Task
edited to Version 2 written at `--expected-version 2`), same Profile, absent
destination, absent Task, no `--to`, nothing selected, a bad `--status`, a
collision of external ids, Occurrences of a Series, a failed batch that still
stamps its position, destination read-backs (external id kept and cleared,
provenance, Project and Tags by name); Revert of a Move, of an edit at Version 2,
of an edit with an attachment, of a recoverable Delete (JSON and the stamped
Markdown), stale, unknown, no Version, bad Version and bad seq, with `show`
before and after the restore; five steps on Tasks made over HTTP and by the CLI
that witness the empty-attachments difference. **Last:** the four arms where a
credential cannot reach or write a Profile.

Left out, and why:

| Left out | Why |
| --- | --- |
| `move --dry-run`, `copy --dry-run` | The rewrite refuses until the server previews (D1). The compiled packaged proof asserts the refusal. |
| `copy-related-md`, `copy-series-md`, `copy-ext-second-md`, `revert-move-md` | Their output holds a new id that no earlier step shows; the Scenario format cannot bind it. The JSON of each is in, and the stamped Markdown Revert (`revert-restore-md`) carries the one instant that needed it. |
| `--today`, `--overdue` | They depend on the clock; no CLI step controls it. |
| `--inbox` | It selects every undated Task of the Profile. |
| `--status` beyond the refusal | Same width problem. |
| `--help`, `todo schema` | P2 `e1e1341a`. |

Positions are literals in both Scenarios and equal on both builds, because the
five arms that move them are last.

### Positions: the drift table

Candidate 15's CLI resolves the Profile through `store.auth.resolveProfileRead`
(`auth.ts:981`). When a credential names a Profile it cannot reach, that call
writes a rejected-authorization row into History before it answers "Profile not
found". The rewrite lists the credential's Profiles on a read route, finds
none, and sends nothing. For a reader's Revert it is the other way round.
Rows written by one arm (probe 6, c15 minus rewrite):

| Arm | candidate 15 | rewrite | |
| --- | ---: | ---: | --- |
| `rm --force`, Token of another Profile (`force-foreign-token`) | 1 | 0 | c15 +1 |
| `move`, reader Token, destination not visible (`move-read-only`) | 1 | 0 | c15 +1 |
| `move`, writer Token, destination not visible (`move-writer`) | 1 | 0 | c15 +1 |
| `copy`, Token of another Profile (`copy-other`) | 1 | 0 | c15 +1 |
| `revert`, reader Token (`revert-reader`) | 0 | 1 | **rewrite +1** |
| no stored credential, absent Profile, absent destination, absent Task, live-Task refusals, stale, same Profile, dry-run refusal | equal | equal | |

The fix has to match candidate 15's audit behaviour in both directions, not
only send more requests: P1 `886e3d5a`, which starts from this table.

### Ties between instants

A Scenario ties one instant to another only where candidate 15 has one value.
The Scenarios as first generated (harness `3b10ee28`) held 286 ties and
bindings between instants, 56 distinct patterns (N for an index): 49 kept, 7 cut.
Kept: one stored value (K1), or one write's one `time` (K2 to K8, each with the
c15 source line below). Cut: a Project's, Tag's or Series' instant inside an
event against a Task's, and an event time against a response's `generated_at`
(K0). The instants of one Project tie to each other by its id.

| # | Target path | Source path | Where | Count | Decision | Class |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | `/body/updated_at` | `/body/created_at` | a tie inside one step (rm+transfer) | 27 | keep | K2 |
| 2 | `/body/created_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 12 | keep | K1/K6 |
| 3 | `/body/updated_at` | `/body/attachments/N/added_at` | a tie inside one step (rm+transfer) | 5 | keep | K3 |
| 4 | `/body/attachments/N/added_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 8 | keep | K1/K6 |
| 5 | `/output/value/details/latest/attachments/N/added_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 12 | keep | K1 |
| 6 | `/output/value/details/latest/created_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 13 | keep | K1 |
| 7 | `/output/value/details/latest/updated_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm) | 3 | keep | K3 |
| 8 | `/body/deleted_at` | `/body/updated_at` | a tie inside one step (rm+transfer) | 4 | keep | K4 |
| 9 | `/body/affected_versions/N/updated_at` | `/body/updated_at` | a tie inside one step (rm) | 1 | keep | K4 |
| 10 | `/body/N/event/occurred_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 9 | keep | K2 |
| 11 | `/body/N/event/task/created_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 10 | keep | K1/K6 |
| 12 | `/body/N/event/task/updated_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 9 | keep | K2 |
| 13 | `/body/N/event/project/created_at` | `/body/created_at` | bound to an earlier step (rm) | 2 | CUT | K0 |
| 14 | `/body/N/event/project/updated_at` | `/body/created_at` | bound to an earlier step (rm) | 2 | CUT | K0 |
| 15 | `/body/N/event/occurred_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 7 | keep | K3 |
| 16 | `/body/N/event/before/created_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 12 | keep | K1 |
| 17 | `/body/N/event/before/updated_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 7 | keep | K2 |
| 18 | `/body/N/event/after/attachments/N/added_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 12 | keep | K1 |
| 19 | `/body/N/event/after/created_at` | `/body/created_at` | bound to an earlier step (rm+transfer) | 12 | keep | K1 |
| 20 | `/body/N/event/after/updated_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 5 | keep | K3 |
| 21 | `/body/N/event/before/attachments/N/added_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 7 | keep | K1 |
| 22 | `/body/N/event/before/updated_at` | `/body/attachments/N/added_at` | bound to an earlier step (rm+transfer) | 5 | keep | K3 |
| 23 | `/body/N/event/occurred_at` | `/body/generated_at` | bound to an earlier step (rm) | 3 | CUT | K0 |
| 24 | `/body/N/event/dependencies/versions/N/updated_at` | `/body/updated_at` | bound to an earlier step (rm) | 2 | keep | K4 |
| 25 | `/body/N/event/occurred_at` | `/body/updated_at` | bound to an earlier step (rm+transfer) | 7 | keep | K4/K5 |
| 26 | `/body/N/event/after/updated_at` | `/body/updated_at` | bound to an earlier step (rm+transfer) | 6 | keep | K1 |
| 27 | `/body/N/event/after/deleted_at` | `/body/updated_at` | bound to an earlier step (rm+transfer) | 5 | keep | K4 |
| 28 | `/body/N/event/violations/N/received/occurred_at` | `/body/N/event/occurred_at` | a tie inside one step (rm+transfer) | 6 | keep | K8 |
| 29 | `/output/value/details/latest/updated_at` | `/body/updated_at` | bound to an earlier step (rm) | 4 | keep | K1 |
| 30 | `/body/N/event/occurred_at` | `/body/N/event/occurred_at` | bound to an earlier step (rm) | 7 | keep | K1 |
| 31 | `/body/N/event/violations/N/received/occurred_at` | `/body/N/event/occurred_at` | bound to an earlier step (rm) | 3 | keep | K8 |
| 32 | `/body/N/event/replay/projects/N/created_at` | `/body/created_at` | bound to an earlier step (rm) | 1 | CUT | K0 |
| 33 | `/body/N/event/replay/projects/N/updated_at` | `/body/created_at` | bound to an earlier step (rm) | 1 | CUT | K0 |
| 34 | `/body/N/event/replay/dependencies/versions/N/updated_at` | `/body/generated_at` | bound to an earlier step (rm) | 1 | CUT | K0 |
| 35 | `/body/N/event/replay/dependencies/versions/N/updated_at` | `/body/updated_at` | bound to an earlier step (rm) | 1 | keep | K4 |
| 36 | `/body/updated_at` | `/body/updated_at` | bound to an earlier step (rm) | 1 | keep | K1 |
| 37 | `/output/value/task/updated_at` | `/output/value/task/created_at` | a tie inside one step (rm+transfer) | 5 | keep | K2 |
| 38 | `/output/value/details/latest/created_at` | `/output/value/task/created_at` | bound to an earlier step (rm+transfer) | 4 | keep | K1 |
| 39 | `/output/value/details/latest/updated_at` | `/output/value/task/created_at` | bound to an earlier step (rm+transfer) | 4 | keep | K2 |
| 40 | `/output/value/task/created_at` | `/body/created_at` | bound to an earlier step (transfer) | 10 | keep | K1/K6 |
| 41 | `/output/value/details/latest/updated_at` | `/body/generated_at` | bound to an earlier step (transfer) | 2 | CUT | K0 |
| 42 | `/output/value/details/latest/updated_at` | `/output/value/results/N/affected_versions/N/updated_at` | a tie inside one step (transfer) | 1 | keep | K4 |
| 43 | `/output/value/task/attachments/N/added_at` | `/body/attachments/N/added_at` | bound to an earlier step (transfer) | 4 | keep | K1 |
| 44 | `/output/value/task/updated_at` | `/output/value/results/N/affected_versions/N/updated_at` | bound to an earlier step (transfer) | 1 | keep | K4 |
| 45 | `/output/value/task/created_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 4 | keep | K1 |
| 46 | `/output/value/task/updated_at` | `/output/value/task/updated_at` | bound to an earlier step (transfer) | 1 | keep | K1 |
| 47 | `/output/value/details/latest/updated_at` | `/output/value/task/updated_at` | bound to an earlier step (transfer) | 3 | keep | K1 |
| 48 | `/body/N/event/occurred_at` | `/output/value/task/updated_at` | bound to an earlier step (transfer) | 3 | keep | K6 |
| 49 | `/body/N/event/task/updated_at` | `/output/value/task/updated_at` | bound to an earlier step (transfer) | 1 | keep | K1 |
| 50 | `/body/N/event/after/updated_at` | `/output/value/task/updated_at` | bound to an earlier step (transfer) | 2 | keep | K1 |
| 51 | `/body/N/event/occurred_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 2 | keep | K2 |
| 52 | `/body/N/event/task/created_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 2 | keep | K1 |
| 53 | `/body/N/event/task/updated_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 2 | keep | K2 |
| 54 | `/body/N/event/before/created_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 1 | keep | K1 |
| 55 | `/body/N/event/before/updated_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 1 | keep | K2 |
| 56 | `/body/N/event/after/created_at` | `/output/value/task/created_at` | bound to an earlier step (transfer) | 1 | keep | K1 |

| Class | c15 source |
| --- | --- |
| K0 | c15 commands.ts:350 reads `now = nowInstant()` for a new Project or Tag (389-390), apart from the write's `time` (1595); a response's `generated_at` is sampled again when it renders |
| K1 | none needed: one stored value (same entity, same field) |
| K2 | task-commands.ts:122-123 (`created_at` and `updated_at` are both `occurred_at`); commands.ts:742 (the event's `occurred_at: time`) |
| K3 | attachment-commands.ts:129 `added_at: time`, :139 `updated_at: time`, :155 `occurred_at: time` |
| K4 | commands.ts:984 `occurred_at: time`, :996 `updated_at: time`, :1000 `deleted_at: time`; dependents store/dependencies.ts:61 `updated_at: occurredAt` |
| K5 | commands.ts:984 `occurred_at: time` and :996 `updated_at: time` (one `mutateTask` for edit and transition) |
| K6 | commands.ts:1819-1831 (`{...context.before, updated_at: context.time}` keeps `created_at`), :1837 `occurred_at: context.time`; attachment-store.ts:224-236 (`{...attachment, id}` keeps `added_at`) |
| K7 | commands.ts:2019 `updated_at: context.time`, :2070 `occurred_at: context.time` |
| K8 | commands.ts:1583 `occurred_at: time`, :1614 `occurred_at: context.time` (one `time` for a rejected row) |

Pinned by `m63-cli-scenario.test.ts` (a Project instant binds only to a
Project instant, nothing binds to `generated_at`, `history-deleted` is the
capture, three bindings point to it) and by the mutant `project-instant-retied-to-the-task`
(red).
## Proof levels (§8)

| Behaviour | Looks right in a capture | Logic passes | Used for real |
| --- | --- | --- | --- |
| Purge refusals, preview, apply, History redaction, files | Probe bytes of both builds | apps/cli unit tests with literal bytes (`task-purge`, `task-transfer`, `task-revert`, `task-view-attachments`, `operation-read`: 57 tests) and 37 mutants | The two opposed pairs on compiled builds; **not** the owner's own use |
| Move and Copy (rows, refusals, selection, Series) | Same | Same, and the classifier/Scenario tests (482 harness tests, the whole suite) | Same |
| Revert and the lookup | Same | `operation-read.test.ts` over a loopback peer from literal frames | Same |
| `--dry-run` refusal | | The packaged `deferred` proof on the compiled CLI: 0 connections | |

The third level ("used for real") is not shown by this unit: it is a differential
run in a sandbox, not the owner's hands.

## Mutants

apps/cli: 37 mutants, one source change at a time, each restored and its sha256
checked; the last run of every one is red (exit 1). Four survived their first
run (`purge-skips-rejected-rows`, `transfer-dry-run-counts-failed`,
`transfer-nonpositive-version-accepted`, `operation-unbounded`) and are red
after tests were added. `revert-keeps-attachments` was red against a helper that
a later round replaced with the `sparse` mode; its replacements are
`sparse-*`, `revert-view-*` and `receipt-mode-dropped`.

| Mutant | File | Test | First exit | Last exit | Mutated sha256 |
| --- | --- | --- | ---: | ---: | --- |
| `purge-skips-rejected-rows` | `src/task-purge.ts` | `test/task-purge.test.ts` | 0 | 1 | `10a8f3aad116…` |
| `purge-takes-any-task-row` | `src/task-purge.ts` | `test/task-purge.test.ts` | 1 | 1 | `22a807afbc7e…` |
| `purge-preview-loses-dry-run` | `src/task-purge.ts` | `test/task-purge.test.ts` | 1 | 1 | `984dfcec1caa…` |
| `purge-live-refusal-without-task` | `src/task-scope.ts` | `test/task-purge.test.ts` | 1 | 1 | `922e27cd9321…` |
| `transfer-conflict-not-worst` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `018491d5c8c0…` |
| `transfer-dry-run-counts-failed` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 0 | 1 | `394b714bf271…` |
| `transfer-409-without-body-not-conflict` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `e83df6de9465…` |
| `transfer-collision-is-validation` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `4248f1aeb768…` |
| `transfer-message-repeats-reason` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `ea7f858015cc…` |
| `transfer-nonpositive-version-accepted` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 0 | 1 | `70f12ccd5e2b…` |
| `revert-not-found-text` | `src/task-revert.ts` | `test/task-revert.test.ts` | 1 | 1 | `c670c7ab9507…` |
| `revert-reason-lost` | `src/task-revert.ts` | `test/task-revert.test.ts` | 1 | 1 | `97657216826e…` |
| `operation-asks-after-seq` | `src/operation-read.ts` | `test/operation-read.test.ts` | 1 | 1 | `48faf8887250…` |
| `operation-ignores-reload` | `src/operation-read.ts` | `test/operation-read.test.ts` | 1 | 1 | `dbd19fbe878f…` |
| `operation-takes-a-later-sequence` | `src/operation-read.ts` | `test/operation-read.test.ts` | 1 | 1 | `b120593e4e56…` |
| `operation-unbounded` | `src/operation-read.ts` | `test/operation-read.test.ts` | 0 | 1 | `927feedebb95…` |
| `operation-accepts-wrong-id` | `src/operation-read.ts` | `test/operation-read.test.ts` | 1 | 1 | `d75ed0164893…` |
| `revert-target-dependency-uses-blocker` | `src/operation-read.ts` | `test/task-revert.test.ts` | 1 | 1 | `1d1851063020…` |
| `revert-target-prefers-before` | `src/operation-read.ts` | `test/task-revert.test.ts` | 1 | 1 | `24bd3fc7de09…` |
| `transfer-row-order-outcome-after-occurrence` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `732e9d107dda…` |
| `transfer-row-order-message-before-version` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `5b1819b55014…` |
| `transfer-row-drops-affected-versions` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `062f77beab98…` |
| `transfer-position-first` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `0f7679815f69…` |
| `transfer-position-lowest` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `157769c64b7a…` |
| `transfer-position-latest-wins` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `650fab1511c3…` |
| `transfer-422-without-version` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `4ff540536646…` |
| `revert-keeps-attachments` | `src/task-revert.ts` | `test/task-revert.test.ts` | 1 | 1 | `0fd0a3e1429c…` |
| `sparse-keeps-empty-list` | `src/task-output.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `a170314e5dcf…` |
| `sparse-hides-held-list` | `src/task-output.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `7381f13bfa4c…` |
| `revert-view-record-mode` | `src/task-revert.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `3100b85a059a…` |
| `revert-conflict-record-mode` | `src/task-revert.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `c5700e82ffbb…` |
| `transfer-conflict-record-mode` | `src/task-transfer.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `bdef31857329…` |
| `receipt-mode-dropped` | `src/task-output.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `8c7724666feb…` |
| `with-current-mode-dropped` | `src/task-scope.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `0f3336c64d60…` |
| `sent-version-fresh` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `2c036e882752…` |
| `sent-version-ignores-cut` | `src/task-transfer.ts` | `test/task-transfer.test.ts` | 1 | 1 | `66a6550384e6…` |
| `revert-view-with-graph-facts` | `src/task-revert.ts` | `test/task-view-attachments.test.ts` | 1 | 1 | `125a2687da3b…` |

Harness: 40 mutants, one source change at a time, each restored and its sha256
checked, all red. The first 20 (the classifier, the matcher, the witness specs
and the plan table; `pairs/mutants-harness.jsonl`, `mutants-harness-3b.jsonl`)
were 17 red and 3 that survived; tests for those are in `e671aacc` and all
three are red on a clean baseline. The next 19 (the stamp: before the start,
after the end, both ends excluded, not an instant, repeated, any metadata, not
reported, text kept; the matcher: an extra key, metadata on a plain plan, a
bound `/m63`, the leaf rule on any plan; the witness locations: any step, any
direction, an unplanned step, a measured step dropped, the literal test turned
into an or, the spec's own `appliesTo` ignored) and the Project retie are in
`pairs3/mutants-harness.jsonl` and `pairs3/mutants-harness-json.jsonl`, all red.

## Skips

None. No test is skipped or conditional. The `--dry-run` steps and four Markdown
steps are not skipped: they are not in the Scenario, for the reasons in the
table above.

## Shared files

One shared diff, approved by the L2 before it was committed: the classifier and
the witness specs. `witness-specs.ts` is 598 lines. `witnessHasEvidence` takes
any case of a row that shares the pointer and the step's own status; a test and
a mutant show a single-status row still refuses the other statuses.

## Credit proposal for one commit (nothing edited until the L2 accepts)

One commit changes the Scenario id cell of each row below and adds one `evidence.json` entry per row, citing this report and the two matched Oracle results of its Scenario. The pairs ran on harness `7c5a7853`, the rewrite compiled at it, candidate 15 `d9a9ef9a`:

| Scenario | Run 1 result sha256 | Run 2 result sha256 |
| --- | --- | --- |
| `cli-rm-force` | `ea7041bb57b1dab864dab90d65d6fa6a7b3407cb0ca9fed40eeaa0e41b56675a` | `cdbdd1795ff85d853c5a3e2e6a9c527b9756ed39efa15333bdf70511de433839` |
| `cli-m63-transfer` | `18469ff2aac0e6bdf289577214b968b99c738cdbb57c05e7d36dbcee4860bac3` | `160013f9663906a669ce4ee8bb09c8a43dcdabf5769f488a7fd0abcc6406754a` |

21 rows: 19 shown in full, `cli.command.revert` (the Markdown form, by the stamped step, as ruled) and the new approved difference `cli.json.empty-attachments-key`.

### `cli.flag.rm.force`

> Pass --force to todo rm. Choose Purge instead of recoverable Delete. Assert History redaction and confirmation or preview behavior. For Purge, read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch. Send the command through client-core/server and check that the explicit read no longer finds the Task after Purge.

differential · Scenario `cli-rm-force` · shown by: force-live-current refuses a live Task, the previews leave the History as it was, force-writer-apply deletes, history-deleted and force-no-version give the current Version, history-purged-cli redacts every row, show-source-purged-cli finds nothing.

### `http.operation.tasks.copy`

> Copy a Task across Profiles, then compare source and target ids, attachment status, and plain Task result for an Occurrence.

differential · Scenario `cli-m63-transfer` · shown by: copy-related, copy-ext-first and copy-by-project give a target id apart from the source, copy-series prints occurrence_as_plain_task true; in cli-rm-force copy-source-cli and show-copy give the Copy's own attachments and files-before-purge and files-after-purge keep its image after the source's Purge.

### `http.operation.tasks.revert`

> Revert a committed operation with current Version. Check restored state, returned Task and typed refusal for a stale or redacted change. Exercise Task Restore by reverting a recoverable Delete. Read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch, then send Revert through client-core/server. Assert the restored Task reenters the synced view.

differential · Scenario `cli-m63-transfer` · shown by: history-x gives the deleted Task's Version over HTTP, revert-restore sends the Revert through client-core, show-restored finds the Task back in the synced view, revert-stale and revert-att-stale refuse with the actual latest, revert-purged refuses a redacted change; revert-redaction in http-m63-transfer shows the typed 422.

### `cli.command.revert`

> Revert an accepted operation against the current Task Version. Test the documented positional order, defaults and output of todo revert <seq> --expected-version N. Exercise Task Restore by reverting a recoverable Delete. Read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch, then send Revert through client-core/server. Assert the restored Task reenters the synced view.

differential · Scenario `cli-m63-transfer` · shown by: revert-restore, revert-restore-md (the default Markdown output, its updated_at proven inside the process interval), revert-bad-version and revert-no-version (the default Version 0 refused), revert-stale, the Task Restore and show-restored.

### `cli.flag.revert.expected-version`

> Pass --expected-version to todo revert. Pass the stated positive Task Version. Check successful write, missing or invalid Version, and stale Conflict with the current Version. For Task Restore, take the expected Version from the deleted Task's dedicated authorized HTTP read outside Bootstrap/Patch.

differential · Scenario `cli-m63-transfer` · shown by: revert-restore and revert-v2 write at the stated Version, revert-bad-version and revert-no-version refuse an invalid and a missing Version, revert-stale refuses a stale one with the current Version.

### `cli.flag.move.to`

> Pass --to to todo move. Resolve the destination Profile and keep the source distinct.

differential · Scenario `cli-m63-transfer` · shown by: move-mover resolves the destination, move-same-profile, move-missing-destination and move-no-to refuse.

### `cli.flag.copy.to`

> Pass --to to todo copy. Resolve the destination Profile and keep the source distinct.

differential · Scenario `cli-m63-transfer` · shown by: copy-related resolves the destination, copy-same-profile and copy-other refuse.

### `cli.flag.move.expected-version`

> Run with the correct and stale positive Version and compare results. Omit the option and assert the current Task Version is used.

differential · Scenario `cli-m63-transfer` · shown by: move-explicit and move-v2 write at the stated Version, move-stale and move-stale-att refuse a stale one, every other Move uses the current Version.

### `cli.flag.copy.expected-version`

> Run with the correct and stale positive Version and compare results. Omit the option and assert the current Task Version is used.

differential · Scenario `cli-m63-transfer` · shown by: copy-explicit and copy-v2 write at the stated Version, copy-stale and copy-stale-md refuse a stale one, every other Copy uses the current Version.

### `cli.flag.move.project`

> Pass --project to todo move. On add/edit set or create the Project by name. On read/transfer match the exact Project name.

differential · Scenario `cli-m63-transfer` · shown by: move-by-project matches the exact Project name and not its prefix.

### `cli.flag.copy.project`

> Pass --project to todo copy. On add/edit set or create the Project by name. On read/transfer match the exact Project name.

differential · Scenario `cli-m63-transfer` · shown by: copy-by-project matches the exact Project name and not its prefix.

### `cli.flag.move.priority`

> Pass --priority to todo move. Set or match P1 through P4. Add defaults to P3.

differential · Scenario `cli-m63-transfer` · shown by: move-by-priority matches the stated priority only.

### `cli.flag.copy.priority`

> Pass --priority to todo copy. Set or match P1 through P4. Add defaults to P3.

differential · Scenario `cli-m63-transfer` · shown by: copy-by-priority matches the stated priority only.

### `cli.flag.move.tag`

> Pass --tag to todo move. On add/edit supply Tag names (repeatable), and on read/transfer match case-insensitively after trimming.

differential · Scenario `cli-m63-transfer` · shown by: move-by-tag and move-by-tag-case match a Tag exactly and without regard to case or padding.

### `cli.flag.copy.tag`

> Pass --tag to todo copy. On add/edit supply Tag names (repeatable), and on read/transfer match case-insensitively after trimming.

differential · Scenario `cli-m63-transfer` · shown by: copy-by-tag and copy-by-tag-case match a Tag exactly and without regard to case or padding.

### `cli.task-version.revert.task`

> Populate revert /task and assert it contains version equal to the Task's concurrency Version and neither candidate field. Edit a fixture Task to version: 2 and successfully write with --expected-version 2. Compare stale refusal code, exit, text and intent fields separately. For the Task Restore branch, obtain the current deleted Task through its own authorized HTTP read outside Bootstrap/Patch, then Revert the recoverable Delete through client-core/server.

approved-difference · Scenario `cli-m63-transfer` · shown by: revert-move, revert-restore, revert-att and revert-v2c return one version and neither candidate field; revert-stale compares the stale refusal; revert-restore is the Task Restore branch.

### `cli.task-version.move.details.latest`

> Populate move /details/latest and assert it contains version equal to the Task's concurrency Version and neither candidate field. Edit a fixture Task to version: 2 and successfully write with --expected-version 2. Compare stale refusal code, exit, text and intent fields separately.

approved-difference · Scenario `cli-m63-transfer` · shown by: move-stale, move-by-filter, move-stale-att and move-stale-cli show details.latest with one version, and move-v2 writes at Version 2 after an edit.

### `cli.task-version.copy.details.latest`

> Populate copy /details/latest and assert it contains version equal to the Task's concurrency Version and neither candidate field. Edit a fixture Task to version: 2 and successfully write with --expected-version 2. Compare stale refusal code, exit, text and intent fields separately.

approved-difference · Scenario `cli-m63-transfer` · shown by: copy-stale and copy-stale-cli show details.latest with one version, and copy-v2 writes at Version 2 after an edit.

### `cli.task-error-version.revert.latest`

> Revert a real committed operation with a stale expected Version. Assert occ_conflict, exit 4 and the actual latest Task. Assert the Task at /details/latest exposes version and neither entity_version nor row_version. Include an edited fixture at literal version: 2 and prove --expected-version 2 succeeds. Use a stale-version Task Restore case too. Read the deleted Task through its own authorized HTTP read outside Bootstrap/Patch.

approved-difference · Scenario `cli-m63-transfer` · shown by: revert-stale, revert-att-stale and revert-stale-cli show details.latest with one version, revert-v2 writes at Version 2 after an edit, and the stale Task Restore is revert-stale.

### `cli.task-error-version.rm.latest`

> Use a stale positive expected Version and a separate omitted Version. Assert the old error code, exit and guidance for each, with current_version: 2. Assert the Task at /details/latest exposes version and neither entity_version nor row_version. Include an edited fixture at literal version: 2 and prove --expected-version 2 succeeds. For stale Purge, obtain the deleted Task through its own authorized HTTP read outside Bootstrap/Patch before sending the command through client-core/server.

approved-difference · Scenario `cli-rm-force` · shown by: force-small-stale and force-small-no-version at current_version 2, force-small-apply at --expected-version 2, and the live and deleted refusals show details.latest with one version.

### `cli.json.empty-attachments-key`

> The rewrite records no creation path and chooses by command: edit prints [], and the store-row commands (a Revert receipt, and the details.latest of a refused move, copy, revert and rm --force) omit the key when the list is empty. A non-empty list prints in both builds and is equal. Witness each measured step at its path and in its direction: edit-http-made /output/value/task/attachments (candidate omits, rewrite []); move-stale-cli, copy-stale-cli, revert-stale-cli and force-cli-live /output/value/details/latest/attachments, and revert-v2c /output/value/task/attachments (candidate [], rewrite omits). Every other step prints the key the same in both builds.

approved-difference · Scenario `cli-m63-transfer` · shown by: the six witnessed steps: edit-http-made, revert-v2c, move-stale-cli, copy-stale-cli, revert-stale-cli (cli-m63-transfer) and force-cli-live (cli-rm-force), each at its path and direction.

### Not credited

- `cli.command.move, cli.command.copy`: The synopsis ends `[--dry-run]`, which stays refused until PLATFORM's additive preview on `POST move` and `POST copy`. Everything else in both sentences is now shown: the external id kept (`show-moved-transfer`) and cleared (`show-copy-ext`), the provenance (`history-copy-ext`, `copied_from`), Project and Tags by name in the destination (`show-moved-transfer`, `show-copy-project`).
- `cli.command.rm`: Plain `rm`, `--with-dependencies` and the Markdown confirmation are in neither Scenario.
- `http.tasks.purge`: Everything but the Snapshot clauses is shown in `cli-rm-force`; the three Snapshot clauses are shown in `cli-rm-force-snapshots` ([M6-3-cli-snapshots.md](M6-3-cli-snapshots.md)). The credit is one separate diff to the L2, with the Scenario cell staying `cli-rm-force`.
- `cli.flag.move.dry-run, cli.flag.copy.dry-run`: Refused until the server previews (ruling A, D1).
- `the other per-command flag rows of move, copy and revert (`--format`, `--profile`, `--credential-profile`, `--status`, `--today`, `--overdue`, `--inbox`, `--help`, `--version`, `--db` and the rest)`: Not claimed: no step shows their whole sentence.

## §9: structure review and post-implementation review

Ranked by impact.

1. **`apps/cli/src/task-transfer.ts` (436 lines) does five jobs**: the command,
   the argument checks (`transferProblem`), the per-Task refusal mapping
   (`refusedResult`), the batch report and its Markdown (`transferReport`,
   `transferText`), and the query-then-write `run`. Each part is pure and tested
   except `run`. A split into `transfer-report.ts` and `task-transfer.ts` is a
   pure move; not done, because the report was the last thing changing.
2. **The `run` in `task-transfer.ts` is not unit-tested.** Its three
   integration points (the fresh write scope, `higherPosition`, `sparse`) are
   reached by the Oracle, which is the intended level; a unit test would need a
   client-core fixture server. Medium.
3. **`oracle-volatility.ts` is still 785 lines** (the L2 recorded it in the
   M5-6 report, Task `f274155c`); this unit does not touch it.
4. **A step id shared by an HTTP and a CLI plan** (`move-mover`,
   `copy-same-profile`) is resolved by the step's surface. A one-line rule with
   a test, but a trap for the next plan author. Low.
5. **The classifier's plan table is generated from the step lists**
   (`gen-plans.py`, in the git-ignored evidence folder) but checked in by hand.
   A drift between a Scenario and its plan fails the Scenario test, so it is
   caught, not prevented. Low.
6. **The Revert lookup reads a stream that is called "legacy"** and only for the
   bounded case above. When the server serves an operation read by sequence this
   code goes; the note is in `operation-read.ts`. Medium, scheduled by a
   PLATFORM follow-up if one is filed.
7. **The Scenario generator is outside the repository** (`gen-cli.ts`,
   `gen-plans.py`, `replay-cli.ts` in the git-ignored evidence folder), and it
   is where the tie flaw lived. Its rules are now in this report (the tie
   table) and its product is pinned by tests; the tool itself is not reviewable
   by the next worker. Medium: a tracked `harness/scripts` home is the fix.

Post-implementation review: the commands are complete for every arm the
Scenarios drive; a new caller finds `todo move`, `copy`, `revert` and
`rm --force` in `todo --help`'s command index and gets candidate 15's usage
text for each refusal. Form follows function: one write per Task, no replay,
failure printed once. The core abstraction (`scopedTask` with a fresh write
scope after a query) works but has a trap: a Task query ends the scope that was
bound before it. A comment says so at `run`; the next caller of `queryTasksIn`
needs the same care.

## Friction log

Entries 34 to 40 of `possible-improvements.md` (this unit): the unleased full
`pnpm check`; wrong timestamps in my messages; `git checkout <file>` that
reverted an uncommitted fix while a mutant was being undone; a deletion chained
with a command (three times); and, at the end, the generator's equal-string
ties and the `rm -f /dev/null` fragment I typed into a window launch.
## Gate and budget

- Gate: I ran the full `pnpm check` once, unleased, at `65a1f45d` (01:46:11 to 01:46:36 -05, exit 0). Since then every window ran the whole harness suite under a lease (482 tests green at `7c5a7853`); apps/cli 59 tests passed. The final head needs `scripts/gate-clean-clone.sh <sha>` by a non-author. I ran the non-author gate the L2 asked for on its guard commit `50a9c8ee`: exit 0.
- Files added to `packages/domain`: none. Spans and budget rows added: none (every request uses the CLI's existing request Span).

## Cleanup

The builds under `.scratch/evidence/M6-3-cli/builds` (c15 and the rewrite) stay
until the L2 accepts the unit, then are removed file by file by literal path.
Two output folders of a few KB under the session scratchpad
(`m63-help.*`, `m63-help2.*`) stay by the L2's decision.

## Not shown

- The older-checksum arm and the Snapshot clauses of `http.tasks.purge`.
- `cli.command.move`, `cli.command.copy` until the server previews; `cli.command.rm`.
- The selection flags `--today`, `--overdue`, `--inbox`, `--status` beyond the
  refusal, and the `--help` / `todo schema` bytes.
- A third level of proof for anything: nothing here was used by hand.
