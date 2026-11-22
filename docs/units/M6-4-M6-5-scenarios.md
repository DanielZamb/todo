# M6-4 and M6-5 canonical Scenarios: Stage 1 (lookup, Profile deletion and the repaired Snapshot Scenario)

Branch `surfaces/m64-m65-scenarios`, from `line/surfaces` `fb22829c`; the commits of this stage are listed under
[Commits](#commits). The comparison target is candidate 15 at `d9a9ef9a`, compiled. The rewrite under test is built offline
from a fresh clone of this repository at the head named in each run (`f13c7816` for the gated runs). The head SHA of this
report's own commit is in the hand-off message, because a report cannot cite the commit that holds it.

Stage 1 is the M6-5 half and the repair of one M6-3 Scenario: three new Scenario files, one repaired file, and the step kinds
and rules they needed. Stage 2 (M6-4: the Snapshot routes, Restore failures, Prune and the Purged-id union) is not in this
report yet.

| File | Steps | Expectations | Witnesses | Normalizations | Role |
| --- | --- | --- | --- | --- | --- |
| [`http-m65-lookup.json`](../../harness/scenarios/http-m65-lookup.json) | 81 | 909 | 168 | 8 | `GET /tasks/lookup?prefix=`: the caller matrix, the prefix grammar, the model arms and the credential rows. |
| [`http-m65-delete-rules.json`](../../harness/scenarios/http-m65-delete-rules.json) | 49 | 395 | 61 | 19 | The rules of `DELETE /profiles/{profile}`, with nothing deleted: callers, bodies, paths, rule order. |
| [`http-m65-delete.json`](../../harness/scenarios/http-m65-delete.json) | 47 | 554 | 63 | 50 | The deletion that applies: Snapshot, revocation, Restore, the last Profile, the name taken again. |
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
  return with dc37e014.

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
| `http.header.contract-major` | `http-m65-lookup`: 72; `http-m65-delete-rules`: 45; `http-m65-delete`: 38; `cli-rm-force-snapshots`: 9 | decisions.md#contract major-version names |
| `http.task-version.tasks-create.200.body` | `http-m65-lookup`: 84; `http-m65-delete-rules`: 12; `http-m65-delete`: 12; `cli-rm-force-snapshots`: 3 | decisions.md#one Task Version on the wire |
| `http.task-version.tasks-transition.200.body` | `http-m65-lookup`: 6 | decisions.md#one Task Version on the wire |
| `http.task-version.tasks-delete.200.body` | `http-m65-lookup`: 6; `http-m65-delete-rules`: 3; `http-m65-delete`: 3; `cli-rm-force-snapshots`: 3 | decisions.md#one Task Version on the wire; decisions.md#M3-1 Patch wire review |
| `http.snapshots.daily-after-init` | `http-m65-delete-rules`: 1; `http-m65-delete`: 7; `cli-rm-force-snapshots`: 4 | M6-4.md#Differences from candidate 15: the first daily Snapshot follows the first init (L2 and L3, 2026-11-22) |
| `http.task-version.tasks-show.200.body` | `http-m65-delete`: 3 | decisions.md#one Task Version on the wire |
| `cli.error.rm-force.snapshot-checksum` | `cli-rm-force-snapshots`: 5 | decisions.md#Purge refused by an older Snapshot's bad checksum (asked by SURFACES, from bbc3bbd9) |
| `http.snapshots.purged-journal-at-purge` | `cli-rm-force-snapshots`: 1 | decisions.md#2026-11-22 01:26 -05: purged-id journal also written at Purge (asked by PLATFORM) |

Everything else is literal: statuses, error codes and texts, the refusal rows with their `action` and `detail`, the rule order,
the positions, the counts and the file effects. Normalized only: allocated ids, instants, a build's digest, size and copy, and the
schema version of a Snapshot, each bound to its echo or checked by shape.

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
| the sse matcher, the frame leaf rules and the alias driver (not yet committed) | `out-sse-20261122-071605.jsonl` | 14 | 14 |
| **All** | | **277** | **277** |

## Skips and pending items

Nothing is skipped silently.

| Item | State | Why |
| --- | --- | --- |
| The Snapshot fault (500 "Storage operation failed", nothing written, the dry run still 200) | **Pending** a folder-break step | Needs a new mode of `snapshot-steps.ts` that breaks and mends the session's own Snapshot folder (L2, 06:02). |
| Two applies at once (the race) | Skipped | Steps run one after another; PLATFORM's latch fixture covers the rewrite alone. |
| Candidate 15's preview-then-Snapshot gap | Skipped | M6-5 records it as an approved difference; invisible on the wire. |
| The older-database restart | Skipped | No session-restart step exists; PLATFORM's S14 covers the rewrite. |
| `ProfileDeletionRejected` rows | **Pending** | The `rejections` step kind is in; its arm in A and B waits for a probe. |
| The rows and the stream open after a deletion (P1 dc37e014 part 4) | **Pending** the fix | Candidate 15 writes an `AuthAttemptRejected` `profile_deleted` row for a read of the deleted Profile and the rewrite none; B's reads of it come last for that reason. |
| The stream cut | **In progress** | Its own file, `http-m65-delete-cut`; its shared diffs are with the L2. |
| A deletion path of dots (`/profiles/..`) | **Driver limit** | `new URL()` normalizes `..` and `%2e%2e`, so the Driver refuses to send it; no build is at fault. |
| "Bounded matches" in the lookup's Ledger sentence | **Read as the prefix grammar and the visible set** | Neither build caps the matches (candidate 15 `packages/domain/src/discovery.ts:60-97`). |
| M6-4 (Snapshot routes, Restore failures, Prune, the Purged-id union) | **Stage 2** | Not in this report. |

## The three proof levels

| Scenario | Level 1: literal tests | Level 2: offline replay | Level 3: opposed pairs (this stage) |
| --- | --- | --- | --- |
| `http-m65-lookup` | 23 tests in `m65-lookup-scenario.test.ts`, `m65-lookup-plans.test.ts`, `lookup-steps.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 4 pairs, 4 matched, 1 on the gated head |
| `http-m65-delete-rules` | 12 tests in `m65-delete-rules-scenario.test.ts`, `m65-delete-plans.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 3 pairs, 3 matched, 1 on the gated head |
| `http-m65-delete` | 14 tests in `m65-delete-scenario.test.ts`, `m65-delete-apply-plans.test.ts`, `m65-restore-generation.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 2 pairs, 2 matched, 2 on the gated head |
| `cli-rm-force-snapshots` | 16 tests in `m63-snapshot-scenario.test.ts`, `m63-snapshot-classifier.test.ts`, with its mutants | matched against the recorded probe of both builds, with the counts of its pairs | 3 pairs, 3 matched, 1 on the gated head |

## Evidence

| Run | Verdict | Steps (candidate, rewrite) | Unwitnessed | Result sha256 |
| --- | --- | --- | --- | --- |
| `http-m65-lookup` on the rewrite built at gated head 2f99201c | matched | 81 and 81 | 0 | `dbad8d9003edd37fa75a1044f7c0cad2e768a26011cfc38d12170dfb77e6d101` |
| `http-m65-lookup` on the rewrite built at fb22829c | matched | 81 and 81 | 0 | `0a0c795b0ad9313619dc92bc130e52cb77174a63129554551f57ea09e0564f23` |
| `http-m65-lookup` on the rewrite built at fb22829c | matched | 81 and 81 | 0 | `7196cb3f29636757761ae0ca915662d2ab12134c9c465eccbd65b668f7a21956` |
| `http-m65-lookup` on the rewrite built at 1b22fe00 | matched | 81 and 81 | 0 | `26837a94061993401b7d5fd5010b7375b15147264493bac5be79ec7efb5e7111` |
| `http-m65-delete-rules` on the rewrite built at gated head 2f99201c | matched | 49 and 49 | 0 | `0613c24f317ac3660acb2930622bab658ae271bf233eb6b926afd808ec148aeb` |
| `http-m65-delete-rules` on the rewrite built at 1b22fe00 | matched | 49 and 49 | 0 | `2dd9b6c230cd79c5d54bed27fb3c9fdfef9707a1bf23910952c816c282c2b4a2` |
| `http-m65-delete-rules` on the rewrite built at 1b22fe00 | matched | 49 and 49 | 0 | `57bc454ad6ba71dceeaeccbb6a9d21bccad80e85fdc01ab79b973e35c3a3eb44` |
| `http-m65-delete` on the rewrite built at gated head 2f99201c | matched | 47 and 47 | 0 | `fd835fda428a4eefc93854688768c424a78972c6cdcdafdb500d7e87b2e432af` |
| `http-m65-delete` on the rewrite built at gated head 2f99201c | matched | 47 and 47 | 0 | `d0a21a086e85ca0b74e12f5e41efa7f8120952a29083f404fba02b6b6897b990` |
| `cli-rm-force-snapshots` on the rewrite built at gated head 2f99201c | matched | 21 and 21 | 0 | `29a62bd6d4d2153b15ac7adce1dddbcc87b1400f3d2c13d3d7283f2ee7abf92b` |
| `cli-rm-force-snapshots` on the rewrite built at 1b22fe00 | matched | 21 and 21 | 0 | `fbd659f5e913dbdf8839aa133587f5df8db4d3a0d2619aebe5a458d7464c940c` |
| `cli-rm-force-snapshots` on the rewrite built at 1b22fe00 | matched | 21 and 21 | 0 | `6f974d5edf5ac41421b296c9c7e2a7471a16a8b3d6b03b93f8e63ca3d6123acb` |

## Commits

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
