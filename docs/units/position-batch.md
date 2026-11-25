# The position batch: one list of the Scenarios that compare a position, and one runner for their pairs

Branch `surfaces/position-batch-tools`, from `http-m65-sse-revoke` `7484f63ea7a2fa878ac0fdb619bdf6b9a662e55e`. Four commits: the list
`1cd4fdfc4c7ebe3cb6e90ff6e495059310f87e47`, W1's two runners moved in `90a3e1f`, the batch `a9c85a0257967ba0e23cb6a47fa08e159dad34e3`,
and the build-file refusal `b71342533b3688ad3efbd29da554e2813317827e`. The head of this report's own commit is in the hand-off
message. The comparison target is candidate 15 at `d9a9ef9a`, compiled.

## Why

The L3 ruled on 2026-11-22 09:15 that a unit that changes which audit or History rows get written reruns **every merged two-sided
Scenario that compares an Operation-log position**, not only the ones in its own area. The case was dc37e014's extra
`mutate/profile_scope` row on a denied Revert: it moved the position of everything after it, and `http-m63-transfer` broke. Nobody
saw it until e4215ea6's cross-line pairs, because `http-m63-transfer` was not on dc37e014's list. PLATFORM's search found 26 of the
30 Scenario files; the script is now the authority.

## The list

`harness/scripts/position-scenarios.ts [--why] [--count]` reads `harness/scenarios/*.json` as plain JSON (no build, no port, no HOME)
and prints each two-sided Scenario that compares a position with the steps that do it. Today that is **24 Scenarios and 432 steps**:
23 on main and `http-m65-sse-revoke`. Eight rules decided it when this was written (a ninth, `literal-position`, and a tenth, `frame-id`, came later, and the eighth, `audit-span`, is retired: see the later changes), and the steps that brought each:

| Rule | What it matches | Steps | Scenarios |
| --- | --- | --- | --- |
| `seq-field` | a pointer segment `seq`, `original_seq`, `seq_before`, `seq_after`, `known_seq` (never `sequence`, and since D0c never `seq_delta`, a difference of two positions) | 405 | 21 |
| `operation-position` | `operation_position`, in an expectation, a capture, a tie or a binding | 308 | 24 |
| `rejection-rows` | `auth-rejections` or `rejections` rows, unless `bare` and no `since` | 41 | 5 |
| `position-input` | a binding or a literal into `since` | 37 | 1 |
| `last-event-id` | a `lastEventId` in an answer, or sent as an input or a Last-Event-ID header | 30 | 2 |
| `position-field` | the catalog's `position` and `known_generation` | 15 | 3 |
| `seq-offset` | an expected value bound to another step's position plus an offset | 15 | 5 |

A step can match several. Two cases the brief did not name turned up: `seqOffset` bindings (`m7-9-refused-delete`) and the catalog
`position`. Three sets are pinned by name in `position-scenarios.test.ts`, and a Scenario file in none of them fails it:

- **one-sided** (no candidate 15 side, so not two-sided; each has its reason in `oneSided`): `http-m63-purge-contract` (rewrite alone, its
  boundary says so), `http-m54-catalog-stamp-upgrade`, `http-m63-catalog-stamp-upgrade` and `http-m66-catalog-stamp-upgrade` (one migrated database each),
  `m48-electron-task-history` (the Electron harness, one build). PLATFORM's 26 is the 23 plus the first three.
- **position-free** (two-sided, compares no position): `http-m53-quick-add`, `m2-9-scoped-token`, `m6-5-profile-list`.
- **listed**: the 24, as literals; both full listings are pinned in `harness/fixtures/position-scenarios/` (`list.txt`, `why.txt`).

The test has 14 tests. **33 mutants**, one per rule and per place a pointer is read (expectation path, expectation binding, capture, tie,
step binding), the one-sided entries and the filters, are red (`mutants/out-position-20261122-093950.jsonl`); a first run left two green
(a tie's `path` side and an expectation binding's `valuePath`), now asserted.

### Later change: the `literal-position` rule (2026-11-22, L2 12:17)

