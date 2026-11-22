# M6-3 canonical Scenarios: Move, Copy, Revert and the Purge reads

Branch `surfaces/m6-3-scenario`, from `line/surfaces` `0b18b911`. The comparison
target is candidate 15 at `d9a9ef9a`. The rewrite under test is main
`b439251c`, which carries M6-3's product (Move, Copy, Revert, Purge, Store v9).
The head SHA of this unit is in the hand-off message, because a report cannot
cite the commit that holds it.

Three Scenario files and one documented arm. Everything the harness needs sits
in my own files, plus one shared registry diff that the L2 approved (see
[Shared files](#shared-files)).

| File | Builds | Role | Credit |
| --- | --- | --- | --- |
| [`http-m63-transfer.json`](../../harness/scenarios/http-m63-transfer.json) | candidate 15 and the rewrite, two-sided Oracle | Move, Copy, Revert, the delete/restore flow, and the same-surface reads around Purge. | The three HTTP operations and six Version rows, after PLATFORM's two matched pairs. |
| [`http-m63-purge-contract.json`](../../harness/scenarios/http-m63-purge-contract.json) | the rewrite alone | Literal regression of the 2026-11-21 21:42 Purge contract. **Single-build evidence, not parity.** | None. |
| the older-checksum arm | | Documented below; no file. | None. |

`http.tasks.purge` is **not credited here**. Its oracle is candidate 15's
`todo rm --force`, so the row waits for the CLI activation unit (P1 `bbc3bbd9`),
which compares CLI to CLI. The Purge in `http-m63-transfer` is fixture setup.

## Method

PLATFORM's archived candidate 15 run (`stock.mjs`, manifest `87398e5f…7197f`, 51
HTTP and 17 CLI records, hashes re-computed before use) gave the arms and the
order of the first draft. The Scenario was then built from live bytes, not from
that archive:

1. **Probe first.** A copy of the Scenario with requests only, no expectations,
   ran on both compiled builds. A masking diff labelled every id, instant, actor
   and path by where it first appears, so a different order or relationship
   shows, not only a different value.
2. **Generate from the candidate's live observations** of the final request list,
   one expectation per leaf: ids, instants and actors become captures and
   bindings, or normalizations when nothing reads them again.
3. **Replay without a server.** Both builds' recorded observations went through
   the Oracle with the Scenario: `matched`, 0 unexpected, 0 unwitnessed.
4. **Run it live.** `matched` on the first canonical run.

Why a probe before literals: `expect` is asserted on both builds, and a first
live attempt with the stock numbers would have stopped at the first difference
and hidden the rest. The probe found the setup, ordering and clock facts below
in four 10 to 14 second runs.

## Oracle runs

All runs: §5 (`sandbox-exec`, five Node controls), candidate 15 `d9a9ef9a`, the
rewrite compiled from a clean clone of main `b439251c`, offline. Each build has
its own scratch HOME, Store and server. Every run ended with each group at
`remaining 0`, the scratch root released, 14310 empty and only the owner's
server running.

| Run | Time (-05) | Harness SHA | Exit | Result sha256 | What it showed |
| --- | --- | --- | ---: | --- | --- |
| probe 1 | 00:48:34 to 00:48:48 | `31565864` | 1 | `e004d31a…c370f5` | Candidate stopped at step 28: its own 400 body fails its own served schema. Rewrite stopped at a History index of mine. Candidate positions were 1 higher from the first write. |
| probe 2 | 00:50:36 to 00:50:50 | `632b100c` | 1 | `1ed926f1…941313` | After the setup fix, both builds ran 54 of 54; every position equal; 18 leaves differ. |
| probe 3 | 00:53:41 to 00:53:55 | `632b100c` | 1 | `460e2faa…7a7180` | The stale Revert of the Delete returned 409 with `latest` on both builds. |
| probe 4 | 01:02:12 to 01:02:22 | `e3acd9fa` | 1 | `e86cf907…2756bb` | Single-edge fixture: 53 of 53 on both; no list differs in order. |
| **canonical** | 01:06:13 to 01:06:24 | `88a7c69f` | **0** | `75bbec0e…50a83a` | **`matched`**, 53 of 53 on both builds, 0 unexpected, 0 unwitnessed: 102 ledger, 49 capture, 1,259 binding, 7 normalization, 4 bytes. |
| contract probe | 01:08:39 to 01:08:44 | `d492b839` | 0 | `8ae5e8ff…56240e` | Rewrite alone, 30 of 30; every arm matches the ruling. |
| contract run | 01:13:24 to 01:13:29 | `8b8523a0` | 0 | `acb80262…1f72ea6` | `http-m63-purge-contract` on the rewrite alone: `passed`, 30 of 30. |

Probes 1 to 4 exit 1 because they have no expectations: their verdict is
`different` or `incomplete` by design. They are not evidence of a defect.

Two PLATFORM pairs on compiled main are still to come; their results, not
these, unlock the credit.

## PLATFORM's two pairs

PLATFORM ran two independent pairs on compiled main `e24dda37` (the merge of this
unit's harness) against candidate 15 `d9a9ef9a`, from a clean clone, under §5,
after its non-author gate on that SHA exited 0. The result files are in
PLATFORM's line worktree, `.scratch/l2/m63-pairs/pair1` and `pair2` (local).

| Pair | Scenario | Time (-05, 2026-11-22) | Verdict | Result sha256 |
| --- | --- | --- | --- | --- |
| 1 | `http-m63-transfer` | 01:21:59 to 01:22:11 | `matched`, 53 of 53 | `199e1ea039ddfc046c0518ae5940ac150c3b9f87ec616b666940b83a15fb7e15` |
| 1 | `http-m63-purge-contract` | 01:22:11 to 01:22:16 | `passed`, 30 of 30 | `28c2c65107ca7a812c13a9e6f3a2997754e5e60603f752cb7b3cb654bcc1533e` |
| 2 | `http-m63-transfer` | 01:22:27 to 01:22:37 | `matched`, 53 of 53 | `720d86464ee42fa90c6e98455e32c9537d3afbe1e5600ede36a46e9f3dbba523` |
| 2 | `http-m63-purge-contract` | 01:22:38 to 01:22:43 | `passed`, 30 of 30 | `a1e530d7d2208e4a141ba320866355dc7cbc80f40f26c20e5233b98f9b31128a` |

(The log times are UTC minus five hours; the logs print `06:21:59` to `06:22:43`
UTC.)

**Credited** (the credit commit sets each row's Scenario id cell to
`http-m63-transfer` and adds an `evidence.json` entry citing this report and the
two transfer hashes):

| Row | Policy | Proof sentence shown by |
| --- | --- | --- |
| `http.operation.tasks.move` | parity | `move-mover`, `history-source-after-move`, `history-destination-after-move`: the Move with its expected Version, the source's departure, the destination's arrival and the removed Dependency |
| `http.task-version.tasks-move.200.body`, `.409.latest` | approved difference | `move-mover`; `move-wrong-version` |
| `http.task-version.tasks-copy.200.body`, `.409.latest` | approved difference | `copy-source`; `copy-deleted-stale` |
| `http.task-version.tasks-revert.200.body`, `.409.latest` | approved difference | `revert-move` and `revert-delete` (the Restore branch, after the History read); `revert-delete-stale` |

**Not credited, with the reason.** The proof sentences of two operation rows go
beyond what the Scenario shows:

- `http.operation.tasks.copy` also requires "plain Task result for an
  Occurrence". No step copies an Occurrence.
- `http.operation.tasks.revert` also requires sending the Revert "through
  client-core/server" and asserting that the restored Task "reenters the synced
  view". The Scenario sends it over HTTP and reads History, not the Patch feed.

Both stay open. A Series Occurrence copy step would close the first; the CLI
activation unit, which runs through client-core, is the natural place for the
second.

## What the probes found about the builds

1. **Owner Session.** An Owner Session made over HTTP is an operation on
   candidate 15 and not on the rewrite, so candidate positions were one higher
   from the first write (8 against 7). The candidate's Owner now comes from its
   CLI login, as in the stock run, which creates no operation. After the change
   every `operation_position.seq` and History `seq` is equal on both builds
   across all 53 steps. This includes the rejected rows both builds record for
   refusals.
2. **Edge lists follow random ids.** Both builds list a Task's `removed`,
   `added` and `replay` Dependency edges sorted by `dependent_id`, and Task ids
   are random. With two edges the roles lined up in one run and not in the next
   (candidate `[transfer, related]`, rewrite `[related, transfer]`). With one
   edge the order cannot arise, so the source Task keeps only its INBOUND edge
   from `related` (the one the redaction rules need). `mover` keeps its outgoing
   edge for the Move and Revert arms. **This is a fixture choice**, and the
   order fact is what justifies it.
3. **Fingerprint.** `dependency_fingerprint` on Delete is SHA-256 of
   `JSON.stringify` of the edges `{profile_id, dependent_id, blocker_id}`
   sorted by profile, dependent, blocker. Both builds use it (candidate 15
   `packages/domain/src/dependency-delete.ts:4-17`, the rewrite
   `packages/store/src/append/resolve-delete.ts:60-73`). It is a hash over
   allocated ids, so it differs per build.
4. **Candidate 15's own 400 body fails its own schema.** `DELETE …?force=true`
   returns `invalid_query`, and its `generated_at` does not satisfy the served
   schema, so the HTTP Driver refuses it. The arm tests DELETE, not an M6-3
   operation, and is dropped. It stays a candidate 15 fact.
5. **Not asserted: two timing relationships.** The rewrite stamps the Purge
   History row's `occurred_at` with the same instant as the Purge receipt's
   `generated_at`, and the Project row inside a History event
   (`event.project`, `event.replay.projects`) with the Task's own `created_at` or
   the Copy's `updated_at`. Candidate 15 samples each clock independently. Both
   are normalized or captured at first appearance, and later reads are checked
   against each build's own first sample. The Scenario does not assert the
   rewrite's coincidence and does not call it a difference.

## `http-m63-transfer`: steps and intent

Two Profiles `m63-a` and `m63-b`, one Owner Session and four Tokens (`writer`,
`reader` and `other` read-write on `m63-b`, `unscoped`), issued by the side
adapter in a fixed order on both builds. The Scenario never holds a Token: its
inputs name an alias, and the driver substitutes the credential. Task ids,
Versions and History positions are addressed by bindings from earlier steps.

| Steps | Intent |
| --- | --- |
| `fixture` | The session writes `reference.txt`, the ordinary file the reference Attachment names. |
| `create-anchor`, `create-transfer`, `create-related`, `attach-reference`, `upload-image`, `depend-inbound`, `show-source` | Build the source: a Task with Project, Tags and an external id; an ordinary file reference; a managed image; `related` depends on it. |
| `move-source-scoped`, `copy-destination-scoped` | A Token scoped to one side of a transfer is refused, 403 `profile_scope`. |
| `copy-same-profile`, `move-absent-destination`, `move-absent-source`, `copy-missing-task`, `move-wrong-version` | 422 "Copy needs a different Profile.", 422 for an absent destination, the absent source Profile's 500 `InternalError` (the candidate's behaviour, which the rewrite matches), 404, and a stale Version: 409 with `latest`. |
| `copy-source`, `history-copy` | Copy: a distinct V1 Task in `m63-b`, external id and Occurrence null, new Attachment ids, a managed image of its own, `copied_from` in History. |
| `create-collision`, `move-collision` | A Task with the same external id in `m63-b` makes Move refuse with 422 and the Profile's name and id in the details. |
| `create-mover`, `move-mover`, `history-source-after-move`, `history-destination-after-move` | Move with a Dependency: both History halves, shared `move_id`, adjacent positions, the incident edge removed. |
| `revert-move-denied`, `revert-move`, `history-source-after-revert`, `history-destination-after-revert` | A Token of the wrong Profile cannot Revert; Revert from the departure row is an inverse Move back to `m63-a`. |
| `delete-source`, `history-deleted`, `show-deleted`, `history-deleted-foreign` | Recoverable Delete with Dependencies; the deleted Task is readable only through scoped History; Show is 404. |
| `copy-deleted-stale`, `copy-deleted-current`, `move-deleted-current`, `history-after-refusals` | Refusals on a deleted Task (409, 422, 422) leave rejected rows and the Delete applicable. |
| `revert-delete-stale`, `revert-delete`, `history-after-restore` | A stale Revert of the Delete returns 409 with `latest`; a current one restores the Task. |
| `delete-again`, `history-before-preview` | Delete once more; the Version to confirm comes from the scoped History row. |
| `purge-preview-owner`, `purge-preview-writer`, `purge-preview-unscoped`, `history-after-preview` | **Setup.** Each build previews on its own surface. The History is unchanged. |
| `files-before-purge`, `purge-apply`, `files-after-purge` | **Setup.** Apply as the writer; the managed image goes, the reference file and the Copy's image stay. |
| `history-purged`, `history-retained`, `show-copy-after-purge`, `revert-redaction`, `reopen-purged` | The same-surface reads, compared for real on both builds: every row of the Task is `TaskHistoryRedacted` with its original kind and positions; the related Task redacts only what names it; the Copy survives; Revert of a redacted event is 422 `task_purged`; reopening a purged Task is 404. |
| `purge-route-probe` | `POST …/purge` for a missing Task: candidate 15 has no route (404, no body, no content type), the rewrite answers 404 `NotFound`. |

The Purge steps assert only that the Purge succeeded and what it did to files.
Candidate 15 performs it with `todo rm <id> --force [--dry-run] --direct`, the
rewrite with its additive POST; the reply is observed in one shape
(`{reply: {status, dry_run?, generated_at}}`, the position stripped). The
Scenario's `boundary` says so, and the credit table does not cite them for
`http.tasks.purge`.

Left out on purpose: the stock run's CLI refusal arms (foreign token,
read-only, missing task, live stale and current, deleted stale), because they
are CLI facts (they belong to `bbc3bbd9`), and `snapshot-before` and
`snapshots-after`, because the rewrite serves no `/snapshots` route before M6-4.

