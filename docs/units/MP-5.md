# MP-5 Matcher properties and candidate 15 literals

Task `d795f3c9-9035-4e27-a82d-095a9cb47a1f` in Profile `rewrite`.
Branch `platform/mp-5-matcher-properties`.
Test commit `2356a53587cae853c7fa2d1ac74bcd448f3fc05d`.
The unit adds tests under `packages/domain/test/task-query`.
[ADR-0022](../adr/0022-search-primitive-in-client-core.md) and
[Search and Filter research §5](../research/search-filter.md#5-what-to-keep-what-to-drop-and-how-to-prove-it).

## Coverage

| Test file | What it checks |
| --- | --- |
| [`edit-distance-reference.ts`](../../packages/domain/test/task-query/edit-distance-reference.ts) | Test-only full-matrix unrestricted edit distance. It looks up earlier matching positions directly. A second reference enumerates single edits breadth-first and retains the first distance to each word. |
| [`damerau-prefix.test.ts`](../../packages/domain/test/task-query/damerau-prefix.test.ts) | Checks the full matrix against the edit enumeration, then compares the production prefix matcher at budgets 0, 1, and 2. Covers repeat letters, different prefix lengths, swaps with an insertion or deletion, and mixed Unicode. |
| [`search-clause-properties.test.ts`](../../packages/domain/test/task-query/search-clause-properties.test.ts) | Pins folded code-point thresholds at 4, 5, 8, and 9, including compatibility expansion and astral letters. Tests word, quoted, open and excluded clauses, and ordered UTF-16 Match ranges from both fields. |
| [`search-execution-properties.test.ts`](../../packages/domain/test/task-query/search-execution-properties.test.ts) | Compares raw fields, either prepared field, and both prepared fields. Checks cumulative Too broad, preparation chunks and word and phrase evaluation checkpoints, independent interleaving, and closing suspended preparation. |
| [`task-search.test.ts`](../../packages/domain/test/task-query/task-search.test.ts) | Runs the existing 61 literals in all four preparation modes, checks every Match range endpoint against a grapheme boundary, and compares every work counter with the raw-fields run. |

The edit enumeration covers all 40 strings over `a`, `b`, and `c` through
length three, including the empty string and repetitions. It enumerates three
edits per source, enough to reach every target in this set by substitution
and insertion or deletion. It agrees with the matrix on 1,600 distances.
The prefix law uses the same alphabet through length four. For each of 120
nonempty queries and 121 candidates, the reference calculates the distance
for every nonempty candidate prefix. This gives 14,520 decisions per budget
and 43,560 total, including rejection of an empty candidate.

Seed `0x5ec0a115` fixes 320 longer pairs and 960 decisions. Each source has
9–24 code points from `ac猫λσ𐐨𐐩é🙂`. The generator attempts 640 substitutions,
insertions, deletions, or adjacent swaps and appends up to five extra code
points per candidate. The agreed acceptance counts are 69, 141, and 225 at
budgets 0, 1, and 2. The unchanged matcher produced no counterexample in
either comparison.

The cumulative fixture charges 23 prepared units, 17 Damerau cells, and 20
clause visits per Task, for 26.7 work units. Every preparation mode at chunk
sizes 1, 7, and 512 accepts two Tasks at the exact 53.4-unit limit. Charging
the next title refuses at 60.4 units. For an input with 513 words, a cold run
yields four times during preparation. Both raw and prepared runs then yield
after 512 clause visits. Returning one generator preserves its counters and
the other completes with 513 visits and the Match range `[1024,1025)`.
Returning while description preparation is suspended runs its finalizer and
keeps the charge for the completed title only.

The [corpus](../../packages/domain/src/task-query/search/task-search-cases.ts) is
byte-identical to candidate 15 commit
`d9a9ef9a8f7f1c49ba309025d33016471389669f` (`cmp` exit 0).
The prefix matcher function body also matches the actual candidate 15 source
at that commit (comparison exit 0). The function declaration has different
formatting and an export in the rewrite.

## Completed runs

Evidence paths are relative to the author worktree's `.scratch/`.

| Run | Exit and evidence |
| --- | --- |
| Offline install and baseline `pnpm compile` | Both 0 at `31aae5e4feb4a3b2d9aaa20e229105e31a970360`. The compile built the native Engine sidecar, CLI, and server. `install.log`, `baseline-compile.log`. |
| Focused Bun run and locked `pnpm check` | Both 0. 138 Task query tests and 210 domain tests passed. `focused-final.log`, `locked-check-final.log`. |
| Author clean-clone gate at test commit | 0 for `2356a53587cae853c7fa2d1ac74bcd448f3fc05d`, tree `62e8afee88c0b5a3f5e7414efc13a7a6765f3d8a`. `tests-clean-clone.log`. The report head has a separate author gate in `final-clean-clone.log`. |
| Bun and browser-target corpus | Bun 1.4.4, browser-target bundle build, execution of that bundle in Node 22.23.4, and full result comparison all exited 0. Each runtime replayed 244 cases and checked 184 Match ranges. `corpus-bun.jsonl`, `corpus-browser-build.log`, `corpus-browser.jsonl`. |
| Exact §5 controls before native execution | Final controls exited 0. An owned listener on 14310 connected outside and gave `EPERM` inside. External `1.1.1.1:80` and the protected directory gave `EPERM`. Owned ephemeral port 64730 connected. The child inherited all four results. The first attempt exited 1 on address-in-use before any connection. The repeat acquired the listener under the same shared lock. `controls.log`, `controls-repeat.log`, `isolation.sb`. |
| Independently compiled public consumer | Types, compilation, and sandboxed execution each exited 0. The consumer decoded `TaskFilters`, searched a scratch Task for `pasaprote "cafe" -draft`, and round-tripped `TaskRead` with title `[11,20)` and description `[2,7)`. It checked closed phrase refusal, the 200/201 raw UTF-16 boundary, and Too broad at 26 units with a 24-unit limit. One real native consumer ran separately from the 22 server, 65 Store, 17 profiler, and one contract tests skipped by the default gate. `native-typecheck.log`, `native-build.log`, `native-run.log`, `native-sha256.log`. |
| Isolated rule changes | 28 runs exited 1 at assertions. The driver restored the isolated copy after each run and exited 0. These used Bun source execution. `mutants/final.jsonl` and `mutants/<rule>.log`. |

The recorded native SHA-256 is
`0b8c2ad7d06b95f8dada25b5ccfc8cee20559c56eb0abe23dfb08fe082b5aead`.
The native consumer binary and Bun's closed temporary files were removed
after the runs. The baseline compile outputs remain in `.scratch/bin/`.

### Mutant witnesses

Every row lists a group of exit-1 runs. The detailed logs include the test
name, expected value, and actual value.

| Removed or changed rule | Assertion that failed |
| --- | --- |
| `reference-without-swaps`, `exact-prefix`, `adjacent-only`, `swap-cost` | Breadth-first enumeration found `ab` to `ba` costs one when the matrix returned two. The other variants broke exact prefixes or unrestricted transpositions. `caqrstuvw` against `abcqrstuvwx` and the swap-with-deletion example both changed from true to false under the adjacent-only rule. |
| `longer-prefix`, `shorter-prefix`, `too-many-edits` | The two-edit matches for `abcde` against `axbycdetail` and `ace` disappeared with the respective length restriction. Allowing an extra edit accepted both at budget 1 and accepted `axbyczde` at budget 2. |
| `budget-4`, `budget-5`, `budget-8`, `budget-9` | Moving each threshold changed its literal ligature case, and the first two threshold changes also broke the astral-letter cases. |
| `fuzzy-exclusion`, `closed-phrase-prefix`, `open-phrase-literal`, `fuzzy-closed-phrase`, `excluded-match-ignored` | A fuzzy exclusion rejected `ffixy -ffixy` against `ffizyTAIL`. Changing phrase exactness flipped the quoted and open cases. Ignoring an excluded match accepted `ffixy -ffiz` and the open excluded phrase. |
| `original-ranges`, `range-order`, `range-overlap` | Folded coordinates broke the U+FDFA corpus literal. Removing sort or overlap merging broke the two-field literal with decomposed café and the U+FDFA grapheme. |
| `charge-prepared`, `charge-clause-visit`, `charge-damerau-cell`, `inclusive-limit`, `field-limit-check` | The first cumulative Task lost one or more charges, the second refused at the inclusive boundary, or the third refused after an extra field charge. Removing the Damerau charge yielded zero cells and 25 units for the first Task, versus 17 and 26.7. |
| `word-yield`, `phrase-yield`, `preparation-yield`, `cancellation-finally` | The expected checkpoint moved or disappeared, or cancellation omitted the description finalizer. |

The adjacent-only mutant's smallest failing pair by combined length in the
exhaustive domain is query `abcb`, candidate `cab`, budget 2. Their prefix
distances are `[3,3,2]`. The shipped matcher returns true and the mutant
returns false. The minimization exited 0 in `mutants/minimized-osa.log`.

## Spans, Budgets, and limits

The assertions cover the work associated with the existing Spans
`search_preparation`, `search_evaluation`, and `search_meter`.
The corresponding existing Budgets are I06 Task search, including the
current rendered result with Match ranges, and C02 reads for CLI List through
stdout drain and exit. Both have 20 ms median and 300 ms p99 targets. MP-5
adds zero Span names, Interactions, or Budget rows and makes no latency claim.
[Span vocabulary](../../packages/profiler/src/vocabulary.ts),
[Interaction categories](../../packages/profiler/src/interaction-categories.ts),
[Budget targets](../../packages/profiler/src/budget.ts).

**Proof levels.** Logic passes. Capture and hands-on Owner use remain unproven.
The tests exercise generator cancellation. Integrated scheduling, retention,
publication, Electron and mobile segmentation, live HTTP and CLI behavior,
and the compiled differential Oracle remain with the consuming units.

The author traced the public consumer through the shipped Filter input and
Task read schemas, parser, and matcher. Production files, dependencies and
CLI friction entries had zero changes. Zero product fix rounds were needed.
L2 owns the structure and post-implementation review verdicts.

## L2 review

**Server and core structure — PASS.** The full-matrix distance calculation and its independent edit enumerator live under domain tests. The production matcher has no dependency on either. Separate test files cover distance, clause behavior and cooperative execution. The longest changed file has 356 lines. A byte comparison with candidate 15 returned the same 6,314-byte corpus.

**Post-implementation review — PASS.** An independent compiled public caller compared the search result against insertions, deletions, substitutions and adjacent swaps enumerated from eight query words. It checked every candidate prefix, the complete original title range, and equal cold and prepared work totals. All 5,179 comparisons agreed, including 457 accepted matches. Two additional literals pinned the unrestricted transposition case and the UTF-16 range for `Straße`.

Completion, caller usability and form each pass. The parser, matcher and preparation API give a caller a small set of operations. The bounded edit reference and the 28 rule-removal tests support soundness. The threshold literals explain when a typo matches, and an independently prepared field composes with the same request meter. The generator cancellation case proves that closing one search preserves another search's progress, the behavior needed by the future client query scheduler.

The review found zero product defects. All runs ended. Both independent clean-clone gates and the merged-worktree locked check exited 0. The last independent inspection before the merge was the byte comparison, exit 0. Receipts are in `.scratch/l2/gate-mp5-implementation.log`, `.scratch/l2/gate-mp5-report.log`, `.scratch/l2/mp5-line-locked.log`, `.scratch/l2/matcher-review-native.log` and `.scratch/l2/mp5-corpus-audit.log`. Logic passes. Runtime-specific renderer results and hands-on use remain open.
