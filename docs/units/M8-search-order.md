# Unit Report: M8-3 (`ddca9916`) — SearchOrder Formal Model

- **Unit / Task:** `M8-3` (`ddca9916`, ADR-0026 Formal Model #5: Search response order)
- **Date:** `2026-11-25 11:30:44 -05 (-0500)`
- **Branch / Base:** `surfaces/m8-formal-search-order` off `line/surfaces@9edb15d79f78d497c05ce5213e74315b2fa9786b`
- **Invocation:** `TLA2TOOLS_JAR=<path-to-tla2tools-1.7.4.jar> bun --no-install formal/search-order/check.ts`
- **TLA+ Tools Jar (`tla2tools-1.7.4.jar`) SHA-256:** `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`

---

## 1. Deliverables

| File | Lines | SHA-256 | Purpose |
| --- | ---: | --- | --- |
| [`formal/search-order/SearchOrder.tla`](../../formal/search-order/SearchOrder.tla) | 433 | `cadc0401e761e7145dafc28fae4d579808c3863f83400da640d525e08fa7f07d` | Bounded TLA+ model of search execution, cooperative checkpointing, cut transitions, supersession, and client row retention |
| [`formal/search-order/SearchOrder.cfg`](../../formal/search-order/SearchOrder.cfg) | 32 | `79f1c05467534684f55ee5830c27ddce897b90ddb9150d875ab1cc0832de59c9` | Exhaustive `FairSpec` + `Convergence` configuration (`Cuts = {1, 2}`, `Views = {1, 2}`, `Specs = {1, 2}`, `Slots = {1, 2}`) |
| [`formal/search-order/MAPPING.md`](../../formal/search-order/MAPPING.md) | 126 | `38797d7b2df6c9710d4a115a455fe74f067668a66e7fb47093eda9fdc3ebb175` | Hash-pinned bidirectional mapping across 19 rewrite files |
| [`formal/search-order/matcher-properties.ts`](../../formal/search-order/matcher-properties.ts) | 1040 | `b347c541ba022f164712cf02c54aaee4a7a700aa9c89a7c012164dc0aa1fd05b` | Offline property suite testing real `@todo/domain` and `@todo/client-core` functions |
| [`formal/search-order/check.ts`](../../formal/search-order/check.ts) | 619 | `6527217ce518621e601992fa61dba282c6616e2d6e5a4db5b56b4babab0a38d1` | Offline M8 formal check runner (TLC clean slices, 8 sensitivity mutants, hash guard, matcher suite) |

Evidence bundle (untracked local artifact):
- Directory: `.scratch/evidence/search-order-20261125-162900`
- `result.json` SHA-256: `9162b5b038b0d1ac0676bd3fb0153d2b09f7a23226c78f2c6c6a397cd31f1e71`

---

## 2. TLC Clean Model Verification

TLC 2.19 ran offline via `/usr/bin/java -Xmx2G -XX:+UseParallelGC -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.MemFPSet1` with `-workers 1 -fp 17 -seed 1 -fpmem 0.5`. All 4 exhaustive clean slices checked `TypeOK`, `OneSnapshot`, `LatestPublication`, `ShowingIsCurrent`, `RetainedScopeSafety`, and `TooBroadIsolation` (with `clean` additionally verifying `FairSpec` + `Convergence`):

| Stage | Spec / Scope | Generated States | Distinct States | Depth | Queue Left | Duration (ms) | Exit |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `clean` | `FairSpec` + `Convergence`, `Cuts={1,2}`, `Views={1,2}`, `Specs={1,2}`, `Slots={1,2}` | 2,209,335 | 277,500 | 31 | 0 | 26,441 | 0 |
| `clean-all-scopes` | `Spec`, `Cuts={1,2,3,4}` (Patch + Restore + Profile), `Views={1}`, `Specs={1,2,3}` | 11,372,443 | 1,305,994 | 30 | 0 | 21,369 | 0 |
| `clean-views-outcomes` | `Spec`, `Cuts={1,2,3}` (Patch + Restore), `Views={1,2}`, `Specs={1,2,3}` | 11,991,352 | 1,251,835 | 30 | 0 | 21,966 | 0 |
| `clean-three-slots` | `Spec`, `Cuts={1,2}`, `Views={1}`, `Specs={1,2}`, `Slots={1,2,3}`, `MaxInFlight=3` | 7,857,797 | 736,260 | 35 | 0 | 16,622 | 0 |

Every clean stage completed with `Model checking completed. No error has been found.` and `0` states remaining on the queue.

---

## 3. Sensitivity Mutants

All 8 deliberate mutants ran in isolated temporary scratch directories under `.scratch/evidence/search-order-20261125-162900/tlc-mutant-*` without altering tracked files:

| Mutant Stage | Flag Enabled | Violated Property | States Generated | Distinct States | Counterexample States | Duration (ms) | Exit |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `mutant-drop-publish-guard` | `MutantDropPublishGuard` | `Invariant LatestPublication` | 9 | 9 | 3 | 795 | 12 |
| `mutant-drop-view-current` | `MutantDropViewCurrentCheck` | `Invariant ShowingIsCurrent` | 29 | 21 | 3 | 750 | 12 |
| `mutant-drop-retain-scope-profile` | `MutantDropRetainScope` (`Cuts={1,4}`) | `Invariant RetainedScopeSafety` | 38 | 22 | 5 | 773 | 12 |
| `mutant-drop-retain-scope-gen` | `MutantDropRetainScope` (`Cuts={1,3}`) | `Invariant RetainedScopeSafety` | 38 | 22 | 5 | 769 | 12 |
| `mutant-drop-retain-scope-view` | `MutantDropRetainScope` (`Views={1,2}`) | `Invariant RetainedScopeSafety` | 19 | 15 | 3 | 775 | 12 |
| `mutant-too-broad-partial-rows` | `MutantTooBroadPartialRows` | `Invariant TooBroadIsolation` | 13 | 11 | 3 | 794 | 12 |
| `mutant-split-matches-snapshot` | `MutantSplitMatchesSnapshot` | `Invariant OneSnapshot` | 114 | 52 | 6 | 795 | 12 |
| `mutant-break-progress` | `MutantBreakProgress` (`FairSpec`) | `Temporal properties` (`Convergence`) | 15,331 | 2,612 | 8 | 1,019 | 13 |

---

## 4. Offline Matcher & Ordering Property Suite

`formal/search-order/matcher-properties.ts` (seed `1587724293` / `0x5ea2c005`, duration `2,150 ms`, exit `0`) executed `1,211,584` total assertions directly against `@todo/domain` and `@todo/client-core`:

| Property Group | Checks | Scope Verified |
| --- | ---: | --- |
| `deterministic-order` | 200 | `compareCatalogTasks` strict total-order axioms & 32-permutation invariance; `createTaskQueries` UTF-8 `binaryIdOrder` (`U+E000` vs `U+1F600`), catalog preservation, `cancelled` supersession, `invalid_filter` refusal, and `suspend()` `stale_scope` |
| `normalization-case-fold` | 1,116,740 | Full Unicode 17 non-surrogate scalar range (`0x0000..0x10FFFF`) idempotence, all `taskSearchCaseFold` entries, 2,048 multi-atom strings, and lone surrogate safety |
| `prepare-field-parity` | 3,684 | Exact bit-for-bit equality between sync `prepareField` and cooperative `fieldWords` across conformance corpus, adversarial Unicode, ligature expansions (`ﷺ`), and grapheme boundaries |
| `damerau-prefix-and-ties` | 44,524 | Exhaustive Lowrance–Wagner reference over `{"a","b","c"}` lengths `1..4` × `0..4` (`0`/`1`/`2` budgets), 320 seeded Unicode cases, length thresholds, exclusion `0`-edit cap, tie-breaking, overlap merge vs adjacent non-merge, and clause-order invariance |
| `utf16-spans-and-algebra` | 46,430 | All `searchConformanceCorpus.cases` & `unicode` across sync/generator/`searchTaskRows`/cold & warm `searchRows`; positive-AND & phrase-subset monotonicity; UTF-16 grapheme-aligned bounds (`> 100` title & description spans) |
| `too-broad-budget` | 6 | Exact `TaskSearchWork.units` arithmetic boundary (`100` pass / `100.1` refuse), `searchConformanceCorpus.tooBroad` (`work === 5_460_037.7`) refusal across `searchTaskRows`, `searchRows`, and `createTaskQueries` (zero partial rows) |
| **Total** | **1,211,584** | **All 6 property groups passed (`exit 0`)** |

---

## 5. Mapped Source SHA-256 Verification (`19 / 19` Verified)

`check.ts` verified all 19 live source files against [`formal/search-order/MAPPING.md`](../../formal/search-order/MAPPING.md):
- `packages/domain/src/task-query/search/{parse-search,normalize,prepare-field,damerau-prefix,match-task,work,task-search-case-fold}.ts` (`7/7` matched)
- `packages/domain/src/queries/search-task-rows.ts` & `packages/domain/src/task-order/default-order.ts` (`2/2` matched)
- `packages/client-core/src/query/{task-query,search-rows,checkpoint,prepared-fields,query-input}.ts` (`5/5` matched)
- `packages/client-core/src/profile-sync.ts` (`1/1` matched)
- `apps/electron/src/search/{use-search-results,search-input,catalog-display}.ts` & `apps/electron/src/session/session-bridges.ts` (`4/4` matched)

---

## 6. Proof Levels (Standing Orders §8)

- **Looks right in a capture:** N/A (formal model and headless property unit; no UI capture changed).
- **Logic passes:** **YES** — bounded exhaustive TLC model checking (`0` errors, `0` queue across 4 clean slices, 8 sensitivity mutants caught cleanly) + `1,211,584` offline property assertions against real `@todo/domain` and `@todo/client-core` code + `pnpm exec biome check --config-path .scratch/biome-formal.json formal/search-order/check.ts formal/search-order/matcher-properties.ts` (`Checked 2 files`, exit `0`, `0` warnings).
- **Used for real:** Not yet claimed by this unit (no server/Electron app launched per lease-free formal task rules).