## Classifier

[oracle-m63.ts](../../harness/src/oracle-m63.ts) holds every rule;
[oracle-m63-steps.ts](../../harness/src/oracle-m63-steps.ts) and the two plan
tables name every step. A rule applies only to a step that is exactly its plan:
same kind, method, path segments and caller alias, none of those supplied by a
binding. A test changes each of them and finds every rule refused.

It normalizes, captures or ties **only** allocated ids, instants and actors,
the session's own paths, and the Delete fingerprint. Positions, Versions,
status codes, error codes, texts and files stay literal.

| Normalized path | Kind | Why nothing later reads it |
| --- | --- | --- |
| `create-collision /body/id` | uuid | The Task exists only to collide with an external id; no later step names it. |
| `purge-preview-owner`, `-writer`, `-unscoped`, `purge-apply` `/reply/generated_at` | instant | Each receipt samples its own clock. |
| `history-purged /body/15/actor` | actor | The Purge row's Actor is the writer Token's; it appears once. |
| `history-purged /body/15/event/occurred_at` | instant | The Purge row's own clock (see note 5 above). |

Captures (49): 24 instants, 20 ids, 2 managed-image paths, 1 actor, 1 reference
file path and 1 fingerprint; 4 id-bearing texts use the byte language with the
bound id (`show-deleted` and `reopen-purged`, message and `details.recovery`).
Ties (21) join two ids or two instants of one response, such as an update time
to its creation time, or a deletion time to its update time.

