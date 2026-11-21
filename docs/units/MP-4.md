# MP-4 Whole-Profile derivation

Task `2ff8064a-7f73-4cb3-8553-dd0ae842b489` on `platform/mp-4-projection-derive`. The full baseline compile ran at `7592aaaeb113c939ec9d1cff93b6a0c8b41556bc`. The implementation `75131783c56130d08127e9462ef24b2a46826dcf` is based on the integrated M3-1 line `dd947ae469cea779a55acc38a19b9e0320981ec5`. [Derivation DAG](../adr/0020-patcher-is-a-derivation-dag.md) · [M3-1 wire](M3-1.md)

## Caller contract

`@todo/sync` exports `deriveProfile(cut: ProfileCut): ProfileProjection`. The caller supplies a Profile, its Task, Project, and Tag facts, its direct Dependencies, and the M3-1 `view_clock` at one authorized read cut. The result is the `profile_id`, `view_clock`, `tasks`, `dependencies`, `graph`, and `catalog` subset of `Bootstrap`. Given the same facts at a new Planning day, the caller can call `deriveProfile({ ...cut, view_clock })` again. The caller owns authorization, the committed position and Cursor, and construction of Bootstrap or Patch envelopes. [Public evaluator](../../packages/sync/src/projection/derive.ts)

The evaluator builds `TaskGraph`, walks its Dependency order to derive Graph rows, sorts visible Tasks for Catalog membership and counts, and computes Lightest first with the remaining Energy from the rows. `TaskGraph` excludes foreign and deleted Tasks and edges with missing or foreign endpoints. It preserves visible edges across Status changes for cycle safety. Graph rows use the existing Ready, Blocked, and Remaining energy queries. The direct blocker count includes both open and snoozed blockers, including when the dependent itself is cancelled. Each unresolved ancestor contributes once. A closed Task ends the Remaining energy walk along that path.

The All view includes Tasks of every visible Status. Its count and the four planning views count open Tasks. Today assigns an open Task to its first applicable group in the order Overdue, Due today, Scheduled today. Scheduled also includes dates outside Today. Inbox requires both dates to be absent. Task rows and Catalog groups sort by priority, raw due date or UTC instant, created time, and id, with undated Tasks last inside a priority. The two graph orders use the unchanged graph comparator and respect all surviving edges. Projects and Tags retain definitions with zero open Tasks and use the root numeric and accent-sensitive collation, raw name, then id.

Visible Task facts stay intact. A visible Task whose Project or Tag id is absent from the scoped definitions raises `RangeError("Inconsistent Profile cut")`. The error contains no ids. The evaluator returns no partial view. The same rule applies to a closed Task.

## Carried behavior and approved date difference

The source comparison uses candidate 15 at `d9a9ef9a8f7f1c49ba309025d33016471389669f`.

| Candidate 15 source or authored fixture | Observation |
| --- | --- |
| `packages/domain/test/catalog.test.ts:164–217,276–305` | T1 appears in Overdue when it is also scheduled today. T5 and T6 remain in All. Counts are 5 All, 2 Today, 1 Overdue, 2 Scheduled, and 2 Inbox. Completing T2 makes T7 Ready in the candidate's follow-up case. `CatalogReads` and the rewrite agree on the scoped count and group values. `ClientReads` on the same scratch facts lists T1 in two Today groups. |
| `catalog.test.ts:449–555`, `planning-day.ts:67–135`, and `task-filters.ts:78–94` under `packages/domain` | The instant `2026-11-14T03:00:00Z` in America/Bogota belongs to November 13. An exact-date filter for November 13 matches the same instant and date literal. Both New York instants around the fall clock change keep November 1. The rewrite's Planning day comes from the supplied cut, with one comparison across adjacent days and another across UTC and America/Bogota at the same instant. |
| `packages/domain/test/catalog-order.test.ts:96–151` and `test/fixtures/catalog/names.json` | Undated Tasks come last within the priority. The literal id tie gives B, a, b. Both rewrite definition lists match all 22 names in the authored fixture. |
| `packages/domain/scripts/graph-proof.ts:14–104,154–199` and `src/task-filters.ts:96–118` | The four-node diamond has 10 remaining Energy at D. The rewrite's same diamond drops to 9 when A closes. B and snoozed C become Ready, while D stays Blocked. Cancelling both middle Tasks cuts Remaining energy at D to 4 and keeps the edges. The authored branching fixture gives A, B, U, R, C, D in Dependency order and U, B, A, R, D, C in Lightest first. |
| `packages/domain/src/store/client-projection.ts:17–27,85–113` and `src/store/store.ts:916–937` | The authorized Profile scopes definitions and their counts. Reference validation requires Project and Tag ids to belong to that Profile. |

