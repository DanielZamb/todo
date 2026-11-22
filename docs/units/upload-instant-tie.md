# The upload instant tie (superseded by P1 97d020c7): a bounded clock split in `cli-m63-transfer`, `http-m63-transfer` and `cli-rm-force`

Branch `surfaces/upload-instant-tie`, from `line/surfaces` `a439bfa1d47376f2f5fbaab0f0b974e74e36b778` (main `53219baf`,
tree `8b0ec52c607b7c848a85f6f942343b9407fc791c`). The change is one commit, `bbbfe9c77aaea154fe63e00e2b152e6c6bec3490`. The
head SHA of this report's own commit is in the hand-off message, because a report cannot cite the commit that holds it. The
comparison target is candidate 15 at `d9a9ef9a`, compiled.


> **Superseded, 2026-11-22.** The registry of named ties and the per-build bounds this report built are gone: P1 97d020c7 (`docs/units/P1-97d020c7.md`) replaces them with
> one rule for every instant tie, 0 to 5 ms on either build, recorded as a `clock-tie` `method` difference. This file keeps the cause and the six pairs, which are
> still the evidence for why the split exists and how rare it is; the sections on the registry, its guard and its tests are replaced by the paragraph below.

## The cause

An image upload on candidate 15 reads the clock twice. `packages/domain/src/attachment-commands.ts:226` stamps the new
Attachment's `added_at`, and `:53`, inside `change`, reads the clock again for the write, after it, and stamps the Task's
`updated_at` and the event's `occurred_at` with that second read. So `updated_at` is 0 or a few milliseconds after `added_at`,
never before it. The L3 found this on 2026-11-22 at 07:57 (decisions.md, "the upload instant tie"). P1 dfcaec55 gives the
rewrite one instant (`packages/store/src/append/attachments.ts`), an approved difference. For every other attach, candidate 15
sets `added_at: time` from the same `time` as `updated_at` (`change`, about `:70` and `:80`), so those ties are one clock read and
stay exact: `attach-reference` and `attach-att` post a file location, not an upload.

The Scenarios tie the two leaves of the `upload-image` reply: `/body/updated_at` equals the captured
`/body/attachments/1/added_at`, as an `equalsCapture` entry. On candidate 15 the exact comparison can fail by the clock.

## What this report built, and what replaced it

Until P1 97d020c7 the runner skipped the exact comparison of three named `equalsCapture` ties (`upload-image` of `cli-m63-transfer`, `http-m63-transfer` and
`cli-rm-force`) when the tied `updated_at` was 0 to 1 ms after `added_at` on the candidate, and held the rewrite to 0. A registry in `scenario-tie.ts` named them, a guard in
`scenario-tie.test.ts` scanned every Scenario for an unnamed upload tie, and `tieDifferences` took the Scenario id and the build's role. The owner's decision of
2026-11-22 12:30 (clock-read counts are the build's own) makes that machinery unnecessary: the rule is now general (any two instants that a Scenario ties, 0 to 5 ms,
either build, never the tied one first), every gap above 0 is recorded, and the registry, the guard, the roles and the 1 ms are gone. The real-Scenario runner test
(`scenario-tie-runner.test.ts`, the `http-m63-transfer` prefix up to `upload-image`) stays and states the new rule. The one-instant behaviour of the rewrite is still
guarded where it belongs, in the store: P1 dfcaec55's `store-attachment-runtime` test.

## The pairs

Candidate 15 against the rewrite built offline from a fresh clone of a **local combined branch**, `surfaces/upload-tie-combined`,
`fd6ede3edbd0dbc74eb21a88705f2baba5148f11`: the tie commit merged with P1 dfcaec55's final code `b5103519` (main `53219baf` plus
three files in `packages/store`). That branch was never pushed or offered; it exists only so the build has the tie and the fix
together. The build's receipt: `todo` `59c2f01770b516cc8c3b6f5f2b9afc0b1634da86fd6634ea6501834c2499462b`, `todo-server`
`83cd7ae1467f42c5771a532fdf90f38dda420d574e72c65629df22805b556699` (the binary embeds its source commit, so this hash changes with
every commit), engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`; the contract id and the served OpenAPI
hash are the same as before the merge. PLATFORM's final head `309d24f9` is `b5103519` plus a docs file, so this build stands for it.

One window, 08:18:24 to 08:21:16: the whole harness suite first with no rerun (82 files, 682 tests passed), then three pairs each,
stopping at the first pair that was not `matched`. All six were.

| Scenario | Pair | Verdict | Steps (candidate, rewrite) | Unwitnessed | Result sha256 |
| --- | --- | --- | --- | --- | --- |
| `cli-m63-transfer` | 1 | matched | 110 and 110 | 0 | `3f21bb4c6cd3de5228c63fc8b79ea36c7b03a0754e6e723989e49e22486d4605` |
| `cli-m63-transfer` | 2 | matched | 110 and 110 | 0 | `209aea7a6f5bfc6292a609c6f93605dd54d8315a3e84851b1714a76c7202d47f` |
| `cli-m63-transfer` | 3 | matched | 110 and 110 | 0 | `fd74cc8785cfb55864e6d7d9283adca96fa736cd32539777d61b7bd135e68dfa` |
| `http-m63-transfer` | 1 | matched | 53 and 53 | 0 | `8fae52aab8cdaad8e7e1328ffebc71195af38b77dc80df011a9fd9f4919a302a` |
| `http-m63-transfer` | 2 | matched | 53 and 53 | 0 | `0f448f0e76b4d1bb3c32c1d2af8cb6dd5b2a68091335a97dbc2a38c614cdb008` |
| `http-m63-transfer` | 3 | matched | 53 and 53 | 0 | `7ebfa1ab9f14764cdc56cd99dc5537a9a84c427a1ca0c80f4b5b73d666f5fd1f` |

The six pairs serve three purposes: P1 dfcaec55's cross-line rerun, this tie's proof on a build where the rewrite is fixed so that it
stays exact on that side, and the `cli-m63-transfer` rerun owed from P1 f9e70b82 (which `a439bfa1` carries).

### The straddle check

Read offline from the six result files: in the reply of `upload-image`, `updated_at − added_at` is **0 ms on both builds in all six
runs**. So the 1 ms case did not occur: candidate 15's two clock reads fell in the same millisecond every time.

### What the pairs do and do not prove

They prove that, on a rewrite with dfcaec55, the tie of `upload-image` holds exactly and the tolerance does not disturb a run where
the clocks agree, and that the Scenarios still match candidate 15 after the change. They do **not** prove that the 1 ms candidate case
is accepted in a real run: a run only exercises the tolerance when candidate 15's reads straddle a millisecond, which is rare, and none
did here. That case is shown by the unit tests, by the runner test with a fabricated gap of 1 ms and of 2 ms on the real Scenario, and
by the sixteen mutants.

## Files

This report's original change: `harness/src/scenario-tie.ts`, `harness/src/scenario-runner.ts`, `harness/test/scenario-tie.test.ts`, `harness/test/scenario-tie-runner.test.ts`; no
Scenario file, schema, Ledger row or `apps/**` or `packages/**` file. All four were rewritten by P1 97d020c7.