| Capture kind | Accepted only when |
| --- | --- |
| uuid, instant, actor | the value has the shape (RFC 3339 UTC with a real date; 32 lowercase hex digits) and sits at a leaf the plan names |
| reference | it equals `<session root>/reference.txt` for this run |
| path | it lies inside this run's canonical session root, normalized, and is not the reference file |
| fingerprint | it equals the SHA-256 of the sorted edges **of the same response's `removed_dependencies`**, which must not be empty; `delete-again` must equal `delete-source` |

## Witnesses

102 Ledger witnesses, all checked against their rows' exact rulings:

| Row | Witnesses | At |
| --- | ---: | --- |
| `http.header.contract-major` | 46 | every HTTP request step: candidate missing, rewrite `"1"` |
| `http.task-version.tasks-create.200.body` | 15 | five Creates |
| `http.task-version.tasks-show.200.body` | 6 | `show-source`, `show-copy-after-purge` |
| `http.task-version.tasks-attach.200.body`, `…uploadattachment.200.body` | 3 + 3 | the reference and the image |
| `http.task-version.tasks-move.200.body` | 3 | `move-mover` |
| `http.task-version.tasks-move.409.latest` | 3 | `move-wrong-version` |
| `http.task-version.tasks-copy.200.body` | 3 | `copy-source` |
| `http.task-version.tasks-copy.409.latest` | 3 | `copy-deleted-stale` |
| `http.task-version.tasks-revert.200.body` | 6 | `revert-move`, `revert-delete` |
| `http.task-version.tasks-revert.409.latest` | 3 | `revert-delete-stale` |
| `http.task-version.tasks-delete.200.body` | 6 | `delete-source`, `delete-again` |
| `http.tasks.purge` | 2 | `purge-route-probe`: `/contentType` and `/body` |

