# M6-3 CLI activation, item (3): the Snapshot arm of the Purge (`cli-rm-force-snapshots`)

Part of `bbc3bbd9`, in [M6-3-cli.md](M6-3-cli.md). Branch `surfaces/m6-3-cli-activation`. The step
kinds, the Scenario and its witnesses are one commit, `4848421e`, on `fe4a3f4b`. The comparison
target is candidate 15 at `d9a9ef9a`, compiled. The rewrite under test is compiled at `00eb51f2`;
nothing in `apps/` or `packages/` changed after it, only the Ledger data and the harness.

## Status

| What | State |
| --- | --- |
| Scenario `cli-rm-force-snapshots` (21 steps) | **`matched` twice**, 0 unwitnessed, on harness `4848421e` and the compiled builds (below). |
| Step kinds `snapshot-files` and `snapshot-manifest` | Done, one module (`harness/src/snapshot-steps.ts`), generic: the M6-4 Snapshot Scenarios can reuse them. |
| The verify-first fault (an older Snapshot's bad checksum) | Shown, with **one temporary difference**: step `snap-force-fault`, five paths. The L3 ruled (A), 2026-11-22 03:35; retired by PLATFORM P2 `fc31e89c-a6a5-4f5b-ba48-2d11447f73b9`. |
| The Snapshot clauses of `http.tasks.purge` | Shown (below). The credit is a separate diff to the L2; nothing in the Ledger is credited by this report. |
| Mutants | **49 of 49 red** at their last run (below): two stayed green in window B, both gaps of my tests, fixed in `3ab2f2ac`. |

## What it shows

The row `http.tasks.purge` asks for "History and Snapshot redaction, the redacted pre-purge
Snapshot" and, in the L3's amendment (2026-11-22 00:31), an older-checksum arm. `cli-rm-force`
already shows History redaction and the managed files. This Scenario adds the three Snapshot
clauses, CLI to CLI, in a session that holds Snapshots:

1. **Snapshot redaction.** After the apply, no stored Snapshot holds the Task: `rows` is 0 in all
   four copies, the daily one, the two manual ones and the pre-purge one, and an older copy that
   held it before is redacted too.
2. **The redacted pre-purge Snapshot.** A new copy with reason `pre-purge` exists, at seq 8, which
   is the Delete's position (`snap-delete` reply, `operation_position.seq` 8), with no row of the
   Task and a manifest whose checksum, size and path match its copy.
3. **Verify first.** With the older manifest's `sha256` set to 64 zeros, the Purge stops: the
   History is unchanged, the failed pre-purge copy is gone (the folder holds the same 6 entries as
   before), the newer copy is already redacted (newest first) and the older one still holds the
   Task with its checksum false. After the manifest is put back the apply succeeds (exit 0,
   `deleted`), every manifest's checksum is true again, and the repeat is exit 3 `not_found`.

| # | Step | Surface | Shows |
| ---: | --- | --- | --- |
| 1 | `snap-create-task` | HTTP | A Task titled `M63_PRIVATE_EXISTING_SNAPSHOT`, Version 1 |
| 2 | `snap-create-existing` | HTTP | `POST /snapshots {reason: "m63-existing"}`: a manual copy holding the Task |
| 3 | `snap-delete` | HTTP | Recoverable Delete at Version 1, position 8 |
| 4 | `snap-history-before` | HTTP | The History the previews must not change |
| 5-7 | `snap-preview-owner`, `-writer`, `-unscoped` | CLI | `rm --force --dry-run`: `would_purge`, exit 0 |
| 8 | `snap-history-previews` | HTTP | The History after the previews, as before |
| 9 | `snap-files-existing` | step kind | 4 entries; the existing copy holds the Task (rows 1), the daily one does not |
| 10 | `snap-create-newer` | HTTP | A newer manual copy |
| 11 | `snap-files-newer` | step kind | 6 entries; rows 1, 1, 0 |
| 12 | `snap-corrupt-older` | step kind | The older manifest's `sha256` set to 64 zeros |
| 13 | `snap-force-fault` | CLI | The Purge refused: **the one differing step** (below) |
| 14 | `snap-files-fault` | step kind | 6 entries; newer rows 0, checksum true; older rows 1, checksum false |
| 15 | `snap-history-fault` | HTTP | The History unchanged |
| 16 | `snap-restore-older` | step kind | The manifest's own bytes put back |
| 17 | `snap-force-apply` | CLI | exit 0, `deleted` |
| 18 | `snap-files-purged` | step kind | 8 entries; rows 0 in four copies, every checksum true, a `pre-purge` copy at seq 8 |
| 19 | `snap-history-purged` | HTTP | The History redacted |
| 20 | `snap-force-again` | CLI | exit 3, `not_found` |
| 21 | `snap-show-purged` | HTTP | 404 |

Not in it: `GET /snapshots`. The rewrite's daily manifest lists one Profile fewer than candidate
15's in a session with two Profiles (M6-4.md, the daily Snapshot follows the first `init`); the
listing steps would carry a difference with no bearing on the Purge, and everything they would show
is in `snapshot-files`. The M6-4 pairs cover the route. There is no fixture step either: the
Scenario never used the reference file.

## The step kinds

`harness/src/snapshot-steps.ts`, registered in `m63Driver`. Both work only on the session's own
Snapshot folder, which `provisionM63` names for each build: `<database folder>/snapshots`.

- **`snapshot-files`** (`task?`): read-only. It returns the folder's entry count and, newest first,
  for each manifest: `id`, `created_at`, `schema_version`, `seq`, `reason`, `rows` (the Task's rows
  in that copy), `checksumMatches` (the copy's sha256 against the manifest's), `sizeMatches` and
  `pathMatches` (the manifest's `path` against `<real folder>/<id>.sqlite`).
- **`snapshot-manifest`** (`snapshot`, `mode`): the only write. `corrupt` replaces the one `sha256`
  value of one manifest by 64 zeros and keeps the manifest's own bytes in memory; `restore` puts
  those bytes back.

`bun:sqlite` is used in the harness here for the first time, **only through `Database.deserialize`
on bytes already read into memory**, never on a path, so a read creates no `-wal`, `-shm` or
journal file in the folder (a test reads the module's source for it). Before it counts, the step
checks that `tasks` is keyed by `id` in that copy. Both builds are: candidate 15
`packages/domain/src/store/projection.ts:48` (`PRIMARY KEY(id)`) and the rewrite
`packages/store/src/migrations/0002.ts:2` (`id TEXT PRIMARY KEY`). Both DDLs are pinned in the test
by literals, the rewrite's also read from its file. Both builds write the copy in `DELETE` journal
mode (candidate 15 `snapshots.ts:119`, the rewrite `maintain-copy.ts:24`), so no WAL copy is read.

Refusals, each with a test and a mutant: an id that is not a canonical lowercase UUID (so no path
can be named; a test found that `Schema.isUUID` accepts capitals, and on a case-insensitive disk
that opens the same manifest under a second spelling), a folder that is a link or not a directory,
a manifest or copy that is a link or not a regular file, a manifest that does not carry its own
file's id, a manifest without exactly one `sha256`, a second `corrupt` of the same manifest, a
`restore` with nothing kept.

## The mask

The candidate's refusal says "Snapshot `<uuid>` checksum mismatch; Purge stopped" with a run-specific
id, and a witness holds fixed literals. The step carries `m63: {snapshot: <id>}`, bound to the
Snapshot the Scenario corrupted, and the CLI Driver replaces that exact id in the refusal's message
by `<snapshot>`: the same arrangement as the `updated_at` stamp. It also proves the message names
the Snapshot we corrupted and not another. A message that does not name it is returned as it is.

## Rules

| Rule | Where | Why |
| --- | --- | --- |
| `digest`, `bytes`, `copy` | the `POST /snapshots` replies (`sha256`, `size`, `path`) | A build's Snapshot is its own SQLite file; `checksumMatches`, `sizeMatches` and `pathMatches` of the files step prove each |
| `schema` | the same replies and each listed Snapshot's `schema_version` | The Store's version: candidate 15 is 7, the rewrite is 9 |
| `uuid`, `instant` | each listed Snapshot's `id` and `created_at` | Tied to the reply that made it, by the Snapshot's id (an entity), never by equal values |
| **Witness** `cli.rm-force.snapshot-checksum` (TEMPORARY) | `snap-force-fault`, five paths | Rewrite: HTTP 500 `InternalError`, CLI exit 1, `runtime_error`, "The Todo command failed.", `runtime failure`. Candidate: exit 2, `invalid_snapshot`, "Snapshot `<snapshot>` checksum mismatch; Purge stopped", `validation or usage`. Retired by P2 `fc31e89c-a6a5-4f5b-ba48-2d11447f73b9` |
| **Witness** `http.snapshots.daily-after-init` (retired in P1 79f92716 D2: a `position-order` record) | the daily Snapshot's `seq`, at its place in each of the four listings | Candidate 15 takes its daily Snapshot when its server starts, before the session's first `init` (seq 0); the rewrite right after the first `init` (seq 1): M6-4.md. Every other `seq` is literal, among them the pre-purge copy's |

Every other byte of the fault step, and every byte of every step after it, is compared.

## What the probe found

The first probe of both builds (`03:55`, 22 steps, no expectations) answered the open questions: the
copies are not in WAL mode; `pathMatches` holds on both with the `/private/var` form; the rewrite's
output for the fault is `exit 1`, `runtime_error`, as the witness says. It also found two differences
that were not planned, both the builds' own: `schema_version` 7 against 9, and the daily's `seq` 0
against 1. The L2 ruled (03:57) that neither field may be dropped from the step's output, since that
would hide a difference with no witness; both are reported, one normalized with its reason and one
witnessed. Everything else of the 146 differences is a known class: ids, instants, Actors, the
contract header, the Task Version rows of create and delete, and the recovery text of the repeat.

## Ties between instants

3 ties, each by the stored value of one entity: `snap-create-task` `updated_at` from `created_at`
(one write's one time), `snap-delete` `deleted_at` from `updated_at` (the same), and the History's
second Actor from its first (one credential). The Snapshots' instants and ids are not ties but
bindings to the reply that made each Snapshot, by its id.

## Runs

| Run | When | Result |
| --- | --- | --- |
| Probe (harness `fe4a3f4b` and the then uncommitted change, both builds) | 03:55:07 | Both `passed` 22 steps; `different` with no expectations; 0 unwitnessed; `c5236534344c068bae30f74f9e1c30f94e773e637ef9d772c9204445378767e3` |
| Window 1 (first) | 03:53:32 | Stopped at the suite: two of my own tests failed (the uppercase UUID), fixed before the rerun |
| Offline replay of both builds' recorded observations | 04:05:40 | `matched`, 0 unwitnessed |
| Window A (first) | 04:22:06 | Stopped at the suite: `sse-contract.test.ts`, a teardown failure outside this change; kept in `snap-pairs-failed1`; friction entry 43; the L2 filed P2 `b681d7f9` |
| Window A (rerun), suite | 04:23:16 | 60 of 60 files, 548 of 548 tests |
| Pair 1 | 04:23:25 | `matched`, 0 unwitnessed, 21 steps each, `85c8af6ab9e7a6ca2cc81be06cd5b05075a94f320d69b8528d0f193a9ec7541c` |
| Pair 2 | 04:23:34 | `matched`, 0 unwitnessed, 21 steps each, `d4cc728afd1730e33b4e5cfccbb3f2ac2c49e89c9a770dce801e2c961ac69b8c` |
| Window B, the 49 mutants | 04:30:22 to 04:30:34 | 47 red, 2 green (gaps of my tests, reported at once) |
| Fix `3ab2f2ac` (two tests), rerun of the two and of the three test files | 04:32:22 | 26 of 26 tests green; both mutants red |

Both pairs count: 10 captures, 24 ledger, 77 bindings, 30 normalizations, 4 text expectations.
Binaries: candidate 15 `todo` `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3`; rewrite `todo`
`64000eda8e1d5ee4b1158beda02b52deeca5aefd12016de17e1026d06a228023`, contract `c1905f20…`.

## Mutants

49 mutants, one change at a time, each restored from memory and its sha256 checked: 35 on the code
(the step kinds, the mask, the classifier kinds, the plan matcher and the two witnesses) and 14 on the Scenario
file. Window B ran them at `4848421e` in 12 seconds (`snap-mut/`), each against the one test file named. **47 were
red at once and two stayed green**, both gaps of my tests, not of the code: `fault-exit-literal-wrong` (the classifier
test built its expectations from the module under test, so a wrong literal agreed with itself) and
`daily-id-tied-to-a-manual-copy` (the Scenario test checked values but not the bindings of the listings). `3ab2f2ac`
changes only those two tests; the same two mutants are red against it (`snap-mut2/`, exit 1, 04:32:22, in the table as
their last exit), and the other 47 stay as recorded, since the fix touches no code. Every red was read: it fails the
assertion meant for it, none a syntax or an import error. Nothing was patched during the window.

| Mutant | File | Test | First exit | Last exit | Mutated sha256 |
| --- | --- | --- | ---: | ---: | --- |
| `rows-count-the-others` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `f1feb6eebfe2…` |
| `order-oldest-first` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `bee202659e1f…` |
| `entry-count-short` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `8b0ca893a04c…` |
| `checksum-always-matches` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `5a4a76017cb2…` |
| `size-always-matches` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `17349882fad2…` |
| `path-always-matches` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `b06e6fcf287d…` |
| `table-key-unchecked` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `1e9fd625ad60…` |
| `folder-link-followed` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `629318567306…` |
| `file-link-followed` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `9aacb6955a48…` |
| `any-string-names-a-manifest` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `ac63bd6471c5…` |
| `uppercase-uuid-allowed` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `1bf5a6cfee02…` |
| `one-sha256-not-exact` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `259a7b11887e…` |
| `restore-nothing-allowed` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `187ae6c1e527…` |
| `corrupt-twice-allowed` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `a6b64c35571f…` |
| `zeros-short` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `23109c025fc1…` |
| `restore-inexact` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `c53f9e4612d7…` |
| `kept-not-forgotten` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `39a7961df1c7…` |
| `manifest-id-unchecked` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `5cb5694d07fd…` |
| `database-opened-by-path` | `src/snapshot-steps.ts` | `snapshot-steps.test.ts` | 1 | 1 | `7e8c97d988b4…` |
| `schema-leaf-not-normalized` | `src/oracle-m63.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `ad61b877b9d4…` |
| `daily-witness-any-listing-position` | `ledger/witness-specs-snapshots.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `a1a09845244d…` |
| `daily-witness-wrong-direction` | `ledger/witness-specs-snapshots.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `3c198284f568…` |
| `driver-forgets-snapshot-kinds` | `src/m63-driver.ts` | `snapshot-steps.test.ts` | 1 | 1 | `15d3bdd9987a…` |
| `mask-first-occurrence-only` | `src/m63-driver.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `7d4d892d23d7…` |
| `mask-never-applied` | `src/m63-driver.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `91b74ada9c20…` |
| `mask-metadata-unchecked` | `src/m63-driver.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `0dd011bcf49d…` |
| `mask-needs-no-refusal` | `src/m63-driver.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `a20684d67b2c…` |
| `digest-length-loose` | `src/oracle-m63.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `84e83a1d0b96…` |
| `bytes-accept-zero` | `src/oracle-m63.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `02b23d3bf5cd…` |
| `copy-path-unnormalized` | `src/oracle-m63.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `13ff45808f0d…` |
| `snapshot-leaves-swapped` | `src/oracle-m63.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `89ca79e26947…` |
| `digest-read-anywhere` | `src/oracle-m63.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `0d1a8f0821bc…` |
| `mask-binding-counts-as-selector` | `src/oracle-m63-steps.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `0b5f10ee03ae…` |
| `fault-exit-literal-wrong` | `ledger/witness-specs-snapshots.ts` | `m63-snapshot-classifier.test.ts` | 0 | 1 | `7affc1c59428…` |
| `fault-witness-on-any-step` | `ledger/witness-specs-snapshots.ts` | `m63-snapshot-classifier.test.ts` | 1 | 1 | `8463fb460352…` |
| `older-copy-redacted-too-early` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `955d59650cdf…` |
| `older-checksum-true-after-fault` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `cd52ef0f9628…` |
| `newer-copy-not-redacted-first` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `89ee49c9c0f7…` |
| `purged-copy-keeps-the-task` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `4d80583f52e0…` |
| `pre-purge-at-another-position` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `0a6836a94678…` |
| `failed-copy-kept` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `16e549fd3103…` |
| `daily-witness-dropped` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `14be7d401a0f…` |
| `fault-exit-witness-dropped` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `7851741d59a1…` |
| `mask-binds-another-snapshot` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `8f11abeeee60…` |
| `fault-exit-expected-literally` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `585560c971f0…` |
| `schema-expected-literally` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `d7f84055fec2…` |
| `apply-exit-wrong` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `7f1232e62da5…` |
| `repeat-exit-wrong` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 1 | 1 | `8a4eb5bf2a06…` |
| `daily-id-tied-to-a-manual-copy` | `scenarios/cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts` | 0 | 1 | `4bbf2bd6444f…` |

## Shared files

The harness is shared, so every change to it was sent to the L2 as a diff before the commit
(production part `bc42f8fa…`, 863 lines; read and found sound at 04:12): `m63-driver.ts` (three lines of
registration and the mask), `m63-setup.ts` (the Snapshot folder of each build), `oracle-m63.ts` (the four
kinds and the files-step leaves), `oracle-m63-steps.ts`, `oracle-m63-plan.ts` and `oracle-m63-cli-plans.ts`
(the plan table and one plan flag), `witness-specs.ts` (one import and one registry line: it stays at 599
lines), and `scripts/m63-oracle.ts` and `m63-contract.ts` (they pass the database). No change to `apps/` or
`packages/`, so the rewrite under test is the compiled `00eb51f2`.

## Friction and slips

Entries 43 to 46 of `possible-improvements.md`: the SSE teardown failure of the first window A (43), the
witness limit that made the mask necessary (44), my Biome and `tsc` run before the end of a no-compute window
(45), and the compound `rm -rf` the guard refused (46).

## Cleanup

Git-ignored scratch under `.scratch/evidence/M6-3-cli/`: `snap1`, `snap-pairs`, `snap-pairs-failed1`,
`snap-mut`, `snap-mut2`, `gen-snap`, `gen-snap2`, `work/` (the generator, the step lists, the replay and the
help check) and the two compiled builds. They go after the L2 accepts the unit, each by a literal path in its
own call.

## Not shown

- The Purge refusal's own bytes on the rewrite are the TEMPORARY difference above, not parity.
- `GET /snapshots`, Restore and prune: M6-4's pairs.
- The owner's own use of `rm --force`: this is a differential run in a sandbox.
