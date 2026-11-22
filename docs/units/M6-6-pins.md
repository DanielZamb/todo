# M6-6 Part 3: pins on Access Token issue, refusal order, Session expiry and the sign-in lockout

Task `4f794cad-61e5-4343-8d15-0f28ad48dda1` (`rw-m6-6`), PLATFORM worker, branch `platform/m6-6-auth`. Base: Part 1's report `63280202`, then main `6df0ba77` merged (`ab49b287`). The comparison target is candidate 15 at `d9a9ef9a`, read with `git show d9a9ef9a:<path>`; compiled candidate 15 only from the read-only `c15-bin` directory, under the section 5 profile, with a scratch HOME. This is the second of three offers in one Task and is offered together with Part 1 (`M6-6-cleanup.md`); Part 2 is `M6-6-reset.md`. A report cannot cite the commit that holds it, so its own SHA is in the hand-off message.

| Commit | What |
| --- | --- |
| `dce46369cf7d4b1fe13be84e1d84bb5a47e4579c` | the pins: a compiled fixture of ten cases, its test, three manifest entries |
| `65278b693d07809ea720a45277ccfd36ae698a99` | the D12 restamp of the `sign_in_locked` row and its eleventh case |
| `25e40a352da020b8d42f4a14c2222f8a6bc21673` | the revert of `65278b69`: the restamp and its case are removed together |

The two fix rounds that the full packaged suite required belong to Part 1 and are in `M6-6-cleanup.md` (`ed97a0c4`, `05f5c789`). This part's own tests needed none.

## Status

| What | State |
| --- | --- |
| Ten cases pin the sign-in lockout, Token issue, refusal order and Session rows | Green on `25e40a35`: `server-authority-lockout-rules` passed 10 of 10; the full packaged suite is green (58 files, 295 passed, 0 failed, 0 skipped, census clean). |
| R, G and mutants P1 to P21 | R red on the one new case alone, G green, all 21 mutants killed. Taken on `061e8712` with the eleven-case file; see "Tests and mutants". |
| The compiled pair against candidate 15 | Matched on the second run; the first run said `different` for reasons in my script, not the builds. See "The compiled pair". |
| The D12 restamp | Built, proven red then green, then **dropped** under the L3's 12:30 rule. |
| Gate | The L2's: `pnpm check` and the clean-clone gate. Not run by this worker. |
| Fix rounds in this part | 0 of 3. |

## What this part found

The planning table listed thirteen rows as "equal in source, unpinned" or "different". Twelve are equal to candidate 15 and are now pinned. One differed, was fixed and proven, and was then dropped.

### The L3's 12:30 rule, and how it sorts the pins

Parity is the outcome: CLI output and exit codes, HTTP statuses and bodies, data, the History of accepted changes, and client events in order. Candidate 15's internal method, refused-request audit labels, their dedupe and counts, absolute Operation-log positions and clock-read counts do not bind. The ten cases pin both kinds of thing, and this report keeps them apart.

| Case | c15 rows | Outcome pins (the parity claims) | Audit-row pins (our behaviour, not parity claims) |
| --- | --- | --- | --- |
| `busy` | D2 | the fifth sign-in in flight is `sign_in_busy`; the four are answered | the `sign_in_busy` row, once a minute; twelve Session rows |
| `reopens` | D3, D4 | ten wrong passphrases give 401 each; the right one then gives the locked refusal with `lockedUntil` an hour after the tenth; one millisecond early still locked; the next attempt at the lock's last millisecond is answered; ten more lock it again; the right one at that end is issued | none |
| `success-ends-run` | D5 | nine wrong, a correct sign-in, nine wrong, a correct sign-in: never locked | the counts of 18 wrong rows and 2 sign-in rows |
| `no-owner` | D5, D7 | attempts with no Owner count toward the lock; setting the Owner up ends the run | the one `setupOwner` row |
| `locked-rows` | D8 | every locked attempt is answered with the same `lockedUntil` | the `sign_in_locked` rows and their one-a-minute rule |
| `lengths` | D10 | an empty or 1,025-character passphrase is `invalid_request`; 1,024 characters is a wrong passphrase; ten refusals never lock | the `invalid_request` rows, once a minute |
| `profile-row` | D11 | none | a refusal row stored with a Profile does not join a run (the rewrite filters `profile IS NULL`, candidate 15 does not; no row either build can write differs) |
| `token-issue` | B2, B4 | an expiry equal to or before now, an unknown Profile, a used name, an empty name and a 201-character name are each `invalid_request`; an expiry one millisecond ahead is issued | the rejected rows (actor the Session, profile null, once a minute) and the success rows |
| `check-order` | B5 | the first reason wins in the order unknown, revoked, expired, owner route, Profile, write scope | none |
| `session-rows` | C1 to C3 | a Session is valid for exactly seven days, is not renewed by use, and a second is independent | the sign-in rows; the Session's credential row |