Each Version root has three witnesses: `entity_version` 1 and `row_version` N on
candidate 15, `version` N on the rewrite, with N the same literal. History keeps
`entity_version` and `row_version` on both builds, so it needs none.

The six new Version specs go through the existing `taskVersionHttp`. The
`http.tasks.purge` spec fits only the exact probe request and fixes the
candidate side to `null`. A new optional `addedRoute` beside `droppedRoute`
accepts the witness only when the candidate's probe found the operation
**undeclared** with a 404 and the rewrite's found it **declared**. Tests refuse
the credit when the candidate declares the route, when the rewrite does not,
and when the witness names another request or another candidate literal.

## `http-m63-purge-contract`: the 21:42 ruling, arm by arm

Single-build evidence: the rewrite alone through `runScenario`
([m63-contract.ts](../../harness/scripts/m63-contract.ts)). Candidate 15 has no
route to compare. Every arm below matches the ruling; none is a product finding.

| Ruling item | Arm | Rewrite reply |
| --- | --- | --- |
| Authority: Owner Session, or a read-write Token matching the Profile or unscoped | `arm-no-credential`, `arm-read-only`, `arm-other-profile`; previews as owner, writer, unscoped | 401 `Unauthorized`, 403 `write_scope`, 403 `profile_scope`; 200 `would_purge` for all three |
| Order: Profile | `arm-missing-profile` | 404 `not_found`, no latest |
| Order: Task | `arm-missing-task`, `arm-purged-again` | 404 `NotFound`, no latest |
| Order: Version | `arm-live-stale`, `arm-deleted-stale` | 409 `Conflict` with the full Task; `deleted_at` null for the live one, set for the deleted one |
| Order: live current | `arm-live-current`, `arm-live-current-dry-run` | 422 `InvalidTask`, message `validation`, exit code 2, `latest`, no Task; `dry_run` changes nothing |
| Preview writes nothing | `preview-*`, `history-after-previews` | `{generated_at, status: "would_purge", dry_run: true}`; one new row (the stale refusal, position 20), and the apply at 21: previews took no position |
| Apply | `apply` | `{generated_at, status: "deleted", operation_position: {generation: "initial", seq: 21}}`, no Task |
| Source managed file removed; reference file and copy survive | `files-before`, `files-after` | `[true, true, true]` then `[false, true, true]` |
| Confirmation from the existing History read | `history-confirm` | the Version is the `to_version` of the `TaskDeleted` row (4) |
| History redaction | `history-redacted`, `history-retained-after`, `show-source-purged`, `show-copy-after` | nine rows of the Task redacted with kinds, positions, outcome and reason kept; `related` redacts only the two rows that name the Task; Show 404; the Copy 200 |

