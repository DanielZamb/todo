# M6-3 CLI activation: Move, Copy, Revert and `rm --force` (`bbc3bbd9`)

Branch `surfaces/m6-3-cli-activation`, from `line/surfaces` `8f5753f6` (merge
commit `31d71d0d` before the first compile). The comparison target is candidate
15 at `d9a9ef9a`, compiled. The rewrite under test is this branch, compiled at
`ff299d16` for the final pairs. The head SHA of the unit is in the hand-off
message, because a report cannot cite the commit that holds it.

## Status

| What | State |
| --- | --- |
| `todo move`, `todo copy`, `todo revert`, `todo rm --force` in apps/cli | Done. Each write is one dispatch through client-core, never replayed. |
| Two-sided Scenarios `cli-rm-force` (36 steps) and `cli-m63-transfer` (77 steps) | **`matched` twice each** on the compiled builds, 0 unwitnessed (below). |
| `--dry-run` on move and copy | Refused with `not_yet_available` before any request (ruling D1). The two steps stay `different`, so they are not in the Scenario. |
| Credit proposal | Below. Nothing in the Ledger is edited. |
| Arms that would close more rows | Listed in the proposal; not run. |
| The older-checksum arm (the last item) | **Not started.** It needs a Snapshot driver step and two more generation cycles. |
| Harness mutants | 17 of 20 red in the bundle; tests for the other three are committed (`e671aacc`) and wait for one short window. |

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
three generation runs, each with the requests only and no expectations, then the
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
| **opposed, `cli-rm-force` run 1** | 02:35:22 | `ff299d16` / `ff299d16` | 36 / 36 | `29018f7f8750884bf7fc635bc99c31b2fd10555655a829a5b437dc17fb73c24a` | **`matched`**, 0 unwitnessed: 53 ledger, 31 capture, 335 binding, 20 normalization, 27 bytes |
| **opposed, `cli-m63-transfer` run 1** | 02:35:55 | same | 77 / 77 | `595745b3d8949bd88ca518040b8f8c00f5bba7d6b635fa2a594313b78938565a` | **`matched`**, 0 unwitnessed: 129 ledger, 56 capture, 179 binding, 16 bytes, 69 normalization |
| **opposed, `cli-rm-force` run 2** | 02:36:12 | same | 36 / 36 | `c93bc8c9fec6d03790664483f3918e6487dd69730339f58cdf463d1a2c241fe7` | **`matched`**, same counts |
| **opposed, `cli-m63-transfer` run 2** | 02:36:42 | same | 77 / 77 | `41412f1fad1468171d341b60c5e3d48dfb598a8a5cc2eda9de79ed614651cdd2` | **`matched`**, same counts |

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

