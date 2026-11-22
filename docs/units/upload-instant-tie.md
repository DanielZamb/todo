# The upload instant tie: a bounded clock split in `cli-m63-transfer` and `http-m63-transfer`

Branch `surfaces/upload-instant-tie`, from `line/surfaces` `a439bfa1d47376f2f5fbaab0f0b974e74e36b778` (main `53219baf`,
tree `8b0ec52c607b7c848a85f6f942343b9407fc791c`). The change is one commit, `bbbfe9c77aaea154fe63e00e2b152e6c6bec3490`. The
head SHA of this report's own commit is in the hand-off message, because a report cannot cite the commit that holds it. The
comparison target is candidate 15 at `d9a9ef9a`, compiled.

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

## The change

- **A named registry, not a Scenario field.** [`scenario-tie.ts`](../../harness/src/scenario-tie.ts) holds exactly two keys,
  `(scenario, step, path, from)`: `cli-m63-transfer` and `http-m63-transfer`, each at step `upload-image`, path
  `/body/updated_at`, from `/body/attachments/1/added_at`. Both Scenario files and the `equalsCapture` schema are unchanged, so
  nothing else can use it.
- **The bounds, by build:** the candidate 1 ms, the rewrite 0. A run that names no build (the contract runs, a replay, a
  single-build run) is exact, like every other tie. The runner already passes each build's role (`ScenarioRunOptions.buildRole`,
  `oracle.ts:218-222`).
- **What is accepted:** only when the bound is above 0, both values are instants of the form `YYYY-MM-DDTHH:mm:ss.sssZ` that
  survive a `toISOString()` round trip (no offset, no missing milliseconds, no microseconds, no expanded year, no date that rolls over such
  as 30 February or hour 24), and `0 ≤ updated_at − added_at ≤ bound`. Anything else, a bound of 0 included, goes to the exact
  comparison that every tie had before, so the failure is the same `assertion`.
- **The runner:** [`scenario-runner.ts`](../../harness/src/scenario-runner.ts) moves its `equalsCapture` loop unchanged into an
  exported `tieDifferences(scenarioId, step, observed, role)`, with the same `binding` failure for a missing source, and the step loop
  calls it. The only new logic is the `withinTieTolerance` skip before the exact comparison. It is a shared file; the diff was read
  and approved by the L2 before the commit (+37 −11).

## Later change: the registry has a third key, and a guard

The first use of the position batch for the line (2026-11-22 11:01 to 11:04) stopped at **`cli-rm-force`**. Candidate 15's own run failed at its `upload-image` on `/body/updated_at` (expected `…15.242Z`, actual `…15.243Z`), the one-millisecond
split above. `cli-rm-force` has the same `equalsCapture` tie as the two transfer Scenarios and was not named, because I had named only the two I was working in and had not scanned the others; it had matched earlier only because the clock did not straddle.

- **The registry now names `cli-rm-force`, step `upload-image`**, with the same path, source and bounds (candidate 1 ms, rewrite 0).
- **A guard in `scenario-tie.test.ts` scans every `harness/scenarios/*.json`.** The image-upload form is an `equalsCapture` of `/body/updated_at` from `/body/attachments/N/added_at` at a step that posts to `.../attachments/upload`. The test fails on a
  two-sided Scenario that states it and is not in the registry, and on a registry key that no Scenario states. Today the three keys are `cli-m63-transfer`, `http-m63-transfer` and `cli-rm-force`.
- **A reference attach is told apart by its request, not its name:** it posts to `.../attachments` (candidate 15's `change` stamps `added_at` and `updated_at` from one `time`), so the seven reference ties (`attach-reference`, `attach-att`, `attach-link`, `attach-second-uri`, `reference-attach`) stay exact, and the test asserts each is exact for every role.
- **One Scenario with the image-upload tie is exempt:** `http-m63-purge-contract`, which runs on the rewrite alone (`oneSided` in `position-scenarios.ts`, whose bound for the rewrite is 0 anyway). The test pins that it is the only exempt one.
- 22 mutants are red: the 16 above and six for the guard (the `cli-rm-force` key dropped, a key for a Scenario without the tie, a key at another step, a reference attach registered, the Purge contract registered, the exemption widened to a two-sided Scenario).

## Tests and mutants

Nine tests with literal values, in two files.

- [`scenario-tie.test.ts`](../../harness/test/scenario-tie.test.ts), 7 tests: the registry (the two keys, and 0 for another
  Scenario, step, path or source, for the sibling `attach-reference` tie and for an empty key); the tolerance itself at −1, 0, 1 and 2
  ms for the candidate, the rewrite and a run that names no build; 1 ms across a second and across a day; ten invalid instants; the
  `binding` failure when the source is missing or not a scalar; the unbounded ties compared exactly; and a **binding test that loads both
  Scenario files**, finds exactly one candidate-bounded tie in each, at `upload-image` with those paths and a captured source, and no
  rewrite-bounded tie anywhere.
- [`scenario-tie-runner.test.ts`](../../harness/test/scenario-tie-runner.test.ts), 2 tests: the real `http-m63-transfer.json` up to
  `upload-image`, run through `runScenario` with a driver that fabricates each step's reply from the step's own expectations, captures
  and ties. A gap of 0 passes for the candidate, the rewrite and a run with no role; a gap of 1 passes for the candidate; a gap of 2 or −1
  fails for the candidate, and 1 or 2 fails for the rewrite and for a run with no role, at `upload-image` `/body/updated_at`.

Sixteen mutants, each one change to one file, each red on a named test: the candidate bound 1→0 and 1→2; the rewrite bound 0→1; the
role ignored in the registry and **in the runner**; an unnamed role bounded; a negative gap accepted; a zero gap refused; the key
relaxed to any Scenario, any step, any path, any source; the shape check dropped; the round trip dropped; a bound of 0 not left to the
exact comparison; the runner's tolerance call removed. A first run left two green: `zero-gap-refused` (equal values pass the exact
comparison anyway, so the predicate itself is now tested) and the runner-role mutant (no test ran the runner; the second test file does).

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

`harness/src/scenario-tie.ts` (new, 82 lines), `harness/src/scenario-runner.ts` (+37 −11), `harness/test/scenario-tie.test.ts` (271
lines), `harness/test/scenario-tie-runner.test.ts` (170 lines). No Scenario file, no schema, no Ledger row and no `apps/**` or
`packages/**` file changed.