Refusals record rejected rows only where they reach the Task (positions 17, 18
and 20). Authority and missing-target refusals and previews record none.

Not observable here: Snapshot redaction and the redacted pre-purge Snapshot. No
`/snapshots` route exists until M6-4. Both stay PLATFORM's packaged suite
(M9a, M9b, M14, M18 in [M6-3](M6-3.md)).

## CLI to HTTP Purge mapping, for the CLI activation unit (`bbc3bbd9`)

Candidate 15's `todo rm --force` exits and prints these. The rewrite's HTTP
reply for the same arm is on the right. Run CLI to CLI there; this table only
shows what to expect once the rewrite CLI is wired to the route.

| Arm | Candidate 15 CLI | Rewrite HTTP |
| --- | --- | --- |
| no stored credential | exit 3, `auth_required`, "No stored credential for credential Profile …" (before any request) | 401 `Unauthorized` `invalid_credential` |
| absent Profile | exit 3, `not_found`, "Profile not found; run todo init --profile <name>" | 404 `not_found`, "Profile not found; choose a Profile from GET /profiles" |
| Token of another Profile | exit 3, `not_found` (the same Profile text) | 403 `Forbidden` `profile_scope` |
| read-only Token | exit 3, `auth_required`, "invalid or expired session" | 403 `Forbidden` `write_scope` |
| missing Task | exit 3, `not_found`, "Task not found in Profile …" | 404 `NotFound` |
| stale Version, live or deleted | exit 4, `occ_conflict`, `details.current_version`, `details.latest` | 409 `Conflict`, `latest` (with `deleted_at` when deleted) |
| live Task at its current Version | exit 2, `update_failed`, "validation", `details.latest` | 422 `InvalidTask`, "validation", `latest` |
| no `--expected-version` | exit 2, `invalid_args`, "--expected-version is required; pass --expected-version N" | a body without `from_version` fails the request schema |
| preview | exit 0, `{dry_run: true, generated_at, status: "would_purge"}` | 200, the same three fields |
| apply | exit 0, `{generated_at, status: "deleted"}` | 200, the same two fields plus `operation_position` |
| already purged | exit 3, `not_found` | 404 `NotFound` |
| older Snapshot manifest with a bad checksum | exit 2, `invalid_snapshot` | 500 `InternalError` "Storage operation failed" |