The new domain file `packages/domain/src/time/task-day.ts` exports `taskDay`, `TaskDay`, and `compareTaskDay`. Date literals and missing dates retain their meaning. An instant converts in its stored IANA zone. Under the L3 decision on calendar edges, a local date outside the wire range becomes an internal sentinel. `compareTaskDay` orders the sentinels outside every concrete day and treats a missing date as unordered. Flat List Today remains a separate rule. [Task day](../../packages/domain/src/time/task-day.ts)

| Stored instant and zone | Candidate 15 day text | Rewrite day |
| --- | --- | --- |
| `0000-01-01T00:00:00Z` UTC | `1-01-01` | `0000-01-01` |
| `0009-01-01T00:00:00Z` UTC | `9-01-01` | `0009-01-01` |
| `0000-01-01T00:00:00Z` America/Bogota | `2-12-31` | `before_min` |
| `9999-12-31T23:59:00Z` Asia/Tokyo | `10000-01-01` | `after_max` |

The ordinary-day fixture places year 9, year 0, and `before_min` in Overdue. `after_max` makes a Task dated, with no due-today or overdue match. A schedule at `after_max` still belongs to Scheduled. The evaluator uses both sentinels for membership comparisons only. M3-1 carries the original TaskTime values.

## Proof runs

| Run | Exit | Evidence under `.scratch/mp-4/` |
| --- | --- | --- |
| Frozen offline baseline install, normal full compile with native Engine, baseline clean clone | 0 each | `baseline-install.log`, `baseline-compile.log`, `gate-baseline.log` |
| Candidate 15 offline source dependencies and three authored test files | 0 each, 19 tests | `c15-install.log`, `c15-authored.log` |
| Committed-source differential | 0 | `c15-differential.ts`, `c15-differential-final.log` |
| Compile standalone consumer from the implementation commit | 0 | `compile-consumer-final.log`, `consumer-hashes.log` |
| Five Node controls against the exact §5 profile under the standing lock | 0 | `isolation.sb`, `controls-final.log` |
| Standalone isolated runtime, one positive case | 0 | `consumer.ts`, `consumer-input.json`, `consumer-final.json`, `consumer-final.log` |
| Standalone isolated runtime, inconsistent foreign Project reference | 1, expected | `consumer-reject-final.log` |
| Final per-rule removal run | 1 per mutant as expected, driver 0 | `mutants.mjs`, `mutants-final.log`, `mutants/*.log` |
| Restored full `pnpm check` under the standing lock | 0 | `check-locked.log` |
| Implementation commit clean clone | 0 | `gate-source.log` |
| Report head clean clone | See its captured exit and exact commit | `gate-final.log` |

The differential ran candidate 15's source `CatalogReads` on scratch SQLite for all five views and both orders. It binds candidate-generated Task ids to the fixture ids and compares summary names and open counts. It also compares 66 typed cuts and 983 Graph rows against the candidate's graph, count, and ordering functions. The first source comparison attempt exited 1 because the test writer used an unsupported candidate 15 Source value. The rerun seeds the candidate's own `agent` value.

The control process bound 14310 and a separate ephemeral loopback port under the shared lock. Outside Node connected on 14310. Inside Node and its child got `EPERM` for 14310, the external address, and the protected home read. Both reached the ephemeral listener. The standalone consumer loaded scratch input through the public packages, compared the literal diamond before and after a Status change, and decoded the Bootstrap and same-cut rollover Patch with the existing Schemas. Its negative launch printed the generic inconsistency alone.

All 14 new tests ran in the default locked check and clean clone. The separate compiled runtime cases are outside that number. The default gate skips 51 Store, 7 server, and 1 contract packaged cases and reports the existing Electron non-null assertion warning.

| Mutants removed or altered | Observed failure |
| --- | --- |
| Graph state, direct blocker count, ancestor uniqueness, Energy, unweighted ancestors, closed-path pruning, cycle guard | Wrong Ready or Blocked, wrong count, wrong Energy or unweighted total, or a committed cycle accepted. |
| Closed Status exclusion, Today precedence, future schedule membership, Inbox rule, explicit clock, Project and Tag counts, zero definitions, empty groups | A count or membership differed, or a literal group or definition disappeared. |
| Dependency order, Lightest first, priority, instant due key, undated placement, created time, id, and definition collation and tie rules | At least one expected ordered list differed. |
| Foreign Task, deleted Task, foreign edge, missing edge endpoint, or foreign Project or Tag definition | The view included an excluded row or edge, or derivation failed for an otherwise usable Profile. |
| Missing Project and Tag reference checks | Invalid metadata produced a view where the fixture expected the generic inconsistency. |
| Date literal, stored zone, exact-day equality, year padding, sentinel values and ordering, null comparison | A local date or comparison differed, or the four-digit calendar value failed validation. |