No finding needed more than two fix rounds (#5 took two).

## The Scenarios

`cli-rm-force`: 36 steps. The fixture (anchor, source Task with an external id,
a Project, two Tags, an ordinary file and a managed image, a dependent Task), a
Copy of the source before the Purge, then the Purge arms in the order
no credential, absent Profile, reader, absent Task, live stale (JSON and
Markdown), live current, live `--dry-run`, Delete over HTTP, no Version, deleted
stale, owner preview (JSON, Markdown), writer preview, unscoped preview, the
History after the previews, files before, writer apply, files after, the History
after the Purge, `revert` of the Delete, the explicit read (404), the Copy's
read, the Purge again (exit 3), a Delete that reuses the Delete fingerprint
(404), and **last** the arm where a Token of another Profile asks to purge.

`cli-m63-transfer`: 77 steps. Move and Copy of single and several ids and of
filters (`--project`, `--tag`, `--priority`, with decoys that must not match),
explicit and stale Versions, same Profile, absent destination, absent Task, no
`--to`, nothing selected, a bad `--status`, a collision of external ids,
Occurrences of a Series, a failed batch that still stamps its position; Revert
of a Move, of an edit with an attachment, of a recoverable Delete, stale,
unknown, bad Version and bad seq, with `show` before and after the restore.
**Last:** the four arms where a credential cannot reach or write a Profile.

Left out, and why:

| Left out | Why |
| --- | --- |
| `move --dry-run`, `copy --dry-run` | The rewrite refuses until the server previews (D1). The compiled packaged proof asserts the refusal. |
| `copy-related-md`, `copy-series-md`, `copy-ext-second-md`, `revert-move-md` | Their output holds an id or an instant that no earlier step shows; the Scenario format cannot bind it. The JSON of each is in. |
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

## Proof levels (§8)

| Behaviour | Looks right in a capture | Logic passes | Used for real |
| --- | --- | --- | --- |
| Purge refusals, preview, apply, History redaction, files | Probe bytes of both builds | apps/cli unit tests with literal bytes (`task-purge`, `task-transfer`, `task-revert`, `task-view-attachments`, `operation-read`: 57 tests) and 37 mutants | The two opposed pairs on compiled builds; **not** the owner's own use |
| Move and Copy (rows, refusals, selection, Series) | Same | Same, and the classifier/Scenario tests (68 harness tests) | Same |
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

Harness: 20 mutants of the classifier, the matcher, the witness specs and the
plan table, in the bundle of 02:34 to 02:36 (`mutants-harness.jsonl`). 17 red.
`cli-leaf-text-has-rules`, `cli-leaf-any-output-path` and
`revert-row-wrong-status` survived; tests for them are in `e671aacc` and one
short window reruns those three with their files.

## Skips

None. No test is skipped or conditional. The `--dry-run` steps and four Markdown
steps are not skipped: they are not in the Scenario, for the reasons in the
table above.

## Shared files

One shared diff, approved by the L2 before it was committed: the classifier and
the witness specs. `witness-specs.ts` is 598 lines. `witnessHasEvidence` takes
any case of a row that shares the pointer and the step's own status; a test and
a mutant show a single-status row still refuses the other statuses.

## Credit proposal (nothing edited)

Every row below is quoted whole, with the steps that show it. For a proposed row, the Scenario id cell would change to `cli-rm-force` or `cli-m63-transfer`, and an `evidence.json` entry would cite this report and the four result hashes, as for M5-6 and M6-3's HTTP rows.

### Proposed now: shown in full

#### `cli.flag.rm.force`

> Pass --force to todo rm. Choose Purge instead of recoverable Delete. Assert History redaction and confirmation or preview behavior. For Purge, read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch. Send the command through client-core/server and check that the explicit read no longer finds the Task after Purge.

Shown by: `force-live-current` (a live Task: exit 2 `update_failed`, "validation", with `latest`); `force-owner-preview`, `force-owner-preview-md`, `force-writer-preview`, `force-unscoped-preview` and then `history-after-preview` (the History is the one from before the previews); `force-writer-apply` (`status: deleted`); `history-deleted` (an HTTP read of the deleted Task, whose current Version 4 is the `to_version` of its `TaskDeleted` row) and `force-no-version` (the CLI reads that Version itself and says "pass --expected-version 4"); `history-purged-cli` (every row `TaskHistoryRedacted`, kinds and positions kept); `show-source-purged-cli` (the explicit read is 404) and `force-already-purged` (exit 3).

#### `http.operation.tasks.copy`

> Copy a Task across Profiles, then compare source and target ids, attachment status, and plain Task result for an Occurrence.

Shown by: `copy-related`, `copy-ext-first`, `copy-by-project` (source and target ids are different ids); `copy-source-cli` then `show-copy` (the Copy lists its two attachments, with its own managed image path) and `files-before-purge` / `files-after-purge` (the Copy's image still exists after the source's Purge: `[true,true,true]`, then `[false,true,true]`); `copy-series` (an Occurrence prints `occurrence_as_plain_task: true`).

#### `http.operation.tasks.revert`

> Revert a committed operation with current Version. Check restored state, returned Task and typed refusal for a stale or redacted change. Exercise Task Restore by reverting a recoverable Delete. Read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch, then send Revert through client-core/server. Assert the restored Task reenters the synced view.

Shown by: `create-x`, `delete-x`, `history-x` (the deleted Task's Version 2 and the operation's sequence, read over HTTP outside Bootstrap/Patch); `show-deleted` (CLI, exit 3); `revert-restore` (CLI through client-core, the Task returns at Version 3); `show-restored` (exit 0: the restored Task is in the synced view); `revert-stale` and `revert-att-stale` (exit 4 `occ_conflict`, with the actual `latest`); `revert-purged` (a redacted change: exit 3, candidate 15's own text). The typed 422 `task_purged` for a redacted change is the HTTP Scenario's `revert-redaction`, matched earlier.

#### `cli.flag.move.to`

> Pass --to to todo move. Resolve the destination Profile and keep the source distinct.

Shown by: `move-mover` (a name resolves to the Profile), `move-same-profile` (exit 2 "--to must name another Profile"), `move-missing-destination` (exit 3), `move-no-to` (exit 2 "--to <profile> is required").

#### `cli.flag.copy.to`

> Pass --to to todo copy. Resolve the destination Profile and keep the source distinct.

Shown by: `copy-related` (a name resolves to the Profile), `copy-same-profile` (exit 2, outcome `validation`, "Copy needs a different Profile."), `copy-other` (exit 3, a credential that cannot reach the Profile).

#### `cli.flag.move.expected-version`

> Run with the correct and stale positive Version and compare results. Omit the option and assert the current Task Version is used.

Shown by: `move-explicit` (`--expected-version 1` on a Task at Version 1: moved); `move-stale`, `move-stale-att` (stale: outcome `conflict`, `current_version`, exit 4); every Move without the flag (`move-mover`, `move-by-project`, …) uses the Task's current Version and succeeds.

#### `cli.flag.copy.expected-version`

> Run with the correct and stale positive Version and compare results. Omit the option and assert the current Task Version is used.

Shown by: `copy-explicit` (correct), `copy-stale`, `copy-stale-md` (stale, exit 4); every Copy without the flag uses the current Version.

#### `cli.flag.move.project`

> Pass --project to todo move. On add/edit set or create the Project by name. On read/transfer match the exact Project name.

Shown by: `move-by-project`: `--project m63-proj-ab` moves only the Task of that Project, not the two Tasks of `m63-proj-a` (an exact name, not a prefix).

#### `cli.flag.copy.project`

> Pass --project to todo copy. On add/edit set or create the Project by name. On read/transfer match the exact Project name.

Shown by: `copy-by-project`: `--project m63-proj-a` copies the two Tasks of that Project and not the one of `m63-proj-ab`.

#### `cli.flag.move.priority`

> Pass --priority to todo move. Set or match P1 through P4. Add defaults to P3.

Shown by: `move-by-priority`: `--priority P1` moves the two P1 Tasks and no other.

#### `cli.flag.copy.priority`

> Pass --priority to todo copy. Set or match P1 through P4. Add defaults to P3.

Shown by: `copy-by-priority`: `--priority P1` copies the two P1 Tasks and no other.

#### `cli.task-version.revert.task`

> Populate revert /task and assert it contains version equal to the Task's concurrency Version and neither candidate field. Edit a fixture Task to version: 2 and successfully write with --expected-version 2. Compare stale refusal code, exit, text and intent fields separately. For the Task Restore branch, obtain the current deleted Task through its own authorized HTTP read outside Bootstrap/Patch, then Revert the recoverable Delete through client-core/server.

Shown by: `revert-move`, `revert-restore` (the Task Restore branch: the deleted Task read over HTTP at Version 2, Reverted through client-core with `--expected-version 2`) and `revert-att`, each with `version` and neither candidate field; `revert-stale` compares the stale refusal's code, exit, text and intent apart.

### Not proposed: a clause of the sentence is not shown

#### `cli.task-version.move.details.latest`

> Populate move /details/latest and assert it contains version equal to the Task's concurrency Version and neither candidate field. Edit a fixture Task to version: 2 and successfully write with --expected-version 2. Compare stale refusal code, exit, text and intent fields separately.

Shown: `move-stale`, `move-by-filter` and `move-stale-att` show `/details/latest` with `version` and neither candidate field, and the stale refusal's code, exit, text. **Not shown:** A Task edited to Version 2 and a successful `--expected-version 2`. My Move arm writes at Version 1. **To close it:** add a Task edited to Version 2 and `move --expected-version 2`.

#### `cli.task-version.copy.details.latest`

> Populate copy /details/latest and assert it contains version equal to the Task's concurrency Version and neither candidate field. Edit a fixture Task to version: 2 and successfully write with --expected-version 2. Compare stale refusal code, exit, text and intent fields separately.

Shown: `copy-stale` shows `/details/latest`. **Not shown:** The same Version 2 write. **To close it:** add `copy --expected-version 2` on a Task edited to Version 2.

#### `cli.task-error-version.revert.latest`

> Revert a real committed operation with a stale expected Version. Assert occ_conflict, exit 4 and the actual latest Task. Assert the Task at /details/latest exposes version and neither entity_version nor row_version. Include an edited fixture at literal version: 2 and prove --expected-version 2 succeeds. Use a stale-version Task Restore case too. Read the deleted Task through its own authorized HTTP read outside Bootstrap/Patch.

Shown: `revert-stale` and `revert-att-stale` show `/details/latest` and the stale Task Restore case, with the deleted Task read over HTTP. **Not shown:** An edited fixture at Version 2 with `--expected-version 2` succeeding; `revert-att` is at Version 3. **To close it:** add an edit to Version 2 and a `revert --expected-version 2` of that edit.

#### `cli.task-error-version.rm.latest`

> Use a stale positive expected Version and a separate omitted Version. Assert the old error code, exit and guidance for each, with current_version: 2. Assert the Task at /details/latest exposes version and neither entity_version nor row_version. Include an edited fixture at literal version: 2 and prove --expected-version 2 succeeds. For stale Purge, obtain the deleted Task through its own authorized HTTP read outside Bootstrap/Patch before sending the command through client-core/server.

Shown: `force-live-stale`, `force-no-version`, `force-deleted-stale`, `force-live-current`, `force-live-dry-run` show `/details/latest` at exit 4 and exit 2, a stale and an omitted Version, and the deleted Task read over HTTP before the Purge. **Not shown:** `current_version: 2` and an edited fixture at Version 2 with `--expected-version 2` succeeding. My Purge fixture is at Version 4. **To close it:** add a small Task deleted at Version 2 with a stale (1), an omitted and a correct (2) Purge.

#### `cli.flag.move.tag`

> Pass --tag to todo move. On add/edit supply Tag names (repeatable), and on read/transfer match case-insensitively after trimming.

#### `cli.flag.copy.tag`

> Pass --tag to todo copy. On add/edit supply Tag names (repeatable), and on read/transfer match case-insensitively after trimming.

Shown: `--tag` with the exact name: `move-by-filter`, `copy-by-tag`. **Not shown:** "match case-insensitively after trimming": no arm passes a differently cased or padded name. **To close it:** add `--tag " M63-Tag-A "` arms.

#### `cli.flag.revert.expected-version`

> Pass --expected-version to todo revert. Pass the stated positive Task Version. Check successful write, missing or invalid Version, and stale Conflict with the current Version. For Task Restore, take the expected Version from the deleted Task's dedicated authorized HTTP read outside Bootstrap/Patch.

Shown: `revert-restore` (success), `revert-bad-version` (an invalid 0), `revert-stale` (stale, with the current Version), the Task Restore Version from the HTTP read. **Not shown:** "missing": no step runs `revert <seq>` with no flag. **To close it:** add `revert 1` with no `--expected-version`.

#### `cli.command.move`

> Move Tasks to another Profile. Move keeps the external id and rejects an id already present in the destination. Project and Tags resolve by name. Occurrences become plain Tasks. Test the documented positional order, defaults and output of todo move <id>... --to <profile> [--dry-run].

#### `cli.command.copy`

> Copy Tasks to another Profile. Copy clears the external id and records source provenance; the destination must be a different Profile. Project and Tags resolve by name. Occurrences become plain Tasks. Test the documented positional order, defaults and output of todo copy <id>... --to <profile> [--dry-run].

Shown: Positional ids (several in one call), defaults, JSON and Markdown output, refusals, an Occurrence becoming a plain Task, the destination's external-id collision. **Not shown:** The synopsis ends `[--dry-run]`, which stays refused (ruling A). "Keeps" and "clears the external id", "records source provenance" and "Project and Tags resolve by name" are not read back from the destination. **To close it:** L2 ruling: does the row wait for `--dry-run`? If not, add HTTP reads of a moved and a copied Task in the destination.

#### `cli.command.revert`

> Revert an accepted operation against the current Task Version. Test the documented positional order, defaults and output of todo revert <seq> --expected-version N. Exercise Task Restore by reverting a recoverable Delete. Read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch, then send Revert through client-core/server. Assert the restored Task reenters the synced view.

Shown: The positional order, the default Version 0 refused, JSON output, the Task Restore with the HTTP read and the restored Task in the synced view. **Not shown:** The default Markdown output of a successful Revert (its updated time is new, with no earlier step to bind it). **To close it:** L2 ruling: JSON as the shown form, or leave open.

#### `cli.command.rm`

> Delete a Task recoverably. Use --force to Purge an already deleted Task. History keeps operation metadata and erases content on Purge. Test the documented positional order, defaults and output of todo rm <task-id> --expected-version <N> [--with-dependencies] [--dry-run] [--force]. For Purge, read the deleted Task and its current Version through a dedicated authorized HTTP read outside Bootstrap/Patch. Send the command through client-core/server and check that the explicit read no longer finds the Task after Purge.

Shown: `--force` and its `--dry-run`. **Not shown:** A plain `rm <id> --expected-version N`, `--with-dependencies` and the Markdown confirmation are in neither Scenario. **To close it:** plain `rm` arms (they need a classifier rule for the Delete fingerprint in CLI JSON): not planned in this unit.

#### `http.tasks.purge`

> Compare the stock CLI to the sanctioned major-1 POST /profiles/{profile}/tasks/{task}/purge with required from_version and optional dry_run. Exercise the Owner Session and matching or unscoped read-write Tokens. Check 401/403, ProfileNotFound, missing or purged Task 404 without latest, stale Version 409 with full latest including deleted_at, and current live Task 422 InvalidTask with validation, exit_code 2, exit_meaning validation or usage, and latest. Preview returns generated_at, would_purge and dry_run true with no effects. Apply returns generated_at and deleted with the shared optional committed position. Both successes omit Task. Confirm Version through scoped History, then check History and Snapshot redaction, the redacted pre-purge Snapshot, source managed-file removal and survival of external and copied files.

Shown: Everything except the two Snapshot clauses: Owner Session and matching or unscoped Tokens, 401/403, ProfileNotFound, missing or purged Task 404 without `latest`, stale 409 with `latest` and `deleted_at`, the live Task 422, preview and apply, Version through scoped History, History redaction, managed-file removal and the survival of external and copied files. **Not shown:** "Snapshot redaction, the redacted pre-purge Snapshot": no step reads a Snapshot. **To close it:** credit after the Snapshot arm (the last item of the brief, M6-4's `/snapshots`), or L2 splits the row.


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

Post-implementation review: the commands are complete for every arm the
Scenarios drive; a new caller finds `todo move`, `copy`, `revert` and
`rm --force` in `todo --help`'s command index and gets candidate 15's usage
text for each refusal. Form follows function: one write per Task, no replay,
failure printed once. The core abstraction (`scopedTask` with a fresh write
scope after a query) works but has a trap: a Task query ends the scope that was
bound before it. A comment says so at `run`; the next caller of `queryTasksIn`
needs the same care.

## Friction log

Entries 34 to 37 of `possible-improvements.md` (this unit): the unleased full
`pnpm check`; wrong timestamps in my messages; `git checkout <file>` that
reverted an uncommitted fix while a mutant was being undone; a deletion chained
with a command.

## Gate and budget

- Gate: I ran the full `pnpm check` once, unleased, at `65a1f45d` (01:46:11 to 01:46:36 -05, exit 0; the L2's lease record shows nothing else held 14310 then). I have not run it on a later head, and I run no clean-clone gate; the final head needs `scripts/gate-clean-clone.sh <sha>` by a non-author.
- Filtered runs at the head: apps/cli 57 tests passed; the harness bundle: 6 files, 68 tests passed; `check-structure` ok; Biome clean for the files of this unit.
- Files added to `packages/domain`: none. Spans and budget rows added: none (every request uses the CLI's existing request Span).

## Cleanup

The builds under `.scratch/evidence/M6-3-cli/builds` (c15 and the rewrite) stay
until the L2 accepts the unit, then are removed file by file by literal path.
Two output folders of a few KB under the session scratchpad
(`m63-help.*`, `m63-help2.*`) stay by the L2's decision.

## Not shown

- The older-checksum arm, the Snapshot clauses of `http.tasks.purge`.
- The selection flags `--today`, `--overdue`, `--inbox`, `--status` beyond the
  refusal, and the `--help` / `todo schema` bytes.
- A third level of proof for anything: nothing here was used by hand.