## The older-checksum arm (documented, not a file)

Chosen over a parked Scenario file because the format has no disabled-step
notion, and a file here would name a step kind no driver runs (a manifest edit)
and a route the rewrite does not serve. It is a Purge fault, so it also belongs
in the CLI-to-CLI Scenario. It needs M6-4's `/snapshots`. Steps and
expectations from PLATFORM's `stock-checksum.mjs` and its confirmed log
(candidate 15, exit 0):

| # | Step | Candidate 15 observation |
| ---: | --- | --- |
| 1 | `POST /snapshots {reason: "m63-existing"}` as owner; note the folder's file names | 200, a Snapshot with an id, `schema_version` 7 |
| 2 | three previews, then History again | History equal to the one before the previews; the folder unchanged; the managed image exists |
| 3 | `POST /snapshots {reason: "m63-newer"}` | 200, a newer Snapshot |
| 4 | count the source Task's rows in each Snapshot (`sqlite3 -readonly <path> "SELECT count(*) FROM tasks WHERE id = '<id>'"`) | 1 and 1 |
| 5 | in the OLDER Snapshot's manifest, replace its `"sha256"` value with 64 zeros | |
| 6 | apply as the writer | CLI exit 2, `invalid_snapshot` (rewrite: HTTP 500 `InternalError`) |
| 7 | counts again | older 1 (unredacted), newer 0 (redacted): the newest is visited first |
| 8 | History again; folder size | History equal to the one after the previews; the folder holds two more files (the failed pre-purge copy is discarded); the managed image exists |
| 9 | restore the manifest, apply, apply again | exit 0, then exit 3 |

The rewrite side is `apps/server/test/packaged-transfer.test.ts:556-573`. To
activate it, the unit adds (a) the `/snapshots` calls, (b) a driver step that
edits one manifest inside the session root, and (c) the two Purge calls CLI to
CLI. No M6-3 test or check refers to it, so M6-4 landing cannot turn any gate
red.

## Credit proposal (nothing edited; PLATFORM's two matched pairs unlock it)

The credit commit changes the Scenario id cell of each row to
`http-m63-transfer` and adds an `evidence.json` entry that cites this report and
both pairs' result hashes, as in M5-6.

| Row | Policy | Shown by |
| --- | --- | --- |
| `http.operation.tasks.move` | parity | `move-mover`, `move-wrong-version`, `move-source-scoped`, `move-absent-destination`, `move-absent-source`, `move-collision`, `move-deleted-current` |
| `http.operation.tasks.copy` | parity | `copy-source`, `copy-same-profile`, `copy-missing-task`, `copy-destination-scoped`, `copy-deleted-stale`, `copy-deleted-current` |
| `http.operation.tasks.revert` | parity | `revert-move`, `revert-move-denied`, `revert-delete`, `revert-delete-stale`, `revert-redaction` |
| `http.task-version.tasks-move.200.body`, `.409.latest` | approved difference | `move-mover`; `move-wrong-version` |
| `http.task-version.tasks-copy.200.body`, `.409.latest` | approved difference | `copy-source`; `copy-deleted-stale` |
| `http.task-version.tasks-revert.200.body`, `.409.latest` | approved difference | `revert-move`, `revert-delete`; `revert-delete-stale` |

**Not credited, with the reason:**

- `http.tasks.purge`: its oracle is the CLI; credit waits for `bbc3bbd9`.
- Every `cli.*` row for `move`, `copy`, `revert`, `rm` and its flags, and the
  `cli.task-version` rows for them: the rewrite CLI does not run those commands
  yet (`bbc3bbd9`).
- The `422` `blockers` and `done-dependents` rows: declared but unreachable, as
  ruled.
- Anything about Snapshots: M6-4.

## Mutants

One source change at a time, the test file that reaches the rule run on the
mutant, and the file restored from its recorded hash (the helper checks the
restore). Records: `.scratch/evidence/M6-3/harness-work/mutants-m63-*.jsonl`
(local). Exit 1 means red, as required.

