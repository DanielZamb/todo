# P2 fc31e89c, SURFACES' half: the CLI prints the typed 422 as `invalid_snapshot`, and the temporary row is retired

Branch `surfaces/p2-fc31e89c-cli-mapping`, from main `6df0ba77808887295bf09a49267893b1dbbe1977`, with PLATFORM's `platform/p2-fc31e89c-purge-invalid-snapshot` (`5bec4712d4fc4482f6ab96bf6c2320472825d1c3`)
merged in (`aa039ee1bba3b6dc17eb4012022c207df71a2d9f`, rc 0, no conflict; `git merge-tree` against main was clean first). PLATFORM's report is
[`P2-fc31e89c.md`](P2-fc31e89c.md); this one is the coupling it left to SURFACES. The head SHA of this report's own commit is in the hand-off message.

## What was open

PLATFORM's server now refuses a Purge that meets an older stored Snapshot whose checksum fails with `422 InvalidTask`, `code: "invalid_snapshot"`,
`details.snapshot_id` and candidate 15's message. Its probe pair of `cli-rm-force-snapshots` showed the rewrite CLI already passed the exit code, `exit_code`,
`exit_meaning` and the message through; only the printed `code` was the generic `update_failed`. And the temporary Ledger row
`cli.rm-force.snapshot-checksum` (five witnesses at `snap-force-fault`) said the rewrite exits 1 with `runtime_error`, which the new server makes false.

## The change

| Commit | What |
| --- | --- |
| friction 80 to 82 | Three agent slips logged in `possible-improvements.md` (a time stamp from an estimate; a SHA typed from memory; two compound deletions and one stray output file). |
| CLI mapping | `apps/cli/src/task-scope.ts`: `taskFailure` decodes `PurgeStoppedBySnapshot` (exported by `@todo/contract`) before the generic `InvalidTaskInput` branch, which decodes the same body, and returns `new CliFailure(2, body.code, body.message)`. No `details`: candidate 15's archived stock run (`stock-checksum-confirmed`, row 15) prints exactly `generated_at`, `code`, `message`, `exit_code`, `exit_meaning`, and the Snapshot id stays in the message. The map is on the schema's `code`, never on the message text. |
| retirement | The row leaves `harness/ledger/data/contract-rulings.tsv` (row 6) and `harness/ledger/witness-specs-snapshots.ts` (`snapshotFaultStep`, `snapshotFaultPaths`, `snapshotFault`, and its entry in `m63CliSpecs`). The five `differences` entries of the row leave `harness/scenarios/cli-rm-force-snapshots.json`. The step `snap-force-fault` gains the five expectations that were witnessed paths: `/exitCode` 2, `/output/value/code` `invalid_snapshot`, `/output/value/message` `Snapshot <snapshot> checksum mismatch; Purge stopped`, `/output/value/exit_code` 2, `/output/value/exit_meaning` `validation or usage`. The two `harness/ledger/evidence.json` citations of `http.tasks.purge` (candidate and rewrite) name the step as parity. |

**The message binding.** The step's own `m63.snapshot` binding (`snap-create-existing`, `/body/id`) is what the Driver masks: `maskedMessage` in `harness/src/m63-driver.ts`
replaces that one Snapshot's id in the refusal's message with `<snapshot>`, so the message can carry the token only when it names that Snapshot (the older copy,
which `snap-corrupt-older` corrupts). The expectation is therefore the literal with the token, on both builds; no `bytes` template is needed.

**The two tests that flipped.** `m63-snapshot-scenario.test.ts` used to assert that `snap-force-fault` carries NO expectation on the five paths (friction entry 59's
trap, in reverse) and that the row counts 5; it now asserts the nine expectations by path and value, no difference at that step, and the row absent from the count.
`m63-snapshot-classifier.test.ts` used to witness the row and name the Task that retires it; it now asserts the row is gone from the specs, the rulings and
`witness-specs-snapshots.ts`. The Scenario's counts move with it: witnesses 25 to 20, expectations 550 to 555.

## Tests (no port) and mutants

`apps/cli/test/task-purge.test.ts` has the new test beside the live-Task refusal: the real body maps to exit 2, `invalid_snapshot`, the message verbatim, no `details`,
and `renderFailure(…, "json")` prints exactly the five keys of candidate 15's row; the same message with another `code`, or with no `code` and no `details`,
stays `update_failed` and carries no `details`.

On this branch (`d769f6d3`): `apps/cli` suite 196 passed, 25 skipped, 0 failed; harness files `m63-*`, `ledger-*`, `scenario-*`, `oracle-*`, `position-*`: 22 files, 202 tests passed;
`tsc --noEmit` in `harness` and `apps/cli`: rc 0; `scripts/check-structure.ts`: ok; `biome check . --diagnostic-level=error`: rc 0. The whole harness suite and `pnpm check` need the 14310 lease
(they hold port tests) and are the L2's gate.

Each mutant is one change, applied to the committed file and restored by `git checkout -- <file>` with `git status --short` empty after each; every one is red on a named assertion:

