# P1 dc37e014, SURFACES side: `cli-profile-scope` follows the refused-request audit rows

PLATFORM's P1 `dc37e014-89b8-4b42-9a36-c8bc9af6016c` changed what the rewrite's server records for a refused request. This unit is the Scenario and Ledger side of it, so that main never holds a server its own Scenario no longer matches. Branch `surfaces/dc37e014-profile-scope`, from PLATFORM's final head `31dd18deb14a7a4de833a03bf6e21a80e7a9690b` (main `53219baf` plus dc37e014). The head SHA of this unit is in the hand-off message. It changes only `harness/**` and the Ledger: no `apps/**` and no `packages/**`. Brief: `dc37e014-cli-profile-scope.md`; L3 rulings `decisions.md` 07:14 (the rows) and 07:16 (how it lands). It continues [P1 886e3d5a](P1-886e3d5a.md), whose Scenario it edits.

## Status

| What | State |
| --- | --- |
| The Scenario matches the server's new rows | Done: 158 steps, 99 witnesses, 0 unwitnessed; two opposed pairs `matched` on the combined build. |
| The four rows are permanent | Done: `TEMPORARY`, "retired by" and "Retires if" are gone from every audit row and from the witness specs; a test says so. |
| Part 4 (reads and stream opens on a deleted Profile) | Done: arm I, HTTP. Both builds file the same four rows, so it has no witness of its own. |
| A dedupe hazard between arms | Found in the first probe and removed (arm E has its own destination Profile); a test pins it. |
| Tests and mutants | 3 new tests and 3 changed; 12 mutants, all red. |
| The L3's condition (07:16): a fresh pair on the combined build | Done, below. The non-author gate of the combined line is the L2's. |

## What the server does now (PLATFORM's compiled-candidate-15 witness, `witness.json` sha256 `89b4275f421546df177a3b43f913b0484f15a8247eeafffe8c2e94388d2aacb2`)

- A refused `show` files `read`, `profile_scope`, under the hidden Profile (it filed `authenticate`).
- A refused Move or Copy, source or destination hidden: `authenticate`, `profile_scope`, under that Profile (it filed `mutate` for the destination). A read-only Token with the source reachable: one row, `authenticate`, `write_scope`, under the source. A scoped Token and an absent destination: `authenticate`, `profile_scope`, no Profile.
- A read or a stream open on an already-deleted Profile, for any credential: `AuthAttemptRejected`, `profile_deleted`, under the deleted Profile's id, once for each credential, Profile, action, detail and UTC minute. `read` for list, show, History and catalog; `authenticate` for quick-add and the `/events` open.
- An unscoped Token or the Owner moving or copying to an absent Profile: 422 `validation` and one rejected Task row on both builds (parity, so the row is permanent).

## The method and its runs

