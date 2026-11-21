# MP-2 Task search

Task `73edcfcc-375d-4a62-9426-8511e2628a7e`. Branch `platform/mp-2-task-search`.
Source commit `59e10969ad591c9f325e7815661e8eb3d87499ba` passed its clean-clone gate.
[Search ADR](../adr/0022-search-primitive-in-client-core.md),
[candidate 15 matcher ADR](../adr/c15/0014-task-search.md),
[search and Filter research, sections 3–5](../research/search-filter.md#3-search-over-a-patch-synced-client-store).

## Public API for M2-5 and M3-9

Import from `@todo/domain`. The caller validates supplied raw text at the Task
query boundary. M2-6's `TaskFilters` accepts up to 200 UTF-16 code units.
Omit `search_matches` if text is absent. Parse supplied text with
`parseTaskSearch(text)` into readonly `SearchClause` values. An empty clause
list accepts with `matches: []` and zero field work. A surviving exclusion-only
query also returns `matches: []`.

Create `taskSearchExecution()` once for the request and reuse it for every
Task sent to the matcher. `matchTaskSearch` drains the same generator exposed
by `matchTaskSearchSteps`. Each takes a `TaskSearchInput`, the parsed clauses,
and the request execution. The result is a `TaskSearchResult` with
`accepted` and readonly `SearchMatch` values. A rejection returns an empty
array, even if an earlier clause found positive Match ranges.

The input takes a raw string or a `PreparedField` for each field. A missing
description is `null`. Drain `fieldWords(value)` for a prepared field and keep
it tied to the same original string used for display. Its generator and the
matcher generator yield `void` at checkpoints. A caller that stops stepping
can close the matcher generator with `return({ accepted: false, matches: [] })`.
The matcher closes any active preparation. `TaskSearchExecution.prepare` is
the cold preparation entry point for a caller that measures preparation.

The `TaskSearchWork` exposes folded UTF-16 units, Damerau cells, clause visits,
and the weighted total. Every searched field occurrence costs its folded
length, including punctuation and whitespace. Each visited cell and clause
visit costs a tenth. Reusing the same prepared object in two fields or Tasks
charges each occurrence. The request factory uses the inclusive 5,000,000-unit
limit. At a breach, `SearchTooBroad` carries code `search_too_broad`, the charged
work, and candidate 15's narrowing message. M2-5 and M3-9 own request-level
publication after all Tasks succeed and the mapping to legacy refusals.

## Files and Unicode provenance

The [domain exports](../../packages/domain/src/index.ts) expose the API.
The new files under `packages/domain/src/task-query/search` are:

| File | Job |
| --- | --- |
| `normalize.ts` | NFKD, mark removal, full case fold, repeated NFKD and mark removal. Word-like segments use `Intl.Segmenter("und")`. |
| `task-search-case-fold.ts` | Candidate 15's generated Unicode 17 default full, non-Turkic table. |
| `prepare-field.ts` | Fold original graphemes and map folded words to original UTF-16 ranges. |
| `parse-search.ts` | Parse and deduplicate word, phrase, open phrase, and exclusion clauses. |
| `damerau-prefix.ts` | Banded unrestricted Damerau-Levenshtein against nonempty word prefixes. |
| `match-task.ts` | Evaluate title and description, order and merge ranges, and check work at checkpoints and completion. |
| `work.ts` | Work accounting and the Too broad refusal. |

The table compares byte-for-byte with the file at candidate 15 commit
`d9a9ef9a8f7f1c49ba309025d33016471389669f` (`cmp` exit 0). The generated file
SHA-256 is `4f44913d63f3de2d65ecbee037b8810388945f0514d76079e7b24cc6141fe08e`.
The inherited header records the source SHA-256
`ff8d8fefbf123574205085d6714c36149eb946d717a0c585c27f0f4ef58c4183` and the
Unicode license URL. Candidate 15 carries the license reference in that header.
[Unicode 17 case-fold data](https://www.unicode.org/Public/17.0.0/ucd/CaseFolding.txt),
[Unicode license](https://www.unicode.org/license.txt).

The [literal corpus](../../packages/domain/src/task-query/search/task-search-cases.ts)
also compares byte-for-byte with candidate 15 (`cmp` exit 0).
`@todo/domain` exports [`searchConformanceCorpus`](../../packages/domain/src/task-query/search/conformance-corpus.ts) for callers that compare runtimes. Its `cases` are those 61 original rows. Its `unicode` rows give the query, title, and expected UTF-16 Match ranges for seven more cases. Its `tooBroad` fixture describes the four ordered inputs and expected refusal from the packaged List test. The three large descriptions are constructed only by the caller. A Bun caller and a browser-target bundle executed in Node produced identical ranges, counters, and the `search_too_broad` refusal at 5,460,037.7 units. M3-9 owns the Electron renderer comparison.

[Focused tests](../../packages/domain/test/task-query/task-search.test.ts)
exercise the public package. Contract files and the lockfile compare unchanged
against the baseline (exit 0). The OpenAPI SHA-256 is
`c8d0d3c4c10c7e6aa00f3b0b9dfa0d14ea1ad3155872448906851532cf782b9e`.
The HTTP fingerprint is
`c526a46f0e2aa1a908662d2f9e1c566d1bf0fffac00b705ec4b925bf8331fbdb`.

## Evidence

Logs and runnable fixtures are in the worktree's `.scratch/mp-2/`. The repeated
runs used scratch HOME, an external TMPDIR, and the existing pnpm store selected
explicitly. All builds, compiler invocations, tests, and gates ended.

| Run or group | Exit and observation |
| --- | --- |
| Frozen offline install and full `pnpm compile` | Both 0. The initial baseline compile and the scratch-HOME compile produced CLI, server, and native Engine sidecar outputs. |
| Baseline clean clone | 0 at `d728d3b96e78d81283dddbd1b8007664a6531a92`. |
| Full locked `pnpm check` and source clean clone | Both 0. The focused suite contains 86 passing tests. The server package's gate reported seven skipped packaged tests. |
| Corpus in Bun 1.4.4 and browser-target bundle in Node 22.23.4 | Build and both runs exited 0. The 61 original literals and seven supplemental cases agreed on acceptance, ordered Match ranges, grapheme boundaries, and all four work counters in both runtimes. Each case exercised raw fields, two mixed paths, and prepared fields. |
| Candidate 15 and full-matrix reference comparisons | The same two corpus runs compared 15,000 seeded cases against both matchers and checked 518 prepared inputs at chunk sizes 1, 7, and 512. |
| Request-limit comparison against candidate 15 | 0. The third maximum U+FDFA description refused at 5,460,050.6 units after two accepted Tasks at 3,660,035.6. Cold, mixed, and fully prepared paths agreed on every counter. |
| Typed M2-6 consumer | 0 for the strict type check and 0 for the Bun run. Assignment to both decoded and encoded `TaskRead.search_matches` types compiled. The consumer decoded real `TaskFilters`, checked 200 and 201 raw units, and round-tripped real `TaskRead` through JSON. It observed absent versus blank and exclusion-only text, rejection, and title then description Match ranges. |
| Native consumer build and runtime | Both 0. One standalone compiled consumer ran the same typed fixture under the exact §5 sandbox. This is a separate runtime case from the seven skipped packaged tests. |
| Node sandbox controls under the shared lock | 0. The owned 14310 listener connected outside and refused inside with `EPERM`. External `1.1.1.1:80` and the protected directory read returned `EPERM`. Owned ephemeral loopback connected. A child inherited all four outcomes. |
| Rule-removal runs | All 43 changed-source runs exited 1 and failed the focused tests. The driver exited 0 after restoring the original sources. |

The report commit has its own clean-clone gate. The exit is in the L2 handoff
and `scratch-final-clean-clone.log`.

The corpus showed the same segmentation results on the two tested runtimes,
including `strasse` and `Straße` at title `[0,6)`, decomposed `Café` at
`[0,5)`, the joined and spaced U+FDFA cases, astral letters, and the 200-unit
compatibility fixture. Electron and mobile segmentation and the runtime
fallback remain M3-9 work.

The rule-removal logs are `scratch-mutant-*.log` with a combined
`scratch-mutants.jsonl`. Representative exit-1 failures include the following.

| Rule removed or changed | Observed failure |
| --- | --- |
| Leading NFKD or leading mark removal | `a` misses mathematical bold `𝐀`, or a combining Greek mark incorrectly becomes a searchable letter. |
| Original UTF-16 origin mapping | The 200-unit U+FDFA literal returns a range in folded coordinates. |
| Unrestricted transposition | The candidate 15 distance literal 60 loses its accepted prefix. |
| Exact closed phrase or prefix in open phrase | Candidate 15 literals 12 and 14 change acceptance. |
| Merge overlaps but keep adjacent ranges | The U+FDFA literal keeps duplicates, or `cat猫` loses its two separate adjacent Match ranges. |
| Charge prepared occurrences and count memo hits as visits | The cold and prepared paths disagree, or the literal 17.6-unit check fails. |
| Compare the integer-tenths limit inclusively | The exact 5,000,000-unit result throws Too broad. |
| Check at yields and on completion | A 512-visit checkpoint fails to refuse, or the 17.5 limit returns a result at 17.6 units. |
| Close suspended preparation | The early return and Too broad cases miss the preparation finalizer. |

The initial runs below used the inherited HOME for the toolchain. The initial
sandboxed Node probe and native consumer already used scratch HOME inside the
sandbox. The right column names the completed scratch-HOME evidence used for
this report. All paths in this table are relative to `.scratch/mp-2/`.

| Initial evidence | Superseding evidence |
| --- | --- |
| `install.log`, `baseline-compile.log` | `scratch-install.log`, `scratch-full-compile.log` |
| `baseline-clean-clone.log` | `scratch-baseline-clean-clone.log` |
| Focused tests, domain typecheck, and formatting runs | `scratch-full-check.log`, `scratch-source-clean-clone.log` |
| `corpus-bun.log`, `browser-bundle.log`, `corpus-browser-node.log` | The corresponding `scratch-` logs |
| Consumer typecheck, Bun execution, compilation, and native execution | `scratch-consumer-types.log`, `scratch-consumer-bun.log`, `scratch-consumer-compile.log`, `scratch-consumer-native.log` |
| `sandbox-controls.log` | `scratch-sandbox-controls.log` |
| `mutants-final.jsonl` | `scratch-mutants.jsonl` |

## Spans, Budgets, and review

The typed consumer measured the existing `search_preparation`,
`search_evaluation`, and `search_meter` Spans at the caller boundary. The
compiled run recorded four preparation samples, four evaluation samples, and
ten meter samples. Evaluation samples cover stepping the generator, including
nested meter or preparation work. The scratch logs hold sample timings.
The matcher uses no clock or IO. There is no interaction latency or Budget
attainment claim from this fixture. [Span vocabulary](../../packages/profiler/src/vocabulary.ts).

| Existing interaction | Measured endpoint when integrated | Median target | p99 target |
| --- | --- | ---: | ---: |
| I06 `search`, `pasteSearch`, `clearSearch`, `retrySearch` | Rendered result | 20 ms | 300 ms |
| C02 `list` | Stdout drain | 20 ms | 300 ms |

The matcher exposes the same preparation and evaluation functions to both
future consumers. The author traced blank, mixed-field, and refusing reads
through those exports and through the M2-6 codec. Search rules each have one
owner. `match-task.ts` is the longest hand-written production module at 178
lines. The 1,592-line generated Unicode table has one job and retains its
original bytes. L2 owns the structure and post-implementation review verdicts.
There were zero source fix rounds after the gates. No dependencies or CLI
friction entries changed.

**Proof levels.** Logic passes, including a native consumer on scratch data.
A capture and hands-on product use are unproven. Live HTTP and CLI behavior,
Electron publication and cancellation, prepared-field retention, the public
Oracle, and interaction Budget attainment remain with their consuming units.

## L2 review

**Structure — PASS.** The parser, Unicode folding, grapheme preparation, distance calculation, matcher and request meter each own one job. The synchronous entry drains the cooperative matcher. I compared the 1,592-line generated folding table and the literal corpus with candidate 15. Both files were byte-identical. The storage and HTTP package trees match the merge parent.

**Post-implementation review — PASS.** An independent compiled consumer used the public domain functions and decoded the resulting Task with M2-6’s `TaskRead`. The query `strasse "cafe"` matched all six UTF-16 units of `Straße` and all five of decomposed `Café`. Cold, mixed and prepared fields each charged 11 preparation units and four clause visits. Sharing one prepared field between the title and description of two Tasks charged 28 preparation units. Blank text cost zero. A second Task on a two-unit request limit raised `search_too_broad` at 2.1 for both raw and prepared inputs. Cancelling a suspended preparation ran its finalizer once.

**Finding, resolved.** The author repeated the initial inherited-home tool invocations with a scratch HOME, an external TMPDIR and the offline store. The replacement evidence above covers the install, compile, gates, corpus and mutation runs. L2 found no remaining merge blocker. This was one proof-environment correction with zero product fix rounds.

L2’s independent clean clones of the source and the worker head, the combined line’s locked check, and the compiled consumer all exited 0. All review runs have ended. The last was the repeat execution of the compiled package under the checked isolation profile (`.scratch/l2/search-consumer-final.log`). Logic passes. Electron rendering, publication from a live request, Owner use, Oracle Parity and end-to-end Budgets await their consuming units.
