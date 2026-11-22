# P1 dfcaec55: one write operation reads one instant

Task `dfcaec55-2b6d-436f-ada6-258c350e5246`. Branch `platform/p1-dfcaec55-one-instant`, from `line/platform` `53219baf588d7efc76382104152b2d158d40dd28`. Filed by SURFACES at 07:21, placed by the L3 at 07:22 with the class sweep added. The L3 ruled the upload fix an approved difference beyond parity at 07:57. The head SHA of the unit is in the hand-off message, because a report cannot cite the commit that holds it. The unit changes `packages/store` (one fix, one test mode, one test) and this report.

## Status

| What | State |
| --- | --- |
| An image upload reads one instant | Done: `added_at`, `updated_at` and the `AttachmentAdded` History event all carry the one `occurred_at` the operation already read. |
| A deterministic test, red on the old code | Done: red on the test commit (`reads: 3`), green on the fix (`reads: 1`). |
| Mutants that restore a read | 2 of 2 red. |
| The class sweep of `packages/store` | Done: 8 groups of sites; 1 fixed, 7 parity with the candidate 15 line named. |
| The gate | The L2's. Not run by this unit. The full packaged suite has not run on this unit either. |
| Fix rounds | 0 of 3. |

## The defect

`appendAttachment` (`packages/store/src/append/attachments.ts`, at `53219baf`) read the clock three times for one image upload: `time = now()` at `:61` (authority time and the rejection facts), `added_at: instant(now())` at `:191` and `changedAttachments(before, instant(now()), …)` at `:197`. The committed event takes its `occurred_at` from `after.updated_at` (`facts.ts:231`), so `added_at` and `updated_at` came from two separate reads microseconds apart. When a millisecond edge fell between them, the reply's `updated_at` was 1 ms after the new Attachment's `added_at`. SURFACES' W1 saw it once in `cli-m63-transfer` (`upload-image`, `/body/updated_at`: `…46.148Z` expected, `…46.149Z` returned), where the Scenario asserts `updated_at` equals `attachments/1/added_at` (`equalsCapture`, also in `http-m63-transfer`).

The same function's `attach`, `detach` and `label` already used the one `occurred_at`.

### The brief's premise, corrected

The brief said candidate 15 uses one instant for both. For upload it does not. Candidate 15's `upload` (`packages/domain/src/attachment-commands.ts`) reads `added_at` at `:226` (`new Date(yield* Clock.currentTimeMillis)`), then calls `change()`, whose own read at `:53` becomes `updated_at` and the event's `occurred_at`. Candidate 15's `attach`, `detach` and `label` read once (`:53`, reused at `:129`). So candidate 15's upload has the same sub-millisecond window, and a differential run can still straddle on the candidate 15 side. The L2 verified both lines. The L3 ruled that the rewrite fixes it anyway, since the Scenario's equality is the contract.

## The change

`packages/store/src/append/attachments.ts`, the `upload` case only: `added_at: occurred_at` and `changedAttachments(before, occurred_at, …)`, with a two-line comment. Both extra reads are gone, so an upload reads the clock once, as the three sibling operations in the same function do.

One visible effect: the upload's timestamps are now the operation's start time (read before the image is decoded and written), where before they were read after the file write. The gap is a few milliseconds at most, and it matches `attach`, `detach`, `label` and candidate 15's `change()` (`:53`, read before the writer).

## The rule, as a test

`packages/store/test/attachment-runtime.test.ts`, one new `it`: "reads one instant for an uploaded image's added_at, updated_at and History event". Its mode, `upload-instant` in `packages/store/test/fixtures/attachment-runtime.ts`, signs in and creates the Task on a clock that returns the literal `2026-11-21T12:00:00.000Z`, then arms the clock so that every read moves it on by one millisecond, runs `appendAttachment(target, upload(1))`, and reports how many reads the upload made, the Attachment's `added_at`, the Task's `updated_at` and the committed `AttachmentAdded` event's `occurred_at` from History. The test expects `reads: 1` and all three `2026-11-21T12:00:00.000Z`.

A plain unit test is not possible for a store write: the store needs the packaged SQLite Engine (`sqlite/engine.ts` loads `libtodo-sqlite3.dylib` beside the binary), which is why every store test is a compiled fixture run under the section 5 profile. The file is already in `scripts/packaged/tests.json` (`store-attachment-runtime`), so the manifest is unchanged.

## Proof

