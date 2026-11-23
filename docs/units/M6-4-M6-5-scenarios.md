# M6-4 and M6-5 canonical Scenarios: Stage 1 (lookup, Profile deletion, its stream cut and the repaired Snapshot Scenario)

Branch `surfaces/m64-m65-scenarios`, from `line/surfaces` `fb22829c`; the commits of this stage are listed under
[Commits](#commits). The comparison target is candidate 15 at `d9a9ef9a`, compiled. The rewrite under test is built offline
from a fresh clone of this repository at the head named in each run (`2f99201c` for the first gated runs, and `9b5d48ca`, the merge of main `53219baf` with P1 f9e70b82, for the final ones, with this branch's harness at the commit each `window.log` names). The head SHA of this
report's own commit is in the hand-off message, because a report cannot cite the commit that holds it.

Stage 1 is the M6-5 half and the repair of one M6-3 Scenario: four new Scenario files, one repaired file, and the step kinds
and rules they needed. Stage 2 (M6-4: the Snapshot routes, Restore failures, Prune and the Purged-id union) is not in this
report yet.

| File | Steps | Expectations | Witnesses | Normalizations | Role |
| --- | --- | --- | --- | --- | --- |
| [`http-m65-lookup.json`](../../harness/scenarios/http-m65-lookup.json) | 81 | 909 | 168 | 8 | `GET /tasks/lookup?prefix=`: the caller matrix, the prefix grammar, the model arms and the credential rows. |
| [`http-m65-delete-rules.json`](../../harness/scenarios/http-m65-delete-rules.json) | 49 | 395 | 61 | 19 | The rules of `DELETE /profiles/{profile}`, with nothing deleted: callers, bodies, paths, rule order. |
| [`http-m65-delete.json`](../../harness/scenarios/http-m65-delete.json) | 47 | 554 | 63 | 50 | The deletion that applies: Snapshot, revocation, Restore, the last Profile, the name taken again. |
| [`http-m65-delete-cut.json`](../../harness/scenarios/http-m65-delete-cut.json) | 24 | 489 | 16 | 2 | The event streams of the deleted Profile's Token and of the Owner, cut by the deletion; the two cuts in the Operation log. |
| [`cli-rm-force-snapshots.json`](../../harness/scenarios/cli-rm-force-snapshots.json) | 21 | 550 | 25 | 30 | M6-3's Purge Scenario, repaired for the Purge-time journal (witness `http.snapshots.purged-journal-at-purge`). |

## What each Scenario shows

### http-m65-lookup

`GET /tasks/lookup?prefix=`.

28 Tasks, 14 in each of two Profiles, are made over HTTP, two of each Profile then completed or deleted, so every id a lookup
shows comes from an earlier reply of the same build. The caller is the Owner, a writer and a reader of m63-a, a Token of m63-b,
an unscoped read-write Token and an unscoped read-only one (an opt-in extra Token, so the positions of the M6-3 Scenarios do
not move).

- **Full ids** (`lk-full-*`): each caller against Task a-00 and b-00, a completed Task (present), a deleted one in each Profile
  (absent) and a Task with no Project (`project` null); every match is bound to the reply that made the Task, and so is each
  prefix. A Token of the other Profile gets **200 `[]`**, never a refusal.
- **Prefixes that match nothing or are refused** (`lk-no-match-*`, `lk-bad-*`): the grammar of 1 to 36 characters of hex and
  hyphen; empty, non-hex, a space, 37 characters, a percent, unicode digits, dots, absent and repeated are 400 `BadRequest`
  before the credential is read (also with no bearer); 36 hyphens and `-ab` are valid and match nothing.
- **Six probe arms** (`lk-unknown-param`, `lk-upper-param`, `lk-method-post`, `-put`, `-patch`, `-delete`): an unknown or
  upper-case parameter and the four methods the route does not declare answer 400 `invalid_query` on both builds. They need the
  HTTP Driver's `statuses` option (see [Shared changes](#shared-changes)), because candidate 15's body for that answer breaks
  its own served schema (friction 32) and the four methods are undeclared operations answered with 400, not 404.
- **Seven model arms** (`m65-lookup-model`): a prefix shorter than an id (the first character two Profiles share, its
  upper-case form, and nine characters of an echoed id) is looked up, and **only booleans** come back, each checked against a
  model built from the declared world and the caller's declared visibility, never from the reply: `status`, `array`,
  `shapeKeys`, `orderedByNameIdTask`, `equalsModel` and `atLeastTwoProfiles`. The raw reply is recorded as evidence and never
  compared, because which Tasks collide on a short prefix differs between builds that allocate their own ids.
- **Credentials and audit** (`lk-window`, `lk-cred-*`, `lk-revoke-reader`, `lk-rows`): no credential, a malformed one and a
  session-shaped one are 401 `invalid_credential` and leave one row between them (position 40, anonymous); the revoked Token is
  401 `revoked` and leaves one (position 42, the second credential).

"Bounded" in the Ledger sentence is shown as the prefix grammar plus the visible set: neither build caps the number of matches
(candidate 15 `packages/domain/src/discovery.ts:60-97`), and `lk-unknown-param` shows that `limit` is refused.

### http-m65-delete-rules

The rules of `DELETE /profiles/{profile}`.

Nothing is deleted: every request is a dry run or a refusal. m63-a holds one Task, m63-b three with one deleted, and a CLI
`init` makes the empty Profile m63-d.

- **Callers** (`dr-auth-*`): nine callers each ask for a dry run of m63-b. The Owner gets the report (2 Tasks, 1 Token, 0
  Sessions); the writer, the reader, the Token of m63-b, the unscoped read-write and read-only Tokens get 403 `owner_required`;
  none, a malformed and a session-shaped bearer get 401 `invalid_credential`; a revoked Token 401 `revoked`.
- **Rows** (`dr-rows-auth`): seven `AuthAttemptRejected` rows with `action` `deleteProfile`, the three no-credential arms leaving
  one (position 13), the five Tokens one each (14 to 18), the revoke at 19 and the revoked reader at 20.
- **Bodies** (`dr-body-*`): twelve shapes. Missing, `{}`, one boolean, strings, numbers, nulls, `null`, an array and invalid
  JSON are 400 `BadRequest` (also with no bearer, before the credential is read); an extra field is ignored (200); text/plain
  is 415; an unknown query parameter is 400 `invalid_query`.
- **Paths and methods** (`dr-path-*`, `dr-method-*`): no id, a space, an encoded slash and 300 characters answer 404; GET, POST,
  PUT and PATCH on the route are 404. A path of dots is not here: the HTTP Driver refuses to send one
  (`new URL("/profiles/..")` is `/`, and so is `%2e%2e`), which is the Driver's limit, not a build's.
- **The rules in order** (`dr-missing-*`, `dr-notempty-*`, `dr-empty-d-dry`): a Profile that is not there (404, "run todo profile
  list"), a Profile with Tasks (422 `profile_not_empty`, count and plural: 2 "Tasks … them", 1 "Task … it", the deleted Task not
  counted), an empty one (200, 0 Tasks, 0 Tokens). `dr-files` shows that no refusal and no dry run took a Snapshot.

### http-m65-delete

The deletion that applies.

m63-b holds two visible Tasks, `m65-0` and `m65-1`, and a deleted one; m63-a holds one.

- **Dry run, apply, Snapshot** (`dl-dry`, `dl-apply`, `dl-files-*`): the dry run changes nothing and takes no Snapshot. The apply
  deletes the 2 Tasks, revokes the 1 Token and sits at position 14; the Snapshot `before Profile delete m63-b` is at **seq 11**,
  the cut before its own rows, with 1 row of the Task and its checksum, size and path true.
- **After** (`dl-other-after`, `dl-*-profiles`, `dl-again-*`): the Token of m63-b is 401 `revoked`; the writer, unscoped and Owner
  lists show m63-a alone; a second deletion is 404.
- **Restore** (`dl-restore-*`): dry run (`seq_before` 15, `seq_after` 11, `seq_delta` −4, m63-b 3 to 3, no safety Snapshot,
  generation `initial`) and apply (position 12, a new generation stated twice, tied; a `pre-restore` safety Snapshot at 15). The
  Profile and its Tasks are back, the first Task by its id; the Token stays revoked; the safety copy is the next listing's first.
- **Second deletion and the last Profile** (`dl-delete-second`, `dl-last-*`): the second deletion carries the Restore's
  generation into its position (16); with m63-a alone live, all four arms (with and without tasks, dry and apply) are 422
  `last_profile`, which wins over "not empty".
- **Last, by design** (`dl-gone-*`, `dl-matrix-*`, `dl-init-b-again`): the deleted Profile's reads (7), the carried batch-edit and
  Import matrix (6) and the name taken again as a new Profile. **They come last because candidate 15 writes three
  `AuthAttemptRejected` rows for those reads (`read`, `mutate`, `read`, all `profile_deleted`, at positions 16 to 18 of the first
  probe) and the rewrite writes none until P1 dc37e014 part 4. Every position after them differed by 3, and no step after them
  shows one.** The order is pinned by a test. The arm that reads the rows and the one with a stream open after the deletion
  belong to `cli-profile-scope`, added with dc37e014 (not to this Scenario or to the cut).

### http-m65-delete-cut

The event streams of a Profile that is deleted.

The Token of m63-b and the Owner each open `/profiles/m63-b/events` and read it to the end of its backlog. m63-b holds two Tasks,
`m65-0` and `m65-1`; **`m65-1` is deleted before any stream opens, so exactly one Task is alive when the Profile is deleted.** The
reason is the order of the Tasks at a deletion: candidate 15 reads a Profile's Tasks `ORDER BY id` (`packages/domain/src/store/projection.ts:96`,
read at `store.ts:447`, looped at `store.ts:504`) and the rewrite does the same (`packages/store/src/projection/tasks.ts:50`, `ORDER BY id
COLLATE BINARY`, read at `append/profile-deletion-facts.ts:19`, looped at `append/profile-deletion.ts:205`). Ids are random, so with two
live Tasks the `TaskDeleted` frames would follow ids a Scenario cannot state. **The order of two or more live Tasks at a deletion is
therefore not covered by this Scenario**; the two builds' code agrees on it, but no run shows it. With one Task alive the deletion also
shows that the already-deleted Task gets no second `TaskDeleted` frame.

- **Setup and backlog** (`dc-create-*`, `dc-delete-b1`, `dc-back-*`): each stream opens 200 `text/event-stream`, `no-store`, then a
  `ready` frame, then four frames, ids 5 (`AuthChanged` `issueToken`), 7 and 8 (`TaskCreated`) and 9 (`TaskDeleted` of `m65-1`). Seq 6
  is on neither stream. Each frame's Task, Actor and credential are bound to the reply that made them.
- **The deletion** (`dc-apply`): `tasks_affected` 1, `access_tokens_revoked` 1, position 11, generation `initial`.
- **The Token's stream** (`dc-after-other-*`): the failure `Unauthorized` "revoked" (exit 3) is the first frame after the deletion, at
  lastEventId 9, then the end: **no frame of the deletion reaches it.** Seven frames in all.
- **The Owner's stream** (`dc-after-owner-*`): id 10 `TaskDeleted` of `m65-0`, id 11 `ProfileDeleted` with the Token's id, the failure
  `not_found` "Profile not found; choose a Profile from GET /profiles" at lastEventId 11, then the end. Nine frames in all.
- **The rows** (`dc-read-revoked`, `dc-rows`): the Token's cut is `authenticate`/`revoked` at position 12, the Owner's cut
  `authenticate`/`profile_deleted` at 13 (P1 4168fe50; a plain expectation, no witness) and the read as the revoked Token `read`/`revoked`
  at 14. **Since P1 b601c5b4 the Scenario carries `parity: "outcome"`:** these three rows are candidate 15's, and the rewrite is not held to their
  number, labels or positions. What binds is that each of the three refusals the server answered (the Token's request, the Token's stream cut and the
  Owner's stream after the deletion) has a row on the rewrite, checked as one row of the right actor class under m63-b; the two builds' rows are
  recorded side by side as a `refusal-row` method difference. The Scenario's `dc-window` step, which started the arm early in a UTC minute so that no
  minute boundary split two identical refusals, is retired: a boundary can change a count, and a count is no longer compared.

The streams are read through the sse surface: a step's `open` and `read` kinds, a frame's allocated leaves ruled under `/frame/data` only
(see [Shared changes](#shared-changes)), and the credential alias mapped to its Token by the driver. The stream open and the rows of a
read of the deleted Profile (P1 dc37e014 part 4) are not in this Scenario: they belong to `cli-profile-scope`, with that fix.

### cli-rm-force-snapshots

M6-3's Purge Scenario, repaired.

Since P1 7fd79a4f the rewrite also writes `snapshots/purged.json` at Purge, where candidate 15 writes it only at Restore
(`decisions.md`, 2026-11-22 01:26, an approved erasure guarantee beyond parity). The Snapshot folder after the Purge has one
more entry on the rewrite, and the merged Scenario stopped at `snap-files-purged` (`/files` 8 against 9). It is now witnessed at
that path alone, with Ledger row `http.snapshots.purged-journal-at-purge`, and the expectation at that path is gone, as for the
daily Snapshot's `seq`. The refused Purge (`snap-files-fault`) still counts 8, so it writes no journal.

## Differences witnessed, and their rows

| Ledger row | Where (Scenario: witnesses) | Ruling |
| --- | --- | --- |
| `http.header.contract-major` | `http-m65-lookup`: 72; `http-m65-delete-rules`: 45; `http-m65-delete`: 38; `http-m65-delete-cut`: 7; `cli-rm-force-snapshots`: 9 | decisions.md#contract major-version names |
| `http.task-version.tasks-create.200.body` | `http-m65-lookup`: 84; `http-m65-delete-rules`: 12; `http-m65-delete`: 12; `http-m65-delete-cut`: 6; `cli-rm-force-snapshots`: 3 | decisions.md#one Task Version on the wire |
| `http.task-version.tasks-transition.200.body` | `http-m65-lookup`: 6 | decisions.md#one Task Version on the wire |
| `http.task-version.tasks-delete.200.body` | `http-m65-lookup`: 6; `http-m65-delete-rules`: 3; `http-m65-delete`: 3; `http-m65-delete-cut`: 3; `cli-rm-force-snapshots`: 3 | decisions.md#one Task Version on the wire; decisions.md#M3-1 Patch wire review |
| `http.snapshots.daily-after-init` (RETIRED, P1 79f92716 D2: the daily Snapshot's `seq` is each build's own, a `position-order` record) | `http-m65-delete-rules`: 1; `http-m65-delete`: 7; `cli-rm-force-snapshots`: 4 | M6-4.md#Differences from candidate 15: the first daily Snapshot follows the first init (L2 and L3, 2026-11-22) |
| `http.task-version.tasks-show.200.body` | `http-m65-delete`: 3 | decisions.md#one Task Version on the wire |
| `cli.rm-force.snapshot-checksum` | `cli-rm-force-snapshots`: 5 | decisions.md#Purge refused by an older Snapshot's bad checksum (asked by SURFACES, from bbc3bbd9) |
| `http.snapshots.purged-journal-at-purge` | `cli-rm-force-snapshots`: 1 | decisions.md#2026-11-22 01:26 -05: purged-id journal also written at Purge (asked by PLATFORM) |

Everything else is literal: statuses, error codes and texts, the refusal rows with their `action` and `detail`, the rule order,
the positions, the counts and the file effects. Normalized only: allocated ids, instants, a build's digest, size and copy, and the
schema version of a Snapshot, each bound to its echo or checked by shape.

## Ledger credit

Two commits credit rows, each by a script that reads the result hashes out of the evidence folders. Each row's citation names the
Scenario and step for every part of its proof sentence and ends with the two gated-head pair hashes.

| Row | Scenario | Destination | What the steps show |
| --- | --- | --- | --- |
| `http.operation.reads.lookup` | `http-m65-lookup` | parity | The caller matrix, the prefix grammar bounded at 1 to 36 characters, the visible set, the model arms. |
| `http.operation.reads.deleteprofile` | `http-m65-delete` and `http-m65-delete-rules` | parity | Preview, perform, the last-Profile refusal, the not-empty refusal, the Task deletions and the Token revocation. |
| `http.task-version.tasks-transition.200.body` | `http-m65-lookup` | approved difference | One `version` at the concurrency Version and neither candidate field. |
| `http.snapshots.purged-journal-at-purge` | `cli-rm-force-snapshots` | approved difference | `snapshots/purged.json` is written at Purge on the rewrite (8 against 9 files). |
| `http.snapshots.daily-after-init` (retired, D2) | `cli-rm-force-snapshots`, `http-m65-delete-rules`, `http-m65-delete` | was an approved difference | The daily Snapshot's `seq` at 12 listings; now a `position-order` record, with candidate 15's seq 0 stated as a literal. |
| `sse.event.profiledeleted` | `http-m65-delete-cut` | parity | The Owner's stream delivers only committed entries through the `ProfileDeleted` sequence and the terminal failure closes it. |
| `sse.frame.ready` | `http-m65-delete-cut` | parity | The first frame of each stream is `ready`, null data, no authored id. |
| `sse.frame.operation` | `http-m65-delete-cut` | parity | **Backlog replay, not live delivery:** an operation frame whose id equals the decimal seq, committed, matching Profile, typed payload. |

Rows the cut's steps touch and that stay **not credited**, each with the part no step shows:

| Row | Why not |
| --- | --- |
| `sse.frame.effect-stream-failure` | The sentence says "revoke an already connected read credential under its own Profile". The Token here is revoked as part of deleting its Profile (two causes at once) and is a read-write Token. The frame itself (typed `Unauthorized`, "revoked", the end) is shown. |
| `sse.event.authchanged` | The positive half is shown (`issueToken` and the credential id in m63-b's stream). No step opens another Profile's stream, so "only in the same Profile" is not. |
| `sse.replay.stream-headers` | The handshake headers are shown; the `X-Todo-Client` labels and the rejection of an unsupported one are not. |
| `sse.event.taskcreated` | Also asks for initial Dependencies and a copy across Profiles. |
| `sse.event.taskdeleted` | Asks for the event codec when edges are removed; no edge is removed here. |
| `sse.replay.terminal` | Asks for a commit outside the subscription after the deletion; none is made. |
| `sse.scope.subscription` | Asks for an unauthorized credential and its access errors. |
| `sse.scope.committed-only`, `sse.scope.rejected-attempts` | Ask for refused changes in the subscribed Profile and a fence write; none is made. |

A follow-up Scenario for the first three is next (the direct revoke, the other Profile's stream, the client header values).

## Shared changes

- **HTTP Driver, `statuses`** (`harness/src/http/request.ts`, `driver.ts`): a `probe` may name the error statuses (400 to 599, non-empty) it
  may see; on a declared operation a named status is taken as it is, and on an undeclared one it replaces the demand for 404. It
  exists because candidate 15's `invalid_query` body breaks its own served schema (friction 32) and four methods the lookup route
  does not declare answer 400. Refused on a `request` and on `absent`.
- **Plans, `pins` and `absent`** (`oracle-m63-plan.ts`, `oracle-m63-steps.ts`): a plan may pin input fields a step must carry exactly
  (a literal path, a query, a body, a prefix form) and name fields it must not carry; a binding may reach a pinned field only through
  a pointer the plan names as free.
- **`m65-lookup-model`** (`lookup-steps.ts`): described above; its raw reply is evidence, never compared.
- **`openSse` for the rewrite session** (`rewrite/sse.ts`, `session.ts`): the same sandboxed client, group evidence and cleanup as every
  other stream.
- **An opt-in unscoped read-only Token** (`m63-setup.ts`): only for the Scenarios that name it, so the M6-3 positions do not move.
- **Probe rules** (`oracle-m63.ts`): a probe that names its statuses reads its body leaves as a request does. On a Restore's report
  (`/snapshots/{id}/restore`), `generation` is a UUID (stated twice, tied) and `sha256`, `size`, `path` and `schema_version` under
  `safety_snapshot` are the safety Snapshot's own digest, byte count, copy and schema.
- **`rejections`** (`audit-steps.ts`, a sibling of `auth-rejections`, which is untouched): the refusal rows of the Operation log that
  are not authorization ones, from a closed `kinds` list (today `ProfileDeletionRejected`). A row keeps every field the event stored
  but its time; an event whose field is named like a column of its row is refused.
- **Stream steps** (`oracle-m63-plan.ts`, `oracle-m63-steps.ts`, `oracle-m63.ts`, `m63-driver.ts`, `scripts/m63-oracle.ts`): the plan
  kinds `open` and `read` match steps of the `sse` surface (and no HTTP step), a stream and its deadline are pinned, and a read
  carries no credential. A frame's allocated leaves get a rule under `/frame/data` only: the Actor and the credential ids
  (`credential_id`, `access_token_ids/N`) are 32 hexadecimal digits, instants are instants, and ids are UUIDs, `task_ids/N` among
  them. `task_ids` is carried by `TaskHistoryRedacted`, the event a Purge writes (candidate 15 `packages/domain/src/events.ts:313`,
  the rewrite `packages/domain/src/history/entries.ts:108`); the stream cut does not trigger it, so the rule is there for a frame
  that may carry it and a literal test row pins it. The frame's kind, its position and order, the event's kind and fields and the
  codes of a failure stay literal. `m63SseDriver` maps the alias of an opened stream to its Token, so a Scenario never holds one.
- **Witnesses** (`witness-specs-snapshots.ts`): the Purge-journal witness and the daily Snapshot's position at its twelve listings.

## Mutants

Each mutant is one change to one file, applied by a script that restores the file from memory and checks its sha256 before the next. A mutant counts as red when a named assertion fails, not when a file cannot load. Where a first run left one green, the test was the gap and was fixed, then the whole plan rerun; the table is the last complete run of each plan.

| Area | Plan record | Mutants | Red |
| --- | --- | --- | --- |
| lookup step kind and `openRewriteSse` | `out-lookup-20261122-054716.jsonl` | 22 | 22 |
| HTTP Driver `statuses`, the probe leaf rule, the `absent` list and the six lookup arms | `out-statuses-20261122-054716.jsonl` | 19 | 19 |
| `http-m65-lookup.json` | `out-scenario-final-20261122-055303.jsonl` | 34 | 34 |
| `http-m65-delete-rules.json` | `out-delete-rules-20261122-062501.jsonl` | 58 | 58 |
| the witness specs (Purge journal, daily Snapshot's listings) | `out-journal-src2-20261122-070037.jsonl` | 11 | 11 |
| `cli-rm-force-snapshots.json` (the Purge-journal witness) | `out-journal-json2-20261122-063353.jsonl` | 7 | 7 |
| the `rejections` audit kind | `out-audit5-20261122-065906.jsonl` | 15 | 15 |
| the Restore leaf rules, the generation tie and B's plans | `out-restore3-20261122-064822.jsonl` | 14 | 14 |
| `http-m65-delete.json` | `out-delete-final-20261122-070633.jsonl` | 78 | 78 |
| the Ledger row text of the daily Snapshot | `out-row-20261122-071331.jsonl` | 5 | 5 |
| the sse matcher, the frame leaf rules (the `task_ids` rule among them) and the alias driver | `out-sse2-20261122-072032.jsonl` | 15 | 15 |
| the plan table of `http-m65-delete-cut` | `out-cut-plans-20261122-073045.jsonl` | 16 | 16 |
| `http-m65-delete-cut.json` | `out-cut-json-20261122-074153.jsonl` | 107 | 107 |
| **All** | | **401** | **401** |

## Skips and pending items

Nothing is skipped silently.

| Item | State | Why |
| --- | --- | --- |
| The Snapshot fault (500 "Storage operation failed", nothing written, the dry run still 200) | **Pending** the Stage 2 planting step | Needs a step that breaks and mends the session's own Snapshot folder; it joins `http-m64-restore-failures` once `snapshot-plant` exists (L2, 07:46). |
| Two applies at once (the race) | Skipped | Steps run one after another; PLATFORM's latch fixture covers the rewrite alone. |
| Candidate 15's preview-then-Snapshot gap | Skipped | M6-5 records it as an approved difference; invisible on the wire. |
| The older-database restart | Skipped | No session-restart step exists; PLATFORM's S14 covers the rewrite. |
| `ProfileDeletionRejected` rows | **Pending** | The `rejections` step kind is in; its arm in A and B waits for a probe. |
| The rows and the stream open after a deletion (P1 dc37e014 part 4) | **Not in this report** | Candidate 15 writes an `AuthAttemptRejected` `profile_deleted` row for a read of the deleted Profile and the rewrite none; B's reads of it come last for that reason. Owner's decision (L2, 2026-11-22 07:37): that arm (the reads and the `/events` open after a deletion) belongs to `cli-profile-scope`, added with P1 dc37e014, not to the cut Scenario. |
| The stream cut | Done | Its own file, `http-m65-delete-cut`. |
| The order of two or more live Tasks at a deletion | **Not covered** | Both builds delete a Profile's Tasks in ascending id order, which random ids make unstatable: candidate 15 `packages/domain/src/store/projection.ts:96` (`ORDER BY id`, read at `store.ts:447`, looped at `store.ts:504`), the rewrite `packages/store/src/projection/tasks.ts:50` (`ORDER BY id COLLATE BINARY`, read at `append/profile-deletion-facts.ts:19`, looped at `append/profile-deletion.ts:205`). The cut Scenario deletes its second Task before the streams open, so one Task is alive and the order cannot vary. |
| A deletion path of dots (`/profiles/..`) | **Driver limit** | `new URL()` normalizes `..` and `%2e%2e`, so the Driver refuses to send it; no build is at fault. |
| "Bounded matches" in the lookup's Ledger sentence | **Read as the prefix grammar and the visible set** | Neither build caps the matches (candidate 15 `packages/domain/src/discovery.ts:60-97`). |
| M6-4 (Snapshot routes, Restore failures, Prune, the Purged-id union) | **Stage 2** | Not in this report. |

## The three proof levels

| Scenario | Level 1: literal tests | Level 2: offline replay | Level 3: opposed pairs (this stage) |
| --- | --- | --- | --- |
| `http-m65-lookup` | 23 tests in `m65-lookup-scenario.test.ts`, `m65-lookup-plans.test.ts`, `lookup-steps.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 5 pairs, 5 matched, 2 on a gated head |
| `http-m65-delete-rules` | 12 tests in `m65-delete-rules-scenario.test.ts`, `m65-delete-plans.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 4 pairs, 4 matched, 2 on a gated head |
| `http-m65-delete` | 14 tests in `m65-delete-scenario.test.ts`, `m65-delete-apply-plans.test.ts`, `m65-restore-generation.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 3 pairs, 3 matched, 3 on a gated head |
| `http-m65-delete-cut` | 13 tests in `m65-delete-cut-scenario.test.ts`, `m65-cut-plans.test.ts`, `m65-sse-rules.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 3 pairs, 3 matched, 3 on a gated head |
| `cli-rm-force-snapshots` | 16 tests in `m63-snapshot-scenario.test.ts`, `m63-snapshot-classifier.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 4 pairs, 4 matched, 2 on a gated head |

## Evidence

**The compiled server's hash moves with every commit, and that is expected.** The rewrite is rebuilt offline from a fresh clone at each
head, and its `todo-server` file embeds the commit it was built from (`strings` finds the 40-hexadecimal SHA of its own commit in it once, and
not the earlier build's). Building the same SHA twice gave byte-identical `todo`, `todo-server` and `libtodo-sqlite3.dylib`
(checked on the merged head, `builds-9b5d48c` and a second build of the same commit). The contract id and the served OpenAPI hash are the same
in the builds at `2f99201c` and `9b5d48ca` (contract `c1905f207caa4743…`, OpenAPI `f9b36d11…`), so a new hash for the server file is a new commit, not a
new behavior. The merged head `9b5d48ca` (main `53219baf`, P1 f9e70b82, whose change is in `apps/cli` only) was rebuilt and every Stage 1 Scenario
matched on it once; the earlier pairs on `2f99201c` stay as the second proof.

| Run | Verdict | Steps (candidate, rewrite) | Unwitnessed | Result sha256 |
| --- | --- | --- | --- | --- |
| `http-m65-lookup` on the rewrite built at gated head 2f99201c | matched | 81 and 81 | 0 | `dbad8d9003edd37fa75a1044f7c0cad2e768a26011cfc38d12170dfb77e6d101` |
| `http-m65-lookup` on the rewrite built at fb22829c | matched | 81 and 81 | 0 | `0a0c795b0ad9313619dc92bc130e52cb77174a63129554551f57ea09e0564f23` |
| `http-m65-lookup` on the rewrite built at fb22829c | matched | 81 and 81 | 0 | `7196cb3f29636757761ae0ca915662d2ab12134c9c465eccbd65b668f7a21956` |
| `http-m65-lookup` on the rewrite built at merged head 9b5d48ca | matched | 81 and 81 | 0 | `2ecb90f38a69f40a6f6836fe8470095b62582d98e93eab150d6c5979bbe4877f` |
| `http-m65-lookup` on the rewrite built at 1b22fe00 | matched | 81 and 81 | 0 | `26837a94061993401b7d5fd5010b7375b15147264493bac5be79ec7efb5e7111` |
| `http-m65-delete-rules` on the rewrite built at gated head 2f99201c | matched | 49 and 49 | 0 | `0613c24f317ac3660acb2930622bab658ae271bf233eb6b926afd808ec148aeb` |
| `http-m65-delete-rules` on the rewrite built at 1b22fe00 | matched | 49 and 49 | 0 | `2dd9b6c230cd79c5d54bed27fb3c9fdfef9707a1bf23910952c816c282c2b4a2` |
| `http-m65-delete-rules` on the rewrite built at 1b22fe00 | matched | 49 and 49 | 0 | `57bc454ad6ba71dceeaeccbb6a9d21bccad80e85fdc01ab79b973e35c3a3eb44` |
| `http-m65-delete-rules` on the rewrite built at merged head 9b5d48ca | matched | 49 and 49 | 0 | `f77b415eefa3f8532e5c92e58bbe3a76a757eadb0c3bf97d0c14433f9098343c` |
| `http-m65-delete` on the rewrite built at gated head 2f99201c | matched | 47 and 47 | 0 | `fd835fda428a4eefc93854688768c424a78972c6cdcdafdb500d7e87b2e432af` |
| `http-m65-delete` on the rewrite built at gated head 2f99201c | matched | 47 and 47 | 0 | `d0a21a086e85ca0b74e12f5e41efa7f8120952a29083f404fba02b6b6897b990` |
| `http-m65-delete` on the rewrite built at merged head 9b5d48ca | matched | 47 and 47 | 0 | `cf1f9275008488267bc582bb8057e44ecd1ff4701b41f1c8cd66d9ff4e9be237` |
| `http-m65-delete-cut` on the rewrite built at gated head 2f99201c | matched | 25 and 25 | 0 | `c16c304229b7c7bc32e78e8a0348e2372bb24630e2bd60185d364241d8f1480b` |
| `http-m65-delete-cut` on the rewrite built at gated head 2f99201c | matched | 25 and 25 | 0 | `1a1d94f5162dde7e94c3e61bfd4053bacc4736d38b434be7c92651581970034f` |
| `http-m65-delete-cut` on the rewrite built at merged head 9b5d48ca | matched | 25 and 25 | 0 | `8dc3ba172af7eb8fd79b8b95c93ecf0945007d7709022d3bb82c924f827664a7` |
| `cli-rm-force-snapshots` on the rewrite built at gated head 2f99201c | matched | 21 and 21 | 0 | `29a62bd6d4d2153b15ac7adce1dddbcc87b1400f3d2c13d3d7283f2ee7abf92b` |
| `cli-rm-force-snapshots` on the rewrite built at 1b22fe00 | matched | 21 and 21 | 0 | `fbd659f5e913dbdf8839aa133587f5df8db4d3a0d2619aebe5a458d7464c940c` |
| `cli-rm-force-snapshots` on the rewrite built at 1b22fe00 | matched | 21 and 21 | 0 | `6f974d5edf5ac41421b296c9c7e2a7471a16a8b3d6b03b93f8e63ca3d6123acb` |
| `cli-rm-force-snapshots` on the rewrite built at merged head 9b5d48ca | matched | 21 and 21 | 0 | `27386cda69d8e180694c65e3f9f5f634c12af9573e2fca48b82e762fa4d7d1fc` |

## Commits

- `9b5d48ca7409cadfa72250e995ea3c7275c53ba6` Merge line/surfaces ff9031bc (main 53219baf, P1 f9e70b82) into the M6-4 and M6-5 Scenarios
- `fced43f911e5522c100ca7f916528ad26e60e272` Update the Stage 1 report of the M6-4 and M6-5 Scenarios for the stream cut and the SSE credit
- `f4818bcc8da02c96751c1d30c69d132be86a7eb3` Credit the SSE Ledger rows that http-m65-delete-cut shows
- `7edc00b1579c162bd0b9b468ca07a0afdf28748c` Add the HTTP Scenario http-m65-delete-cut: the stream cut by a Profile deletion
- `32ace26134311ba3afa9d36a48b3ac67a5b2d77a` Delete the second Task of http-m65-delete-cut before the streams open
- `8b19dd2d2338fa22864e81a12ed8fcf6b1800f58` Credit the Stage 1 Ledger rows of the M6-4 and M6-5 Scenarios
- `24d3782a88290009cd2118e79d8be49eaef910ed` Let the Oracle run stream steps: sse plans, frame leaf rules, the alias driver and the cut's plans
- `2a27d0a015fc293b4127770da03afe8ff24ba7fc` Add the Stage 1 report of the M6-4 and M6-5 Scenarios
- `f13c781630d026f231b25fbf439875ee9f0d6b6f` Name the daily Snapshot's twelve listings in its Ledger row, and tie the text to the witness paths
- `2f99201c7aa2b84784cc6cf8a8e0cc14229be911` Merge line/surfaces a9f44ba9 (main 881598fb, P1 4168fe50) into the M6-4 and M6-5 Scenarios
- `7d4730fb5f7a732c7336367561cb1d5346e1c83c` Add the HTTP Scenario http-m65-delete: the deletion that applies, its Snapshot, Restore and last-Profile rule
- `aad18f45b7beb12cf88649bef4b30ea5a8ed5950` Move the deleted Profile's reads and the carried matrix to the end of http-m65-delete, and place the daily Snapshot at its seven listings
- `2534988c50239cc5dd71e04760af01597bfb8f47` Refuse a refusal event whose field is named like a column of its row, and log the friction of this unit
- `a8521d5edb527a6d0882e12f988cb6a169844917` Merge line/surfaces d7cb8e0e (P1 b681d7f9) into the M6-4 and M6-5 Scenarios
- `3d2d4e2b4cb43a068e8370f016321292f22032b2` Add the rejections audit step, the Restore report's leaf rules and the plans of http-m65-delete
- `e5e68ee3398ce12e9328122cfb4967e7f8dca87d` Merge line/surfaces f647e082 (main 10db24fb, P1 886e3d5a) into the M6-4 and M6-5 Scenarios
- `5838502a3256575c068c460278dc287d90fb11cf` Add the HTTP Scenario http-m65-delete-rules, and witness the Purge-time journal in cli-rm-force-snapshots
- `1b22fe00b64c1faa9ac6701a17a43773958a6b90` Merge line/surfaces c4953fa8 (main 06451d23, P1 7fd79a4f) into the M6-4 and M6-5 Scenarios
- `ba9724d9b575c7bff4e27e39b9c5ccbd42218ac3` Add the HTTP Scenario http-m65-lookup, its lookup model step and the Driver's probe statuses
- `ff0d8e43cad5ff4876799a32248004d870ae54e9` Merge line/surfaces 9f174b76 (audit-steps) into the M6-4 and M6-5 Scenarios