The Oracle compares every leaf of a step's observed output (`harness/src/oracle.ts:98` `visit`: equal leaves leave no record, a differing leaf without a rule is
`unexpected`), so a position that no pointer names is still compared. The one place the list could not see it was an expected literal: a step that writes a whole
reply out as `value` holds `operation_position` or `seq` where no pointer, binding, capture or tie names it. The ninth rule, `literal-position`, matches an
expectation whose `value` holds a position key at any depth (the same keys `pointerRules` reads: `operation_position`, a `seq` segment, `position`, `known_generation`,
`lastEventId`), **when that expectation's own pointer names none** (a pointer that already names a position is that other rule's). It adds 8 steps in 6 Scenarios, all already
listed: `cli-m54-set-recurrence` `history`, `http-m61-attachments` `history-a-repeat` and `http-m62-import` `close-conflict-history-repeat` are new to the list, and
`http-m51-catalog-views-ordinary` `unchanged`, `http-m62-import` `cap-apply-history-repeat` and `m7-9-missing-targets` / `m7-9-refused-delete` `history-literals` and `history` gain the
rule name. **The list is still 24 Scenarios; it is now 435 steps; the rerun set does not change.** Measured at the same time: of the 31 Scenario files, 24 are listed, 4 are one-sided and 3 are
position-free, and those three expect each reply's whole `/body` as a literal with no position key. `harness/fixtures/position-scenarios/list.txt` and `why.txt` are regenerated.

Four mutants, one change each, restored by `git checkout --` with an empty `git status --short` after each, every one red on a named assertion in `position-scenarios.test.ts`:
the key list loses `seq` (`:77` the pinned list, `:302` the nested key), the walk stops at depth 1 (`:302`), the rule is left out of `positionRules` (`:77` and `:299`), the pointer skip is
removed (`:78` the pinned why-listing and `:332` the pointer-named expectation reports one rule, not two).

### Later change: `audit-span` is retired (P1 79f92716, unit D1)

The `audit-span` step kind counted the operations between two positions, a count that is each build's own (the owner, 2026-11-22 12:30). Unit D1 removed the nine span steps of `cli-profile-scope` with the kind's decoder and this rule, so **the list is still 24 Scenarios and was 426 steps** (435 before); D2 part 2 made it 429 (see below). The rerun set does not change. A Scenario that still named the kind would be refused as an unknown step. Current steps per rule (`why.txt`): `seq-field` 387 in 21 Scenarios, `operation-position` 299 in 24, `rejection-rows` 41 in 5, `position-input` 37 in 1, `last-event-id` 30 in 2, `frame-id` 19 in 2, `position-field` 15 in 3, `seq-offset` 15 in 5, `literal-position` 8 in 6.

### Later change: three steps join (P1 79f92716, unit D2 part 2)

The daily Snapshot's `seq` was witnessed (never stated) at 12 listings; retiring the witnesses, D2 states the candidate's literal 0 there, so three listing steps that carried no position expectation (`dr-files` of `http-m65-delete-rules`; `dl-files-before` and `dl-files-dry` of `http-m65-delete`) now compare one: **24 Scenarios and 429 steps**. Per rule (`why.txt`): `seq-field` 390 in 21 Scenarios, `operation-position` 299 in 24, `rejection-rows` 41 in 5, `position-input` 37 in 1, `last-event-id` 30 in 2, `frame-id` 19 in 2, `position-field` 15 in 3, `seq-offset` 15 in 5, `literal-position` 8 in 6. The rerun set does not change.

## The runner map

`harness/src/position-runners.ts` is data: Scenario id to runner, and the command line each runner takes. The set of Scenarios always
comes from the list, so a Scenario on it with no entry is an error.