Rows here are the Operation log's auth rows. The tests stay as they are, and a change to the audit design that moves them will change them; they are not parity evidence.

### D12: built, proven, dropped

A sign-in waits behind at most three others, each an Argon2 verification of a few hundred milliseconds. Candidate 15 reads the clock for a `sign_in_locked` refusal when it reaches the writer, after that wait; the rewrite read it when the call began. The one-row-a-minute rule compares that stamp with the minute, so a locked attempt that began just before a minute ended and was written just after it was suppressed by the rewrite as a repeat where candidate 15 writes a new row. Commit `65278b69` stamped the row with the clock at the write and added a case, `locked-minute-edge`, that moves the clock between the two readings (59.900 s and 60.100 s).

It was proven red then green: run R, the one-line fix reverted with everything else at head, left ten of the eleven cases green and `locked-minute-edge` red at its `rows` field; run G, the fix in place, left all eleven green. The L3 then ruled (12:30) that refused-request audit labels and their dedupe are not binding, which makes the restamp a method difference with no outcome behind it, so it was dropped: `25e40a35` reverts it. The revert is byte for byte the inverse of `65278b69` (the staged diff equals `git diff 65278b69 65278b69^` for the three files, and the three files equal `dce46369`'s). The plan had put the minute-edge test in the first commit, red until the fix; it moved to the second commit so the first passes the clean-clone gate on its own SHA, and the evidence for D12 is run R.

## Rows added or changed

None. The restamp was the only row change this part made, and it is reverted.

## Tests and mutants

One compiled fixture, `apps/server/test/fixtures/authority-lockout-rules.ts` (463 lines), runs one case per argument on its own scratch database and a clock it moves by hand, so nothing sleeps. `apps/server/test/authority-lockout-rules.test.ts` compares each case field by field with the field name as the assertion message, so a failure names the field and the value received (the weakness Part 1's report records for four of its mutants). New manifest entries: build `authority-lockout-rules`, variable `TODO_AUTH_RULES_FIXTURE` (`binDir` and the sidecar), file `server-authority-lockout-rules` (outer). 57 to 58 files, 57 to 58 variables, 38 to 39 builds.

Every run is `subset.ts all --only server-authority-lockout-rules` under the section 5 profile: controls 1 to 5 passed in each, no process group or listener was left behind, about 18 s each. They ran on `061e8712`, which still had the restamp, so the file had eleven cases. After each mutant the tree was restored with `git checkout` and `git status --short` was empty; the last restore was checked against `061e8712` (`git diff --stat` empty). Each binary was hashed and deleted before the next. Evidence is under `.scratch/evidence/part3/` (118 entries, SHA-256 `dd3f5ece0e13141575eb3368cc4275ad537451c7424972cca0ad1b6f0358d173`).

| Run | What changed | rc | Red at | Binary sha256 |
| --- | --- | --- | --- | --- |
| R | the restamp reverted (the one-line fix removed) | 13 | `locked-minute-edge` at `rows`; the other ten pass | `6040a79e…cd69` |
| G | none | 0 | 11 of 11 pass | `ff9c307e…ee97` |
| P1 | no row for the busy refusal | 13 | `busy`, `lengths` at `rows` | `660c612f…6c6d` |
| P2 | the one-row-a-minute rule removed | 13 | `busy`, `locked-rows`, `locked-minute-edge`, `lengths` at `rows`; `token-issue` | `63851f1a…ef94` |
| P3 | the lock's end `>=` becomes `>` | 13 | `reopens` at `lockedAgain` | `98d4c695…7a07` |
| P4 | the run's reset at the lock's end removed | 13 | `reopens` at `lockedAgain` | `18388a13…f2e8` |
| P5 | `time < until` becomes `<=` | 13 | `reopens` at `second` | `6ef6ea5c…a114` |
| P6 | a correct sign-in no longer ends a run | 13 | `success-ends-run` at `after` | `7706b89c…7abe` |
| P7 | the Owner's setup no longer ends a run | 13 | `no-owner` at `after` | `6d06e589…2214` |
| P8 | the passphrase limit `>` becomes `>=` | 13 | `lengths` at `longest` | `70c0da97…5cb8` |
| P9 | the lock query stops filtering on `invalid_passphrase` | 13 | `lengths` at `afterTen` | `c5dc73eb…0362` |
| P10 | the lock query stops requiring no Profile | 13 | `profile-row` at `after` | `1c3e79f0…3aac` |
| P11 | five sign-ins admitted in flight | 13 | `busy` at `first` | `e73f6eeb…8140` |
| P12 | the failure limit 10 becomes 11 | 13 | `reopens` at `lockedAfter`, `no-owner` at `locked`, `locked-rows` and `locked-minute-edge` at `first` | `c3129397…8240` |
| P13 | the lock lasts 30 minutes | 13 | the same four cases and fields | `e8ed2ea9…9d3a` |
| P14 | an expiry equal to now is accepted | 13 | `token-issue` at `atNow` | `f5f56e4e…06a2` |
| P15 | the name limit dropped (only the empty name refused) | 13 | `token-issue` at `long` | `49bad91f…9595` |
| P16 | `expired` checked before `revoked` | 13 | `check-order` at `revokedAndExpired` | `b318cebf…6afe` |
| P17 | `owner_required` checked before `expired` | 13 | `check-order` at `expiredOnOwnerRoute` | `8f5db27c…6a57` |
| P18 | `write_scope` checked before `profile_scope` | 13 | `check-order` at `profileBeforeWriteScope` | `ca9dc27d…05a5` |
| P19 | `profile_scope` checked before `expired` | 13 | `check-order` at `expiredBeforeProfile` | `3cdf2b6d…79a8` |
| P20 | a Session lasts six days | 13 | `session-rows`, the issued expiry | `cb6c1309…7f0a` |
| P21 | the sign-in row's actor is not `owner` | 13 | `session-rows`, the sign-in rows | `0380b5b5…98b2` |

All 21 mutants are killed. **Each is also killed by a case that survives the revert.** P2 and P12 and P13 reach `locked-minute-edge` among other cases, and none of the 21 relied on it alone, so the table stands for the ten-case file now at head. P5 was red earlier than predicted (at `second`, the first attempt of the next run at the lock's last millisecond, rather than the last field); P11 answered `issued` for the fifth sign-in.

## The compiled pair

The same sixteen HTTP steps on stock candidate 15 (`c15-bin`) and on the rewrite, each under the section 5 profile with its own scratch HOME, Store and ephemeral port (harness runners; the five controls passed inside each): the Owner signs in and writes a Task; ten wrong passphrases; the right passphrase while locked; the right passphrase again; a wrong passphrase while locked; the Owner writes a Task again. What is compared is each step's status and body with timestamps, ids and the Task's generated fields masked, that `locked_until` is an hour after the tenth wrong passphrase, and, as an observation, the gap between the two writes' operation positions against a prediction.

**The first run said `different`, and the difference was in my script.** Its lockout steps were identical, but it left the Session's generated `id` and the Task writes' ids unmasked and compared the Task body's version fields, which candidate 15 names `entity_version` and `row_version` and the rewrite `version` (the Oracle already handles the `row_version` against `version` pair, `harness/README.md`, and it is not lockout behaviour). I kept that run's results (`results/`, comparison sha256 `02bf6ead76dc68ce5d554639d1f4cdda236b5c0b7134aff48d4821325f3d7927`), corrected the normalizer in the private script, and ran again into a new folder. **The second run matched (rc 0).** The rewrite build for both runs was `061e8712` (so it still had the restamp, which affects only the stamp of a refused-audit row the pair does not compare).

| Step | Candidate 15 | Rewrite |
| --- | --- | --- |
| Owner sign-in | 200 | 200 |
| ten wrong passphrases | 401 `Unauthorized` `invalid_passphrase`, each | the same, each |
| the right passphrase while locked | 429 `TooManySignIns` "Sign-in is locked after 10 wrong passphrases until <timestamp>. Wait, or run todo reset-passphrase on this Mac." with `locked_until`, exit 3 | the same |
| the right passphrase again | 429, the same body | the same |
| a wrong passphrase while locked | 429, the same body (not 401) | the same |
| `locked_until` | an hour after the tenth wrong passphrase, and the same in all three | the same |
| the gap between the two Task writes' positions | 12 (ten wrong rows, one `sign_in_locked` row for the minute, the write), as predicted | 12, as predicted |

The positions are an observation; under the 12:30 rule the claim is the status and body of every step. The D12 minute edge is not reachable on a real clock, so the hand-moved-clock fixture was its proof.

`candidate.json` and `rewrite.json` of the second run are byte-identical (sha256 `58bcb1d5fe7cba303ccf68c9d859bf6fc7c1c3a21ea272ac757ef19008f1993d`); its comparison is `7ed9e9d57c19e102af5af1a3139522973fa5dfada7dc8f6e1ad2d15eec611293`. The receipts are one manifest, `.scratch/lockout-pair/SHA256SUMS` (16 entries), digest `5bb42cb8481458c1dfe216951624e7bc92f9893e9ad44420a1200f5012488eef`.

| Build | Identity |
| --- | --- |
| candidate 15 | source `d9a9ef9a8f7f1c49ba309025d33016471389669f`; server `7030f183578510af582e34bd9a95ee4733cc9307b6160d2406e427f11a6d398a`; CLI `02b659c0a450bb9ed6ae4f435bc3ef73716a9b8aa747e773aceec80d2a87233e`; contract `4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc` |
| rewrite | source `061e87127a4f0b0cd89d372350da6110b98afb43`; server `8537ac15037e85d6c14b2bf27a6de66cae09e96a479bc7e80f8d0d16a68199ba`; CLI `84031c37a910d7d990a43ef897936392936f40e3e7526524d785d7b3ad214000`; engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`; contract `edfd144720c5fbc266d146390ec24e99d611395d5ce46b8bc5694a7ba96c0a84` |

The rewrite build was deleted after the runs.

## Spans and budgets

None added. No Interaction is added and no Budget row.

## Reviews (section 9)

### server-core-structure (author)

- **One job per file.** The fixture holds ten cases of one concern (the authority's lockout, issue and refusal rules) in 463 lines, below the 600-line trigger; the test file compares and does nothing else. The rules themselves are untouched product code: `sign-in.ts`, `owner.ts`, `resolve.ts` and `audit.ts` each keep one job, and the net change to them is zero.
- **Commands apart from queries; thin adapters.** Not applicable: this part adds tests only.
- **One owner per invariant.** The fixture's `profile-row` case reaches into the Operation log through `controlDatabase`, imported from `authority-provisioning.ts`, a large fixture module, to insert ten synthetic rows. That couples this fixture to that module for one case.

### post-implementation-review (author)

1. **Complete: yes** for the rows it claims. Each outcome pin is tied to a case and at least one mutant. Of the thirteen planned rows, D11 pins only our own row filter and D12 was dropped, so they have no outcome pin. The candidate 15 side is shown by execution only for the lockout's statuses and bodies (the pair); every other row is equal **in source** and unproven by execution.
2. **Usable by a new caller: yes.** `node fixture <case> <dir>` runs one case and prints one JSON object; a failure names its field.
3. **Form follows function: partly.** The cases are named for the rule they pin. The audit-row pins are about our own table, which the L3's rule says is not parity; they are kept and labelled.
4. **Core abstraction** (a clock the fixture moves, one case per process): **simple** yes; **sound** yes within the limit above; **instructive** yes, each case's comment states the rule; **composable** yes: Part 2's reset-passphrase cases can reuse the same clock and rows helpers.

### Findings, ranked by impact

1. **Audit-row pins will move with the audit design.** The row-level fields of `busy`, `locked-rows`, `lengths`, `token-issue` and `session-rows` pin our own rows. If M7-9's refused-History work changes the audit rows, these fields change with it. They are labelled in the table above.
2. **Most c15 evidence is source reading.** Only the lockout's statuses and bodies ran on candidate 15. A pair for Token issue, refusal order and Session expiry is feasible on the stock builds (a Token with `expires_at` equal to now, an expired Token on an owner route) and was not run.
3. **The fixture imports `controlDatabase` from `authority-provisioning.ts`** for one case.
4. **The `sign_in_locked` stamp still differs from candidate 15's** (D12, dropped under the 12:30 rule): the rewrite stamps with the call's time, candidate 15 with the write's.

### Fix rounds and friction

0 of 3 used by this part. No `todo` CLI run and no friction entry.

## What this unit leaves

- **Findings 1 to 4** above.
- **Part 2** (`M6-6-reset.md`): reset-passphrase on the provisioning socket. Its lock-ending test can reuse this fixture's clock and rows helpers.
- **Not parked here:** the wake-on-issue optimization (P1 99257c47) belongs to Part 1.

## Unproven

- **By execution on candidate 15:** every row except the lockout statuses and bodies (the pair). B2, B4, B5, C1 to C3 and D2 to D11 are equal in source and pinned on the rewrite only.
- A pair for the positions of the success rows (`issueToken`, `signIn`) was not run, and under the 12:30 rule need not be.
- Nothing here is shown "used for real".

## Proof levels

**Logic passes**: ten cases on a hand-moved clock, 21 killed mutants and a red R against a green G, and, for the lockout's statuses and bodies, the compiled pair against candidate 15 on the real clock. "Looks right in a capture" does not apply (no UI). "Used for real" is not shown.