Each run: `bun .scratch/subset.ts all --only store-attachment-runtime` (the L2's reviewed subset runner: controls 1 to 5, build, run, census), a fresh `--work` root per run, the 14310 window held by this unit from 08:06:52 to 08:08:55. Every run has ended; the last was M2, rc=13 at 08:08:43. Census at 08:08:55: nothing listening on 14310 and no process left from the runs.

| Run | Source | Time | rc | passed / failed | The red test and message | Binary sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| red | `6fbdfc07` (test only, old code) | 08:07:53 to 08:07:56 | 13 | 3 / 1 | the new `it`: `expected { reads: 3, …(3) } to deeply equal { reads: 1, …(3) }` | `b9f2ac17febb64d43f3887f4be64a82d67176cfdf5225ce1f167b169a0316938` |
| green | `b5103519` (fix) | 08:08:10 to 08:08:12 | 0 | 4 / 0 | none; runner census clean | `d5afa3fea009572309253ee55cb1257e703a5a603f8e481c62e230087af48e91` |
| M1 | fix, with `changedAttachments(before, instant(now()), …)` restored | 08:08:21 to 08:08:24 | 13 | 3 / 1 | the new `it`, `reads: 2` | `3d811c9d3b6a1df50e57590ccb442ad11b460d02b9856230b14f4f04bbfad073` |
| M2 | fix, with `added_at: instant(now())` restored | 08:08:41 to 08:08:43 | 13 | 3 / 1 | the new `it`, `reads: 2` | `b8ba6bec46d2566d15b0fd87030b1e57c24a34856c780b3fa66f5d6337d39cc5` |

After each mutant the file was restored with `git restore --source=HEAD`, `git status --short` was empty, `lsof` showed the binary closed, and the binary was removed with a standalone `rm`. The head stayed `b5103519` after the window. The other three tests of the file pass in every run.

An invalid first attempt is not counted: the first subset run on `6fbdfc07` (08:06:56 to 08:06:59, rc=13, 0 passed and 4 failed) failed all four tests on `SQLite Engine sidecar must be a file beside the server`, not on the rule. See the limitation below.

### A limitation found: the sidecar is an undeclared dependency

The `store-*` packaged files need `.scratch/bin/libtodo-sqlite3.dylib` beside their compiled fixture. Only the `server` build (the `apps/server` `build` script) produces it. `scripts/packaged/tests.json` does not record that dependency, so a subset of the suite (or a future reorder of the builds) misses it. It fails loudly (every test of the file fails with the sidecar message), not silently. This unit worked around it inside the window by running `scripts/build-sqlite.ts` into the worktree's `.scratch/bin` (the same command the server build runs, from the vendored archive with its SHA3 checks), and removed the dylib afterwards. The L2 takes the manifest fix up separately; `tests.json` is not changed here.

## The class sweep

Every clock read in `packages/store/src`, at `53219baf`, by operation. A clock read counts when it can reach a stored or returned timestamp. "Authority time" is the read that is only compared against a credential's expiry or written to an audit row of the refusal itself.

| # | Rewrite site | What it reads | Candidate 15 counterpart | Decision |
| --- | --- | --- | --- | --- |
| 1 | `append/attachments.ts:61,191,197` | upload: `time` (rejection facts), `added_at`, `updated_at`; the committed event takes `updated_at` | `attachment-commands.ts:226` (`added_at`) and `:53` (`updated_at`, `occurred_at`): two reads | **Fix.** One instant. Candidate 15 reads twice here too, so this is an approved difference beyond parity (L3, 07:57); the Scenarios assert the equality. |
| 2 | `append/attachment-batch.ts:63,156,235,278`, `append/attachment-references.ts:35` | per item: `time` for authority and rejection facts; `const at = clock()` once per new reference, used for both `added_at` and `updated_at`; one `generated_at` read | `attachment-commands.ts:53` once per `attach`, `:295`, `:407` fresh reads for refusals, `:458` for `generated_at` | Parity. One read per event. |
| 3 | `append/import.ts:57`, `append/import-row.ts:107,155` | one read for the plan, one per command event, one per attachment reference | `import-tasks.ts:68` (plan), `commands.ts:444` per command, `import-tasks.ts:456,542,595` refusals and report | Parity. One read per event. |
| 4 | `append/dependency-batch.ts:80,90`, `append/batch-edit.ts:46,62` | `generated_at` once, then one read per item | `dependency-commands.ts:240` and `:122` per item; `batch-edit.ts:84` and `commands.ts:444` per item | Parity. Each item is its own operation. |
| 5 | `append/transfer.ts:53,66`, `append/revert.ts:64,76`, `append/purge.ts:56,78,106`, `append/profile-deletion.ts:111,203`, `append/append.ts:274`, `append/publication.ts:31`, `append/bulk-admission.ts:14`, `append/import-writer.ts:31`, `append/reject-validation.ts:35` | one data instant per operation (`time` or `occurred_at`); every other read is authority time | `auth.ts:602,919` (authority) separate from `commands.ts:444` (data) | Parity. The authority reads never reach an entity's fields. |
| 6 | `snapshots/daily.ts:20,30`, `snapshots/owner-snapshot.ts:128`, `snapshots/restore.ts:109,131` | `today`, a Snapshot's `created_at`, a prune time and a restore event's `occurred_at`, each a different artifact | `store/snapshots.ts:696` (`today`), `:251` (`created_at`), `:663` (prune), `:578` (restore event) | Parity. A midnight straddle between `today` and `created_at` exists in both. |
| 7 | `append/rejection.ts:82` | `new Date()`, bypassing the injected clock, only when an over-long instant is replaced | `store/store.ts:763` | Parity. |
| 8 | `authority/sign-in.ts:71`, `authority/owner.ts:45,75`, `authority/reads.ts:62,215`, `authority/initialize.ts:48,89`, `authority/snapshots.ts:34`, `authority/discovery-read.ts:24`, `feed/reads.ts:74,140,209` | one read per operation (`initialize` reads once per branch) | `auth.ts:602,919` | No site: no operation splits one logical instant across reads. |

Result: one site fixed (row 1), seven groups parity. No second site is observable where a test could fail on a split.

## Structure and review notes

`attachments.ts` stays one job per file (244 lines, under the 600 line limit). The change removes two reads and adds no function, option or parameter. The post-implementation review and the server-core pass are the L2's (§9).

## What this unit leaves

- **Spans and budget rows added:** none. No interaction was added.
- **Files added to `packages/domain`:** none.
- **Friction entries added:** none. No `todo` CLI was run.
- **Unproven:** the full packaged suite on the unit's head (the L2's clean-clone gate); the Scenarios `cli-m63-transfer` and `http-m63-transfer` against the fixed build (SURFACES' reruns, 3 matched pairs of each, as a guard only, since the defect is a sub-millisecond straddle that pairs cannot prove); the candidate 15 side of the same Scenarios, which still reads twice.
- **Proof levels (§8):** "logic passes": shown (red on the old code, green on the fix, two mutants red, in the packaged store fixture under the section 5 profile). "Looks right in a capture": not applicable. "Used for real": not shown.