| Runner | Scenarios |
| --- | --- |
| `harness/scripts/m63-oracle.ts` (10) | `cli-m63-transfer`, `cli-profile-scope`, `cli-rm-force`, `cli-rm-force-snapshots`, `http-m63-transfer`, `http-m65-delete`, `-delete-cut`, `-delete-rules`, `-lookup`, `-sse-revoke` |
| `harness/scripts/m53-cli-activation.ts` | `cli-m53-quick-add` |
| `harness/scripts/rewrite-oracle.ts` (runs both, cannot run one) | `m4-2-cli-task-versions`, `m2-9-task-core` |
| `apps/cli/test/packaged/search-oracle.ts` | `m52-cli-legacy-search` |
| `harness/scripts/m54-pair.ts` (W1's, moved in) | `cli-m54-set-recurrence` |
| `harness/scripts/m56-pair.ts` (W1's, moved in) | `cli-m56-review-export-obsidian` |
| **none (8)** | `http-m51-catalog-views-ordinary`, `http-m54-series-occurrences`, `http-m55-dependencies`, `http-m61-attachments`, `http-m62-batch-edit`, `http-m62-import`, `m7-9-missing-targets`, `m7-9-refused-delete` |

**W1's runners** were written for P1 f9e70b82 window B and lived under that unit's `.scratch/p1-f9e70b82-evidence/runners/` with absolute
imports into its worktree. They are moved with relative imports and the same logic; the originals' sha256 are
`94b87d5e30c77d796fdc8dcde81bcd4e9a244dd09cc5cc0ec45020fa5301ecf3` (`m54-pair.ts`) and `046dd891ec2cedce6c7204da00ab72dd2ff4fcdf416af6c2f4589c50f88d7191`
(`m56-pair.ts`). The contract id is read from `packages/contract/src/contract-id.ts` as text, because the harness imports no app code.

**The eight with no runner** have no live candidate 15 against rewrite runner anywhere in the repository or in the worktrees' `.scratch`
folders: their unit reports describe a hand-built setup per Scenario (Profile, Tokens, seeded data) that was never committed. P1
21b3086e files their recipes. Until it lands an audit-changing offer covers 16 of the 24.

## The batch

`harness/scripts/position-batch.ts <candidate bin dir> <rewrite bin dir> <build receipt> <batch dir> [--only ids] [--dry]
[--allow-missing] [--timeout-seconds N]` runs one pair of each listed Scenario, in list order, through its runner, as a child process
group with an alarm, and **stops at the first pair that is not `matched`**. It writes its own folder (mode 0700, must not exist): one
folder per runner with the stdout, stderr and result files, `position-batch.jsonl` (argv, times, exit, verdict, each result's sha256)
and `summary.json`. It deletes nothing. A runner that exits 0 while its result does not say `matched`, that leaves a process group, or
that leaves anything under the real HOME's `.todo` fails. A Scenario with no runner is `no-runner`, and the exit code is 4 unless
`--allow-missing`. It binds no port and takes no lease; the window script around it does. Exit codes: 0, 1 a pair not matched, 2 bad
arguments or a missing build file, 4 a Scenario with no runner.

**It refuses to start, before it makes its folder (`--dry` included), if a build file is missing** (b7134253): both builds' `todo` and
`todo-server`, the rewrite's engine and receipt, and the candidate's `receipt.json` when `rewrite-oracle.ts` is to run. That is the
failure of the first use, below.

`position-batch.test.ts` has 17 tests: an injected spawner, real children for the process-group cases, the map against the list, the
literal command line of every runner, that every named script exists, the verdict rules, the folder and its modes, `--dry` and
`--only`, and the refusal. **65 mutants** (stop at the first, an `incomplete` or `different` result read as matched, a missing result
read as matched, a missing runner counted as run, `--allow-missing` ignored, argument order per runner, the sha256 of the wrong file, an
existing folder reused, folder modes, the timeout and the process-group kill, the home guard, each runner script's name, and each file
of the build check) are red (`mutants/out-batch-20261122-100258.jsonl`). A first run left four green (a dead check, now removed; the
working directory, the timeout and the leftover kill, now asserted).

## The first use

**The build.** The rewrite compiled offline from a fresh clone of the local combined branch `surfaces/position-batch-first-use`,
`cf46c4877aad91d2b24524abbbed87ffb3a42829`, tree `1281bc3241b0d4a898d405b1ad04088893a95eb8`: the batch (`a9c85a02`), main `8be65335`
(P2 e4215ea6, the dry run on move and copy) and `surfaces/transfer-auth-window` `7587f87f`, which carries PLATFORM's c4167f77 `9c7cfdf6` (a
refused Revert records `read` at the door, `authenticate` for a moved pair, `mutate` otherwise). Receipt: `todo`
`296f01c56ab0b52450709bb9f79d0b00abf66131685bff5d9c9545ec2291c756`, `todo-server`
`552b76dc578215f357886d279964af3f8f86be743469548b7701773986c22f3a`, engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`,
contract `edfd144720c5fbc266d146390ec24e99d611395d5ce46b8bc5694a7ba96c0a84` (read from that tree).

**Against PLATFORM's `c8614fd3`.** This build is not PLATFORM's offer tree, and the difference is two comment lines: `git diff cf46c487
c8614fd3 -- apps packages` shows only `packages/store/src/append/revert.ts` and `apps/server/test/packaged-refused-audit.test.ts`, one line each,
the line references `:1989-1998` and `:1990-1999` in comments (`ece25fa5`). The behaviour is the same, so this batch stands for `c8614fd3`.

**The window**, 09:53:41 to 10:00:09, one `sh` call, no rerun, a folder of its own (`position-first-use-20261122-095341`):

- the harness suite once: exit 0, 85 files, 723 tests;
- three opposed pairs each of `cli-m63-transfer` and `http-m63-transfer`, all matched, with `tr-window` and c4167f77 and no witness for
  the row (result sha256 `8193a333…`, `8b6e3439…`, `7df3c05d…` for the CLI; `897d7b0b…`, `67a6e453…`, `60dae443…` for the HTTP);
- the position batch with `--allow-missing`, journal sha256 `db0cc06ed858a795a4a0502bdcc68fac82c491cbfcb351b9f1b8d236c21522a5`: 13
  Scenarios matched, the 6 `no-runner` that come before `http-m63-transfer` were reported, and the batch **stopped at
  `rewrite-oracle`** after 0.2 s, before `m52-cli-legacy-search` and the two `m7-9` Scenarios that follow it. `rewrite-oracle.ts` reads `<candidate dir>/receipt.json` as its first act, and the candidate build
  folder I passed held only the two binaries. That was my setup, not a mismatch. The receipt came from the retained candidate 15
  build, whose `todo` is the same binary (`fff88ee1…`), and the batch now refuses a missing one before it starts.

| Scenario | Runner | Verdict | Seconds | Result sha256 (first 16) |
| --- | --- | --- | --- | --- |
| `cli-m53-quick-add` | m53 | matched | 7.8 | stdout |
| `cli-m54-set-recurrence` | m54-pair | matched | 3.8 | stdout |
| `cli-m56-review-export-obsidian` | m56-pair | matched | 17.7 | `666f7825169ee0fc` |
| `cli-m63-transfer` | m63-oracle | matched | 39.5 | `e83974291173569b` |
| `cli-profile-scope` | m63-oracle | matched | 53.7 | `e62640c8a0686bfb` |
| `cli-rm-force` | m63-oracle | matched | 16.9 | `cf5f20484f03290a` |
| `cli-rm-force-snapshots` | m63-oracle | matched | 8.6 | `a2f41a060a6527bf` |
| `http-m63-transfer` | m63-oracle | matched | 10.6 | `566134e3fa68a9dc` |
| `http-m65-delete` | m63-oracle | matched | 9.4 | `7f03b588821d8f46` |
| `http-m65-delete-cut` | m63-oracle | matched | 6.6 | `f28b3adc0bf82dc5` |
| `http-m65-delete-rules` | m63-oracle | matched | 10.1 | `4201a3ced59ad6ae` |
| `http-m65-lookup` | m63-oracle | matched | 24.3 | `658408c4bef2f75b` |
| `http-m65-sse-revoke` | m63-oracle | matched | 8.2 | `165b8f36dfb5bc59` |

**The remainder**, 10:01:39 to 10:01:54, `run-position-remainder.sh`, one call, with the same checks: `--only m2-9-task-core,m52-cli-legacy-search`,
exit 0, summary sha256 `1009b0bf524dcb10f2f9c380b85df8c01a5975789bc617e03f4d306a9436bc67`, journal sha256
`e4321b4156934ced89dcc59f138ec1154e3d81e007d474230e6a92980cb2433c`: `rewrite-oracle` matched (`m4-2-cli-task-versions`
`4a1dcfbe80c67a7654d2c8edd908aaa9ed01b8e857b2d4701059b4c448bf9207`, `m2-9-task-core`
`d49d153d03f82e5cf6f629d8619526925a571271b9a2e2481d389da9e0813fba`) and `m52-cli-legacy-search` matched (stdout sha256 `cf0ad2f588f796f9…`).
Both censuses were clean: lsof 14310 empty, no process of the batch left, `~/.todo` absent.

**So 16 of the 24 Scenarios matched once on `cf46c487`, 8 are `no-runner`.**

## The `tr-window` change to `http-m63-transfer`

Branch `surfaces/transfer-auth-window`, one commit `7587f87f1611c5869a7ba720e8c0f3750906a3e2` on PLATFORM's c4167f77 `9c7cfdf6` (+51 −5 in
four files; PLATFORM carries it in `c8614fd3`). `revert-move` expects the literal position seq 26, so a refusal that candidate 15 writes
only when a UTC minute turns would move it. Both builds write one `AuthAttemptRejected` row per actor, Profile, action and detail inside a
UTC minute, and after c4167f77 a refused Revert records `read` at the door and dedupes against the Token's earlier denied `read` on both
builds, so no new row is written in the minute; across a boundary candidate 15 writes one. The Scenario now opens an `auth-window` step,
`tr-window`, right before its first refusal (`move-source-scoped`): the `m63-scenario` test pins its shape, its plan, that the four 403
refusals all come after it and the first right after it, and the counts move to 54 steps and 4,660 expectations. 8 of 8 mutants are red
(the window dropped from the Scenario or the plans, its kind changed, its `/ready` expectation flipped, moved after the first refusal or
to the start, its surface changed, its id renamed in one file). With it and c4167f77, `http-m63-transfer` matched three times on the first
use with no witness for the row.

**`cli-m63-transfer` is not exposed, so it has no window.** Its only refusals under a scoped Token are its last four steps
(`move-read-only`, `move-writer`, `copy-other` and `revert-reader`, 106 to 109); the last position it compares is step 105
(`create-wtask`, seq 107), so an extra row can move no compared position. Its other non-owner step, `move-unscoped`, succeeds with
exit 0. It matched three times on the first use as well.

## What this does not prove

- **The eight without a runner** are not covered, by name: see the table above and P1 21b3086e.
- **One pair each**, so a Scenario whose result depends on the UTC minute is not exercised across a boundary. `http-m63-transfer` has
  `tr-window`; `cli-profile-scope`, `http-m65-delete`, `-delete-cut`, `-delete-rules`, `-lookup` and `-sse-revoke` open an `auth-window`
  of their own; `cli-m63-transfer` is not exposed (its refusals are its last four steps, after the last position it compares). The
  others were not checked for it.
- **The pairs ran on the build above, not on every merged head**: an offer that changes the audit rows runs the batch on its own build.

## Files

`harness/scripts/position-scenarios.ts`, `harness/src/position-scenarios.ts`, `harness/fixtures/position-scenarios/{list,why}.txt`,
`harness/test/position-scenarios.test.ts`, `harness/scripts/position-batch.ts`, `harness/src/position-batch.ts`,
`harness/src/position-runners.ts`, `harness/test/position-batch.test.ts`, `harness/scripts/m54-pair.ts`, `harness/scripts/m56-pair.ts`, the
README section "The position batch". No existing runner, Scenario, Ledger row or `apps/**`/`packages/**` file changed.