Probe, then replay, then pair, as in 886e3d5a. Every window ran under §5 and a 14310 lease from the L2, from the retained candidate 15 (`d9a9ef9a`, `todo` sha256 `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3`) and the combined rewrite, built offline from a clean clone at `31dd18de` (`todo` `657d9d7674f2ced20c282ff72a6ea85ae34f599aaff52d8b2c12c95ee7fd309d`, `todo-server` `41d9444ea94c60bc4859944b8f9963a8cdb27ab2aeb6c176a5366326743ff65e`, engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`; receipt sha256 `9c17523594f071a1859c691ffc6b1635538e88d265b2464c9ac4474a24c7f1fe`, its `contract` the server's `CONTRACT_ID`). Inputs and results are in `.scratch/dc37e014-evidence/`; the tooling (`make-probe.ts`, `gen-scenario.ts`, `replay.ts`, `analyze-probe2.py`) was copied there with `cp -p`.

| Run | Time (-05) | Verdict | Steps | Result sha256 |
| --- | --- | --- | --- | --- |
| probe 1 (arm I with the Patch feed) | 07:52:11 to 07:53:10 | `incomplete`: candidate 15 stopped at step 152, `ps-i-patches`, "no declared OpenAPI operation" | 152 and 158 | `e33bb86d6d0ac1f5eeaeeb00a529c570b4a25baa7ad32b5e6eb9f492767d0155` |
| probe 3 (arm I without it, arm E on `ps-dest`) | 07:55:24 to 07:56:16 | `different` (a probe has no expectations) | 158 and 158 | `46661810b753de01633e129d4d3de7289c144724fab33d1643d46d625d0f0cc0` |
| replay of probe 3 through the real Oracle, against the committed Scenario | offline | `matched`, 0 unwitnessed | | |
| pair 1 | 08:00:27 to 08:01:25 | `matched` | 158 and 158 | `0fe8441ac95c96e519c64826d42200aa5c3315a437dc474429dc6501fc9e28dc` |
| pair 2 | 08:01:25 to 08:02:15 | `matched` | 158 and 158 | `f1474af6de48c1d4ace65551300a5413a0dc85ebfea2ba53a228ecca436f4027` |

Both pairs: 218 normalizations, 99 witnesses, 19 captures, 0 unwitnessed, the scratch roots released by the harness, nothing on 14310 afterwards.

Seven tamperings of the recorded probe, each replayed through the Oracle, are each not `matched`: a show row set back to `authenticate`, one of arm I's rows, the destination row, the by-name literal, `ps-g-span`, an arm A row and `ps-i-span`.

## What the probe found, against the plan

My plan of 07:37 held, with three corrections.

1. **Arm A and B keep a witness after the `show` goes.** A `list` is `authenticate` in the rewrite (the Patch feed) and `read` in candidate 15, and candidate 15 has already filed a `read` for that credential, Profile and minute, so its list writes nothing; the rewrite writes an extra row and one more operation. The `show` leaf goes; the list's row and count stay under `refused-read-label`.
2. **A hazard in the Scenario, not in the server.** Since dc37e014 a refused Move or Copy to a hidden destination is `authenticate`, `profile_scope`, under that destination, which is the key of arm B's refused `list` of the same credential on `m63-b`. A build writes one row for each credential, Profile, action, detail and UTC minute. In the first probe arm E's writer rows under `m63-b` were absent from the rewrite, deduplicated against arm B's, while candidate 15 (whose list is `read`) had them. Two arms in one minute would have made the Scenario pass or fail by the clock. Arm E's Move and Copy now go to a Profile of its own, `ps-dest` (a new `ps-e-dest-init`), and `recreatedAt` is 25 (`ps-dest` sorts before `ps-gone`).
3. **`preparatory-read` is not unchanged.** The brief and PLATFORM's table said so; the row and its eleven witnesses stay, but four rewrite literals moved from `authenticate` to `read` (arm C and D10, D20 and D22), because the rewrite's preparatory read is `api.tasks.show` (`apps/cli/src/task-writes.ts:81`). D21 was already `read`; D09 (quick-add parse) and D19 (a Revert's cut) stay `authenticate`.

The reader's Move (arm E) is the residue of `destination-label`: the rewrite's server refuses it at the source's write scope and files `authenticate`, `write_scope`, under the source; candidate 15's CLI resolves the destination first and files `authenticate`, `profile_scope`, under the destination.

## Arm I

HTTP only. A Profile `ps-del` is made by the CLI and deleted by the Owner, an `auth-window` follows, and the arm is bracketed like every other (two Owner adds and an `audit-span`). With the unscoped Token: `list`, `show`, `history`, `catalog` (all `read`), a quick-add parse and an `/events` open (both `authenticate`); with the Owner Session: a `list` and an `/events` open. The eight reads and stream opens answer 404 on both builds (the Owner's `DELETE` answers as before). The four rows under `ps-del` are identical on both: for each credential one `read` and one `authenticate`, each `profile_deleted` (the four reads, and the parse and the open, deduplicate to one row per action); `ps-i-span` is 4 on both. The only witnesses in the arm are W2's: the Owner's two `add`s and the contract-major header of its nine requests (the delete and the eight reads).

**Candidate 15 has no Patch feed route** (`/profiles/{profile}/patches`): its OpenAPI document declares no such operation, so the Patch feed's open that PLATFORM named has no candidate 15 side. It is a rewrite-only fact, outside parity, and arm I leaves it out (the first probe stopped on it).

## The witnesses, before and after

| Ledger row | Before | After | What remains |
| --- | ---: | ---: | --- |
| `cli.audit.refused-read-label` | 12 | 10 | Patch-feed-backed commands only: arm A (the list after the show: row 2 and the count), arm B (a list first: the action leaf, the later `show` row, the count), D01 to D05 (the leaf). `show`, `history` and the absent Profile are equal. |
| `cli.audit.destination-label` | 5 | 3 | The read-only Token's Move: the reader's row missing under the destination; the source rows' action leaf and their second row. |
| `cli.audit.row-profile-by-name` | 4 | 3 | The old id's row (now `read`), the actor of the first row under the new id, its second row. |
| `cli.audit.unscoped-absent-destination` | 2 | 1 | `ps-g-span` (3 against 4): candidate 15's CLI never sends the move. |
| `cli.audit.preparatory-read` | 11 | 11 | four literals now `read` (above). |
| `cli.task-version.add.task` (W2) | 51 | 57 | arm I's two adds. |
| `http.header.contract-major` (W2) | 5 | 14 | arm I's nine requests. |
| total | 90 | 99 | |

## Tests and mutants

`harness/test/profile-scope-scenario.test.ts` (9 tests): the witness counts above as literals; the arm list including `i`; `no two arms share a refusal key`, a table of every (credential, Profile) pair two arms name, each with the reason it is harmless, plus arm E's moves on `ps-dest`; arm I's shape (nine requests, four rows, four operations, witnesses only for the add and the header); no `TEMPORARY`, "Retires if" or "retired by" in the five audit rows and the spec header.

| Mutant | Red in |
| --- | --- |
| a removed `show` witness put back (`ps-a-rows` `/rows/0/action`) | the witness table |
| a kept list witness removed (`ps-b-rows`) | the witness table, the Ledger check |
| the by-name literal reverted to `authenticate` | the witness table |
| the destination residue removed (`ps-e-destination-rows` row 1) | the witness table |
| `ps-g-span`'s literal changed | the witness table |
| a preparatory literal reverted (`ps-c-rows`) | the witness table |
| arm I's `/events` step dropped | the plan test and three more |
| arm E's destination sent back to `m63-b` | the plan test, and the shared-key test by itself |
| `recreatedAt` back to 24 | the plan test |
| `TEMPORARY` back in a row | the wording test |
| `TEMPORARY` back in the spec header | the wording test |
| arm D's destination moved onto a shared key (`m63-a`) | the plan test, and the shared-key test by itself |

Biome, `check-structure`, the harness typecheck, and the ledger, classifier and oracle tests pass. Evidence: `.scratch/dc37e014-evidence/mutants-scenario.out`.

## The Ledger

The four rows in `contract-rulings.tsv` carry the observed behaviour of candidate 15 (its CLI and its HTTP, from PLATFORM's witness), the rewrite's, and the witnesses that remain. Rulings: `decisions.md` 07:14 added next to the earlier ones. `refused-read-label` is narrowed to the Patch-feed-backed commands (no CLI re-routing); `destination-label` keeps the read-only Token's residue; `row-profile-by-name` and `unscoped-absent-destination` are permanent (candidate 15's HTTP behaves as the rewrite does; only its CLI differs). Their `evidence.json` entries cite the two pairs above. The generated witness specs (`harness/ledger/witness-specs-profile-scope.ts`) carry the fixed literals.

## Found, not changed

- The brief's "`preparatory-read`: unchanged" (above).
- Arm D's Move and Copy name `m63-b` as the destination (shared with arm B's key); they are refused at their hidden source first, so `m63-b` is never reached. The shared-key test lists it with that reason, so a server that checked the destination first would turn the test red.

## Skips

None.

## Friction

`possible-improvements.md`, entries 68 to 70.