| Group | Mutants | Red | First-run survivors |
| --- | ---: | ---: | --- |
| Driver and setup (path containment, overwrite, alias refusal, argument and order of the setup, position stripping, dry-run flag, unknown alias) | 12 | 12 | `driver-fixture-accepts-extra`: the refusal test failed for another reason (the second fixture write). A fresh scratch test now isolates it; red on rerun. |
| Classifier, hooks and witnesses (fingerprint step and sort and emptiness; path containment and normalization; id, instant and actor kinds; plan segments, caller and fixed bindings; the hooks' capture test, validator and context; the added-route direction, candidate literal, exact request and missing Version specs) | 19 | 19 | `classifier-fingerprint-empty-accepted`: the old assertion used a hash that could not match anyway. A test now offers the hash of an empty list and requires refusal; red on rerun. |
| Second Scenario id and actor ties | 3 | 3 | none |

| Mutant | File | Test | Exit |
| --- | --- | --- | ---: |
| `driver-file-check-outside-root` | `m63-driver.ts` | `m63-driver` | 1 |
| `driver-file-check-not-normalized` | `m63-driver.ts` | `m63-driver` | 1 |
| `driver-fixture-overwrites` | `m63-driver.ts` | `m63-driver` | 1 |
| `driver-unknown-alias-passes` | `m63-driver.ts` | `m63-driver` | 1 |
| `driver-fixture-accepts-extra` | `m63-driver.ts` | `m63-driver` | 0, then 1 after the test |
| `driver-exists-follows-symlink-absence` | `m63-driver.ts` | `m63-driver` | 1 |
| `setup-second-profile-failure-ignored` | `m63-setup.ts` | `m63-setup` | 1 |
| `setup-token-order` | `m63-setup.ts` | `m63-setup` | 1 |
| `setup-candidate-direct-dropped` | `m63-setup.ts` | `m63-setup` | 1 |
| `setup-position-kept` | `m63-setup.ts` | `m63-setup` | 1 |
| `setup-preview-without-dry-run` | `m63-setup.ts` | `m63-setup` | 1 |
| `setup-rewrite-unknown-alias` | `m63-setup.ts` | `m63-setup` | 1 |
| `classifier-fingerprint-any-step` | `oracle-m63.ts` | `m63-classifier` | 1 |
| `classifier-fingerprint-unsorted` | `oracle-m63.ts` | `m63-classifier` | 1 |
| `classifier-fingerprint-empty-accepted` | `oracle-m63.ts` | `m63-classifier` | 0, then 1 after the test |
| `classifier-path-accepts-reference` | `oracle-m63.ts` | `m63-classifier` | 1 |
| `classifier-path-not-normalized` | `oracle-m63.ts` | `m63-classifier` | 1 |
| `classifier-normalizes-path` | `oracle-m63.ts` | `m63-classifier` | 1 |
| `classifier-tie-across-kinds` | `oracle-m63.ts` | `m63-classifier` | 1 |
| `plan-segments-ignored` | `oracle-m63-steps.ts` | `m63-classifier` | 1 |
| `plan-bearer-ignored` | `oracle-m63-steps.ts` | `m63-classifier` | 1 |
| `plan-fixed-segment-bindable` | `oracle-m63-steps.ts` | `m63-classifier` | 1 |
| `hook-equality-not-captured` | `oracle-volatility.ts` | `m63-classifier` | 1 |
| `hook-normalization-accepts-anything` | `oracle-volatility.ts` | `m63-classifier` | 1 |
| `hook-capture-drops-context` | `oracle-volatility.ts` | `m63-classifier` | 1 |
| `witness-added-route-candidate-unchecked` | `witness-specs.ts` | `m63-added-route` | 1 |
| `witness-added-route-rewrite-unchecked` | `witness-specs.ts` | `m63-added-route` | 1 |
| `witness-added-route-ignored` | `witness-specs.ts` | `m63-added-route` | 1 |
| `witness-purge-body-literal-open` | `witness-specs.ts` | `m63-added-route` | 1 |
| `witness-purge-applies-to-any-task` | `witness-specs.ts` | `m63-added-route` | 1 |
| `witness-revert-specs-missing` | `witness-specs.ts` | `m63-scenario` | 1 |
| `contract-scenario-not-registered` | `oracle-m63-steps.ts` | `m63-contract` | 1 |
| `tie-actor-refused` | `oracle-m63.ts` | `m63-contract` | 1 |
| `tie-actor-refused-unit` | `oracle-m63.ts` | `m63-classifier` | 1 |

(The plan-table mutants name `oracle-m63-steps.ts`, where the matching code
lives; the tables themselves moved to two files afterwards, see Structure.)

## Tests

`m63-driver` (5), `m63-setup` (4), `m63-classifier` (9), `m63-added-route` (4),
`m63-scenario` (8) and `m63-contract` (8): 38 tests with literal values. The
Scenario test pins every refusal arm's status and error, the counts of
captures, ties, normalizations, witnesses and expectations, the Version rows per
step, the single-element edge lists, and the absence of any Token, machine path
or Task id in Scenario data. None of them binds a port.

## Shared files

One diff outside my own files, approved by the L2 before it was committed:

- `harness/src/oracle-volatility.ts`: an import and four blocks keyed on the two
  M6-3 Scenario ids (`isM63Scenario`), the same shape as the M5-6 blocks.
- `harness/ledger/witness-specs.ts`: six Version specs, the probe-only
  `http.tasks.purge` spec, and `addedRoute` beside `droppedRoute`.

`scenario.ts`, `scenario-runner.ts`, `oracle.ts`, the HTTP Driver and
`scenario-task-bindings.ts` are unchanged. No Ledger TSV or `evidence.json` is
edited.

## Structure review (server-core-structure)

One job per file: `m63-driver.ts` is the session's three extra steps and alias
resolution; `m63-setup.ts` is provisioning and each build's own Purge;
`oracle-m63.ts` classifies; `oracle-m63-steps.ts` matches a step to its plan;
`oracle-m63-plan.ts` is the plan type, and `oracle-m63-transfer-plans.ts` and
`oracle-m63-contract-plans.ts` hold one table each. The two plan tables were
first one 691-line file. A move-only script compared the text of both tables
and of the `plan` helper before and after the split: identical. One owner per
invariant: the fingerprint formula is `deleteFingerprint`, and the classifier,
not the Scenario data, decides what may be normalized. The driver writes only
`reference.txt` inside the session root and deletes nothing.

Files over 600 lines: `harness/src/oracle-volatility.ts`, 785 lines (757 after
M5-6, 731 before it, plus 28 for these hooks). It holds every Scenario family's
registration, and its split is the filed P2 Task
`f274155c-8fa5-4a5d-917e-11e011b85098`; this unit does not do it. No other file
this unit adds or edits is over 600 lines (`witness-specs.ts` is 577).

## Post-implementation review

**Complete.** All four rulings are met: the three operations are one Oracle
Scenario that is `matched` live; Purge is setup there and a literal regression
elsewhere; the classifier normalizes only allocated values; the older-checksum
arm is documented with its steps. **Usable by a new caller:** a new Scenario for
the same fixture needs a plan row per step and no new rule; the session needs
`provisionM63` and `m63Driver`. **Form follows function:** Purge is performed on
each build's own surface because the builds have no common one, and the report
says so. **The abstraction's four qualities.** Simple: a plan row is a method, a
path and a caller. Sound: a rule applies only to a step that is exactly its row,
and the fingerprint is recomputed, not accepted as hex. Instructive: each
refusal names the alias, path or witness. Composable: the same classifier serves
the two-sided Scenario and the single-build one.

Findings, ranked by impact:

1. The fingerprint, the Purge `occurred_at` and the Project clocks differ in
   their relationships, not in any value either build is required to hold. They
   are named above and left unasserted.
2. A Scenario whose two Dependency edges share a Task is not expressible in the
   current format, because both builds order edge lists by random ids. The
   fixture avoids it. A language extension (a derived order, like the Import
   one) would restore it; not proposed here.
3. Candidate 15's own served schema rejects its 400 `invalid_query` body, so the
   HTTP Driver cannot run that arm. A candidate 15 fact, not a rewrite defect.

## Skipped suites

`pnpm check` skips no SURFACES suite. The new files bind no port and run in the
plain suite. The full harness suite also contains the seven control-binding
files (`candidate15`, `cli-driver`, `cli-lifecycle`, `electron-control-lease`,
`process-group`, `rewrite-adapter`, `sse-connection`) and
`session-servers-lifecycle`, which bind 14310 and run only inside the L2's gate.
The gate's totals and its skip list for this SHA are the L2's to add.

## Friction

Entries 30 to 33 in `possible-improvements.md`. No `todo` CLI of the owner was run.

## Proof levels

- **Looks right in a capture:** not applicable. This unit has no visual surface.
- **Logic passes:** shown. 38 tests with literals; 34 mutants red (2 first-run
  survivors fixed); one live `matched` Oracle run of the transfer Scenario on
  compiled candidate 15 and the compiled rewrite; one `passed` live run of the
  contract Scenario; offline replays of both builds' recorded bytes.
- **Used for real:** not shown. PLATFORM's two pairs on compiled main, and the
  owner's hands-on pass at M8-5, are what remain.
