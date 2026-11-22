# P2 fe5ccfa7: the Ledger source audit passes, and every gate runs it

Branch `surfaces/p2-fe5ccfa7-source-audit`, from `line/surfaces` `5549d9d80524321ea91a2c4f308f9dafdbf30d63`. L3 rulings: decisions.md 08:36 (fix the rows, put the audit in
`pnpm check`) and 08:37 (the snapshot design). The line `7d9129d92743a2a4f2d7e0351ecd05af59a1361f` (main `8be65335`, P2 e4215ea6) is merged in. The head SHA of this report's own commit is in the hand-off message.

## The defect

`harness/ledger/source-audit.ts <candidate-15-repo>` exited 1 on main with `extra: ["cli.error.profile-not-found", "cli.error.rm-force.snapshot-checksum"]`, `missing` 0, `altered` 0, no
duplicate id and no bad anchor. The audit was not in `pnpm check`, so no gate saw it.

## The two rows: renamed, neither is a new code fact

| Was | Is | Why |
| --- | --- | --- |
| `cli.error.profile-not-found` (P1 886e3d5a) | `cli.message.profile-not-found` | Its claim is the message of the existing code `not_found | exit 3`, which the audit already derives as `cli.error.not_found`. |
| `cli.error.rm-force.snapshot-checksum` (the M6-3 CLI Snapshot arm) | `cli.rm-force.snapshot-checksum` | Its claim is the temporary witness of a difference of an existing code (`invalid_snapshot | exit 2` against the rewrite's `runtime_error | exit 1`). |

Neither new id is in a section the audit checks (`http.operation.`, `cli.command.`, `cli.flag.`, `cli.server.`, `cli.error.`, `sse.event.`, `sse.frame.`, `http.task-version.`,
`cli.task-version.`); Scenario, policy, proof and evidence are unchanged. The second row's five witnesses in `harness/scenarios/cli-rm-force-snapshots.json` name the new id, as do three tests, the
witness spec and two units' text, so that Scenario's file changed and needs one opposed pair (below). The audit passes after the change: missing 0, extra 0, altered 0, no duplicate, no bad anchor.

**The wording of the second row was wrong too, and is fixed in the same branch (`e3bb534d`).** It said candidate 15's `rm --force` checks every stored Snapshot's checksum before it redacts any. PLATFORM's fc31e89c worker read
 `packages/domain/src/store/snapshots.ts:327-361` (`redactAllSync`), and I re-read it at `d9a9ef9a`: it walks the stored Snapshots newest copy first, and for each one checks its checksum and then redacts that copy before it moves to
the next, so it stops at the first copy whose checksum is wrong, leaving the newer copies redacted and the older ones untouched. The row now says that and cites the range. Only the sentence changed: the witness cell, the five
witnesses and the `cli-rm-force-snapshots` Scenario are as they were, and the row still carries its `TEMPORARY` prefix naming PLATFORM's fc31e89c, which may retire it with its witness. I did not add a claim about the rewrite's order
to the row, because I have not read it.

## The snapshot

`harness/ledger/source-facts.snapshot.tsv`: one record per line, so a regeneration reads as a diff. Headers: the pin (`d9a9ef9a8f7f1c49ba309025d33016471389669f`), the derivation command
(`bun harness/ledger/source-audit.ts --regenerate <candidate-15-repo>`), one `# input` line per candidate file the facts were read from, and `# sha256`, the hash of every other line. Then
`fact<TAB>id<TAB>value` (1366 facts) and `anchor<TAB>path<TAB>ranges` (64 source paths, with the non-empty line ranges of each, so a row's `path:line` anchor is checked with no
repository). It holds no machine path. A row whose source path the snapshot lacks fails with its own finding, "anchor path not in the snapshot": regenerate it.

`source-snapshot.ts` writes, reads and refuses it (a wrong sha256, a pin other than `candidate15Pin`, a derivation command other than the documented one, a malformed line, an anchor twice) and audits a Ledger
against it (`auditAgainstSnapshot`): missing, extra, altered, duplicate ids, bad anchors and missing anchor paths. `source-audit.ts` keeps its form `<repo> [logs]` and gains:

| Mode | What it does | Exit |
| --- | --- | --- |
| `--check` | The same comparison as the test, with no repository. | 0 clean, 1 findings, 2 snapshot unreadable |
| `--regenerate <repo>` | Derives from the pinned commit and writes the snapshot. | 0, or 2 without the repository or the pin |
| `--verify <repo>` | Derives again and compares byte for byte with the committed snapshot. | 0 equal, 1 different, **2 when the repository or the pin is missing, never 0** |

## Where it runs

- **Every `pnpm check` and gate:** `harness/test/ledger-source-snapshot.test.ts` (11 tests) runs inside `pnpm test`: the Ledger against the committed snapshot, the snapshot's own pin, derivation command and hash, the
  line-range and snapshot functions with literal values, the refusals, each finding on a small snapshot, the derivation on an in-memory candidate 15 (so the derivation code itself runs in `pnpm check`), `--check`
  with no repository, and `--verify` and `--regenerate` with no repository (exit 2 and the snapshot untouched). No machine path, no repository.
- **Not in `pnpm check`, on purpose: `--verify`.** The packaged suite runs under the section 5 profile with `PATH` as its only ambient variable, so it cannot receive a candidate repository path without a
  machine path in `scripts/packaged/tests.json`, and any `skipIf` file must be registered there and fails on a skip. `--verify` is an explicit audit step named in `harness/ledger/README.md`
  and here: **it must run on any change to `source-audit.ts`, `source-facts.ts`, `source-snapshot.ts` or the snapshot, and before each milestone close.**
- **The hook cannot be removed silently** (a shared change, diff to the L2 first, `scripts/check-structure.ts` +25): check-structure refuses a missing `harness/test/ledger-source-snapshot.test.ts`, a test that no longer
  holds its call to `auditAgainstSnapshot(` and `parseSnapshot(readFileSync(snapshotFile`, a missing snapshot and one without its `# sha256` line.

## The recorded `--verify` run

`bun harness/ledger/source-audit.ts --verify <candidate-15 repository>` at the head of this branch: exit **0**, `verified` true, pin `d9a9ef9a8f7f1c49ba309025d33016471389669f`, 1366 facts, 64 anchors,
snapshot sha256 `2ffd4bf70c3024a2f1766ee780caf83a2b37bf8d0a4be704beb51f89a9134b2b` (the file's own sha256 as a whole is `2b088d95ec133d31db2e0ce4c7685ba4006739cb2367273b99ca6e1904cdf567`). With a repository that does not exist it exits **2**. `--check` exits 0.

## Mutants

One change at a time, each restored from memory with its sha256 checked, each run against `harness/test/ledger-source-snapshot.test.ts`: **24 mutants, 24 red on a named test** (`out-p2-20261122-092345.jsonl`, sha256 `d387a592c36958e16884bd62cb8b08da9da20b0870519398598c4159658ad4e4`): a fact removed, altered or added in the snapshot
(its hash recomputed, so the finding is the audit's own), a wrong sha256, an edit without a new hash, a wrong pin, a wrong derivation command, an anchor range shrunk or removed, a row added to the Ledger, a row
duplicated, a row's anchor moved, a row put back in the audited family, the derivation changed (an exit code, the anchors), `--verify` exiting 0 without a repository, the range arithmetic, and each refusal of the
snapshot removed. The guard in `check-structure.ts` has 5 more, **5 red** (`out-check-structure-guard.json`): the test file missing, its call removed, its parse removed, the snapshot missing, its sha256 line removed.

## The opposed pair of `cli-rm-force-snapshots`

The renamed witness changes that Scenario's file, so one opposed pair on a build of this head was owed. It ran once, in the L2's window 10:11:44 to 10:12:09, from the branch at `6c00345c515b6619e8ff0f7604cb2983f3a4babe` (tree
`948507b1175c650e689686c0b438f7f6412ead46`, the line `7d9129d9` in it, the tree clean), by `run-line-fe5ccfa7.sh` (sha256 `cd7b1907fabaf9fecd32bd7b1c056fe5f3f3fe939b56acc07e963b5ba81729a0`). Candidate 15 `d9a9ef9a` compiled
against the rewrite built offline from a fresh clone of the line (`todo` `74bab34c335079d24f7f730833e14c497e1d452daf3192ee43804db1db649af8`, `todo-server` `ff012caa5bcbb51cf9ce3832580ec92ea154897c91ca6cc039a4b5b11cf92088`, contract `edfd1447`).
This branch changes only `harness/**`, docs and the Ledger, so its binaries are the line's. The window first ran the whole harness suite once (83 files, 696 tests passed), `--check` (exit 0) and `--verify` of a repository that is not there (exit 2).

**Verdict `matched`**, result sha256 `8b2a8f3057064095384331264c4bd9746e87a1f584803c9a9b69bd309eb21731`: 21 steps on each build, both runs passed, 25 Ledger witnesses (including the five that now name `cli.rm-force.snapshot-checksum`),
10 captures, 77 bindings, 30 normalizations and 4 `bytes` differences, zero unwitnessed. Census after the window: nothing on 14310, `~/.todo` absent, no process of the window left.

## Commits

- `6c00345c515b6619e8ff0f7604cb2983f3a4babe` Merge line/surfaces 7d9129d9 (main 8be65335, P2 e4215ea6) into the Ledger source audit
- `988a60ef126c0c5c832a775fbfb419e2899377d5` Make check-structure fail when the Ledger source audit's test or snapshot goes missing
- `e3bb534d10683476663fa54f913245944a83513b` Correct how the Ledger row says candidate 15 purges a Snapshot with a bad checksum
- `696d3a23bb5afd22f535d5431d72a14f9cf5c2f9` Log two agent mistakes of the SSE revoke unit
- `728894d32425bfdfab02f9f869ea28c11d0f87df` Check the Ledger against a committed snapshot of candidate 15's source facts on every gate
- `fc92c9eacb939de63c2dc2f9cb78dc061d924467` Move two Ledger rows out of the audited cli.error. family