| Mutant | File | Red |
| --- | --- | --- |
| C1 mapping removed | `task-scope.ts` | `task-purge.test.ts:174` (`code` is `update_failed`) |
| C2 wrong code (`invalid_input`) | `task-scope.ts` | `task-purge.test.ts:174` |
| C3 `details` printed | `task-scope.ts` | `task-purge.test.ts:180` (`details` expected undefined) |
| C4 mapped on the message text | `task-scope.ts` | `task-purge.test.ts:207` (the other-code body must stay `update_failed`) |
| C5 exit code 1 | `task-scope.ts` | `task-purge.test.ts:174` |
| C6 branch placed after the generic one | `task-scope.ts` | `task-purge.test.ts:174` |
| H1 the code expectation removed | `cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts:193` (the nine paths) and `:87` (555 expectations) |
| H2 the row re-added | `contract-rulings.tsv` | `m63-snapshot-classifier.test.ts:338`; the Ledger loader rejects the row in `m63-snapshot-scenario.test.ts:78` |
| H3 a witness spec for the row re-added | `witness-specs-snapshots.ts` | `m63-snapshot-classifier.test.ts:326` |
| H4 the mask bound to `snap-create-newer` | `cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts:216` |
| H5 the message expectation without the token | `cli-rm-force-snapshots.json` | `m63-snapshot-scenario.test.ts:208` |

## The four `bytes` differences

PLATFORM's probe listed four `bytes` differences (`snap-force-again` and `snap-show-purged`, at `…/message` and `…/details/recovery`), "not baselined", and ran no pair on
the parent. The parent comparison exists: my position batch of 2026-11-22 11:23 ran `cli-rm-force-snapshots` **matched** on the build of main 4b159167 (batch summary
`6edec52999a37504d32861c2d7594360aae72c170022805644dd4957f7239874`, the pair's result `0339af9c4df41621acfeb92da4a18ed4cef14b4e8523f89cd8cc605c85aba18d`), and its 146
recorded differences by kind are `binding` 77, `ledger` 25, `normalization` 30, `capture` 10 and `bytes` 4, the same four at the same four steps and paths. So they were
there without fc31e89c: each is the Scenario's own `bytes` template of the Task's id prefix, which differs by build and is expected to. After this change the same
result should show `ledger` 20 (the five fault witnesses are gone), the other four counts unchanged, `unwitnessed` 0, verdict `matched`.

## The pairs

One lease, 2026-11-22 12:11:14 to 12:16:41, `run-fc31e89c.sh` (sha256 `ba1478d7d4ca9fa311cf53baf9941a0e77ffcfb9069fde9d2401af386ac043c0`) on this branch at `9213cd93975484ff56d0377e783f7c26707f0f91`
(the code head is `d769f6d3f3af2caa3eebcda959baf509896df004`; the report commit above it changes no apps, packages, harness or scripts file, which the script checks). Candidate 15 `d9a9ef9a`
compiled, against the rewrite built offline from a fresh clone of `d769f6d3` (contract `4a8ff0fb094d04c75941a91565eb531e9d73a43643545527f56f725784252a16`, `todo`
`83e79b2b76ffcb1e98b86a56e05e64b855648b2019190cd4175dd0f6cc2f31bd`, `todo-server` `5dbe153e972716fde7f33da023c1a2001fa6bb0f13d60e8a442202a0e2c40270`). Script exit 0, no stop.

| Step | Exit | Verdict | Result sha256 |
| --- | ---: | --- | --- |
| the whole harness suite | 0 | 88 files, 767 tests passed | |
| pair 1, `cli-rm-force-snapshots` | 0 | **matched**, 141 differences, 0 unwitnessed | `654bf6b44e8b224c1ad762e27d6c2888523dfb3583444bed03dfc08238ca6644` |
| pair 2, `cli-rm-force` | 0 | **matched**, 530 differences, 0 unwitnessed | `3398f3fbbedfc68276bbccfac1c163dda00d62bd0ce5f014e55208923dc890df` |
| pair 3, `http-m63-purge-contract` (the rewrite alone) | 0 | **passed**, 30 of 30 | `b80410baeb126bb43ff522ad5074cf238a8bea4ce70d44140190bf760dcdf248` |
| the position batch of 22 (the 09:15 rule) | 0 | **21 matched**, 2 no-runner (`http-m51-catalog-views-ordinary`, `http-m55-dependencies`), 0 not run | summary `f2c62b4fb70728a3589cc81e86db520a1cfb4c68e96cac221e000f5ffbd07eb5`, journal `7bfec6192ce10c8ff0767766737ba872b4996e3faf8ec1b6b8abcfd3c4bbe9ed` |

**Pair 1, the differences by kind:** `binding` 77, `normalization` 30, `ledger` 20, `capture` 10, `bytes` 4. Against the 11:23 matched result on main 4b159167 (146 differences) only `ledger` moved, 25 to 20: the five
fault witnesses are gone, as predicted. The four `bytes` are the same four at the same steps and paths (`snap-force-again` `/output/value/message` and `/output/value/details/recovery`, `snap-show-purged`
`/body/message` and `/body/details/recovery`). **At `snap-force-fault` the only difference is the `generated_at` normalization**; the step's nine expectations, five of them the retired witness's paths, held on both
builds. So the step is pure parity.

**Pair 2:** `binding` 362, `ledger` 76, `capture` 37, `bytes` 29, `normalization` 26. `snap-force-fault` is not a step of that Scenario.

**The first attempt (12:09:55 to 12:10:09) stopped before any pair.** My first script passed the Scenario files to `m63-oracle.ts` as repository-relative paths, and that script asserts every path is absolute (`m63-oracle.ts:32-33`).
The suite had passed (88 files, 767 tests); no server, Electron or pair started. The L2 ruled the corrected script (the four substitutions and a guard that stops the dry form on a relative Scenario path) a first run, not a rerun, since
the stop came from the caller's arguments before a verdict. Friction entry 83.

**What the pairs do not show.** They show the CLI prints candidate 15's row for this refusal and that no other pair of the position batch moved. They do not show the Purge route under a load of Snapshots, and no UI ran in this window (the
Electron client is not part of these pairs).