Before the final mutant run, one correction round strengthened the witnesses. An instant id had sorted after the date literals even when the instant lost its time, so the updated fixture gives the id the opposite tie-break. Individual scope mutants initially reached the graph's cycle refusal. The revised fixture makes the leaked rows and foreign edge observable and checks that ignoring a missing endpoint still returns a view. The final run reached the intended check for all 46 mutants and restored the source.

## Spans and Budgets

The compiled caller measured the synchronous `deriveProfile` call with the existing `projection` Span and decoded all 24 samples. It alternated the order of the two four-Task diamond cuts across 12 pairs and asserted the result after each call. Load averages before the final run were 3.55, 3.41, and 3.38 on 10 logical CPUs. The samples contain only full evaluation of scratch data. The observed medians were 0.024 ms before the Status change and 0.030 ms after, with ranges of 0.018–0.069 ms and 0.015–0.078 ms. This small sample captures phase durations. The run does not establish a speed difference or an Interaction Budget result. Raw samples, load, and summary are in `consumer-final.json`, `consumer-load-final.log`, and `span-summary.json`.

The pure evaluator reads no clock and adds no production Span or Budget row. Its caller can observe the full derivation at the existing `projection` stage. The output supplies the following existing Interactions. Their targets remain 20 ms median and 300 ms p99. [Span vocabulary](../../packages/profiler/src/vocabulary.ts) · [Interactions](../../packages/profiler/src/interaction-categories.ts) · [Budgets](../../packages/profiler/src/budget.ts)

| Interaction rows | Use of the derived values |
| --- | --- |
| I01 `restoreSession`, I03 `profileSwitch`, I30 `reconnect` and `retryLoad` | First or replacement authorized view. |
| I04 `viewSwitch`, I05 `order`, C02 `list` and `graph` | Ordered view membership and graph values. |
| I12 `complete`, `cancel`, `reopen`, and `saveDates`, I21 `toggleDependency`, I22 `applyDependencyBatch`, C03 `done`, and C04 `depend` | Refreshed Catalog and graph values after a committed change. |

## Files and review

`projection/derive.ts` owns the evaluation order. `graph-rows.ts` maps graph queries to rows. `planning.ts` computes membership, `catalog-order.ts` owns Catalog comparators, and `catalog.ts` produces the groups and summaries. Four test files and their shared fixtures exercise the public entry. The only new domain file is `src/time/task-day.ts`, exported from the domain index. The existing graph is unchanged. No dependency, wire, app, client-core, or harness files changed. There were no Todo CLI friction entries.

The author structure check traced one read entry through the existing graph and the Catalog stages. The domain owns the TaskTime conversion. The implementation uses the M3-1 types for view values and has no storage or HTTP adapter. The compiled caller shows how to decode input, use the output in an envelope, rederive at another clock, and handle the invalid internal cut.

**Proof levels.** Logic passes. Looks right in a capture and used for real remain open. The standalone runtime covers the evaluator and its contract. Authorization, live delivery, Patch construction and replay equality against committed rewrite SQLite, the detached Parity Oracle, rendered behavior, and end-to-end Budget attainment remain open.

## L2 review

**Server-core structure — PASS.** A single public query accepts committed facts and an explicit view clock. MP-1 supplies the graph decisions. The sync package owns the five named Catalog views. The one domain function for TaskTime conversion keeps the stored zone and supplies the shared planning-day comparison. Each production file does one of those jobs. The longest is 96 lines.

**Post-implementation review — PASS.** An independent compiled caller decoded the result with the public Bootstrap Schema. Four visible Tasks in a diamond produced four edges. Completing their shared ancestor changed the final Task's Remaining energy from 6 to 4, with one unweighted Task both times. The two direct successors became Ready. Advancing only the planning day moved the due Task to Overdue with identical graph rows. The same caller observed year 9 and the lower spill in Overdue, the upper spill outside it, and both zero-count definitions in the Catalog.

The highest-impact finding was that a stored-zone instant can land outside the four-digit calendar. L3 ruled on the two sentinels during implementation. The compiled caller exercised both boundaries on real input and decoded the resulting Catalog. A separate c15 source check confirms that the legacy planning view can put one Task in two Today groups, while the Catalog gives it one group. The two read surfaces keep their respective rules.

All runs behind these verdicts ended. The corrected implementation and author head passed independent clean clones. The standalone native caller and the subsequent locked integration check exited 0. The last run was the locked check. Evidence is in `.scratch/l2/gate-derive-source.log`, `.scratch/l2/gate-derive-worker.log`, `.scratch/l2/derive-consumer.log` and `.scratch/l2/derive-locked.log`.
