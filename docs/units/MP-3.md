# MP-3 Shared Task Filter

Task `d7176ccd-d173-4fce-98ec-b80c8f912f8e` on `platform/mp-3-query-filter`.

The source commit is `4d548f5ee70fb46461dcd5869414aa0eaa90c070`. It builds on the gated M2-4b merge
`ca4f2c56115ce692520e779f293b241260499be8`. Its Task input Schemas and Tag
rule come from that merge. The unit covers the pure domain code for M2-5
and M3-9. [ADR-0023](../adr/0023-filter-primitive.md).
[Research sections 3–5](../research/search-filter.md#3-search-over-a-patch-synced-client-store).

## Public caller contract

| Export | Caller contract |
| --- | --- |
| `TaskFilter`, `TaskPredicate` | One readonly `And` of tagged predicates. A missing Filter and an empty conjunction both admit every ordered candidate from the authorized Read cut. Two predicates always intersect. |
| `parseTaskFilter` | Strict mode accepts complete typed words. Each error carries a kind, the original word, and a half-open UTF-16 range in the input. |
| `parseMixedTaskQuery` | Uses the same lexer and grammar. The result contains each typed word's range and predicate, plus the residual search text when present. Malformed explicit words return errors for the batch. The caller can keep the applied Filter while it displays those errors. |
| `formatTaskFilter`, `formatTaskPredicate` | Emit canonical syntax while preserving Project and Tag spelling, literal ids, and decimal Estimate values. Quoted values encode ASCII quotes and backslashes. |
| `filterTaskCandidates` | Before text, send ordered Task ids, the full visible `TaskGraph`, Project and Tag definitions, and the explicit `TaskFilterClock.day` from one Read cut. The evaluator returns Task rows in supplied order. Ready and Blocked use full-Profile direct Dependencies. |
| `filterListView` | Apply flat List Today, Overdue, and Inbox flags after text and its meter. The generic row type preserves Match ranges. |
| `filterCatalogCandidates`, `filterCatalogGroups` | Supply MP-4's ordered groups at the same cut and day. The first call narrows candidates before text using the same Filter evaluator. Pass the set of already matched ids to the second call. Group order, member order, and empty groups are preserved. The caller keeps MP-4's counts and Project and Tag definitions, including zero-count definitions. |

`FilterEnergy` limits a typed comparison or equality to 1–5. Missing Energy
uses its own variant. `EstimateFilterMinutes` brands positive decimal strings
with no leading zero. Inequalities compare the stored whole minutes and exact
decimal bound as integers. Equality compares the stored number's string
representation. The fixtures cover 29 versus 30, the maximum stored safe
integer, the next decimal bound, and a decimal longer than either. Missing
values fail numeric comparisons. The Task id prefix uses M2-4b's shared
`TaskIdPrefix` Schema.

For `rent p1 @"Client Launch"`, the residual text is `rent`. The typed
words occupy `[5,7)` and `[8,24)`. Quoted and excluded `p1` keep their
original search syntax. Separators between retained search tokens keep the
whitespace after the preceding retained token. An entry of only typed words
has absent text. Callers send explicit `--text` directly to MP-2, including an
explicit blank. `free`, `p9`, and `e9` stay text in mixed mode. In strict
mode they produce usage feedback.

Relative days resolve against the supplied Planning day on each evaluation.
Bare `today` and weekdays mean Due. Weekdays are inclusive. The Friday
2030-11-01 Bogota fixture matches only `Renew contract` at Estimate 29 even
though its stored instant is on November 2 in UTC. The tests pin year 9 and
year 0, both spill sentinels, concrete equality and missing, and comparison at
each wire-calendar edge. A relative date beyond year 9999 matches no Task.

## Proof against the merged source

| Run | Exit | Evidence under `.scratch/mp-3/` |
| --- | ---: | --- |
| Frozen offline install and normal baseline `pnpm compile` | 0 and 0 | `install.log` and `baseline-compile.log`. The baseline produced the CLI, server, and Engine sidecar at the default paths. |
| Exact isolation profile and all five Node controls | 0 | `controls.log`. Owned port 14310 refused inside and accepted outside. The ephemeral listener accepted inside. The external address and candidate 15 data directory refused. A child inherited all four results. |
| Focused Filter tests and domain typecheck | 0 and 0 | `focused.log` and `domain-typecheck.log`. Nineteen tests across two files. |
| Candidate 15 source differential | 0 | `source-differential.log`. 136 Filter and text comparisons, 11 List and Catalog view comparisons, and 21 legacy flag Schema edges. |
| Browser-target build and Node consumer | 0 and 0 | `browser-build.log` and `browser-consumer.log`. |
| Native build and compiled consumer | 0 and 0 | `native-build.log` and `native-consumer.log`. One actual native runtime case under the exact profile, separate from the skipped packaged tests in the full check. |
| Source rule removals | 1 each | `mutants.tsv` indexes 44 distinct removals and their intended test failures. The individual `mutant-*.log` files contain the exact output. |
| Full locked `pnpm check` | 0 | `full-check.log`. 262 passed and 97 skipped. |
| Source clean clone | 0 | `source-clean-clone.log` on `4d548f5ee70fb46461dcd5869414aa0eaa90c070`, tree `ac077533651a4906330352cdac246c984a2d56fc`. |
| Final clean clone | Handback | `final-clean-clone.log` records the report commit's gate. |

All proof wrappers use a worker-owned Darwin-temp `HOME` and `TMPDIR`. This
includes the outer Node listener. pnpm uses the existing shared store. The
profile SHA-256 is
`7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7`.
The compiled consumer SHA-256 is
`7cbcfd3a4dabe2a4528011612106eedb0eafe302069e8abe56083249cf0ea9e4`.
The finished consumer and its Bun temporary were closed before removal. The
mutants ran against source and generated zero compiled binaries.

The differential compares candidate 15
`d9a9ef9a8f7f1c49ba309025d33016471389669f` directly using `filterTaskRecords`,
`filterTasks`, `planningMembership`, and the Catalog group rules extracted from
`catalog.ts`. It compares ordered ids and Match ranges for supplied text. It
also checks the legacy Schemas for empty versus blank fields, 200 and 201 units
of text, the prefix edges, and decimal Estimate limits. Candidate 15's
`catalog-flags.test.ts` and `main.ts` establish the argv presence behavior.
List ignores an explicit empty ordinary value. Catalog refuses that value
except for text. Both retain presence for text and prefix. Raw argv handling
and its dynamic proof belong to the consuming units.

The same synthetic Read cut shows both meanings of Today. Flat List includes
the done Task `closed` and the cancelled Task `cancelled`. Catalog admits
only open Tasks and puts `overdue` in its Overdue group. It includes `alpha`
before `due` in Due today. Due today takes precedence over Scheduled today
for `due`, and Overdue takes precedence for `overdue`. The test reverses the
matched-id insertion order and verifies the original group member order.
The zero-count Project and Tag remain in MP-4's Catalog. At a controlled
70-unit meter limit, List refuses at 131 units because text runs before Today.
Catalog completes at 42.8 units because Today narrows candidates before text.
The native and browser-target consumers agree on the literal outcomes.

The mutant runs cover the grammar, strict-mode behavior, batch atomicity,
quoted escaping in both directions, search phrase and separator preservation,
empty conjunctions, scope, canonical Tags, exact names and ids, Status,
direct Dependency facts, date-in-zone and calendar edges, all inequality
operators, missing and exact numeric values, Attachment fields, id prefixes,
and both planning stages. In one preliminary round the equality fixture
let a truncated-decimal mutant survive. The final fixture gives it the exact
stored digits followed by extra digits and observes an empty result.

## Files, Spans, and Budgets

- `packages/domain/src/task-query/filter/ast.ts`, `parse.ts`, `format.ts`,
  and `evaluate.ts` own the Filter types, grammar, serialization, and evaluation.
- `packages/domain/src/index.ts` exposes the shared API.
- `packages/domain/test/task-query/filter-parse.test.ts`,
  `filter-evaluate.test.ts`, and `filter-fixtures.ts` cover literals and build
  the synthetic cuts.

The pure functions add no Interaction, Span name, or Budget row. The two
runtime consumers observed three existing `domain` Spans and one existing
`search_evaluation` Span at caller boundaries. The proof uses no timings to
claim an Interaction Budget. [Shared Span vocabulary](../../packages/profiler/src/vocabulary.ts).

| Existing Interaction | Endpoint when integrated | Median target | p99 target |
| --- | --- | ---: | ---: |
| I05 `applyFilters`, `projectFilter`, `tagFilter` | Rendered result | 20 ms | 300 ms |
| I06 `search` | Rendered result | 20 ms | 300 ms |
| C02 `list` | Stdout drain | 20 ms | 300 ms |

The author checked the public API through compiled and browser-target
consumers. MP-2 owns search, MP-1 owns Dependency state, MP-4 owns Catalog
membership and ordering, and M2-4b owns Tag spelling and Task id prefix
validation. L2 owns the independent server-core-structure and
post-implementation-review verdicts. There were zero product fix rounds and
zero dependency or CLI friction entries.

**Proof levels.** Logic passes. Rendered capture and hands-on product use
remain unproven. HTTP, CLI, and Electron behavior, Patch publication,
prepared-field retention, Oracle Parity and measured Interaction Budgets
remain with the consuming units.

## Independent L2 review

**Server-core-structure — PASS.** Four production files own the AST, parsing,
formatting and evaluation. The two parser entry points use one lexer.
Evaluation reuses the graph, Tag name rule, Task id prefix Schema, stored-zone
day conversion and MP-4's supplied Catalog groups. The largest production
file has 309 lines. A caller can use the package from the browser or server
without importing persistence or HTTP.

**Post-implementation review — PASS.** The independent compiled caller used a
closed Task, a blocker outside the view and two Tags with the same canonical
name. Exact Tag id selected only its own Task. In `💡 rent p1 @"Client Launch"
-today` the two typed words occupied UTF-16 ranges [8,10) and [11,27). The
remaining text was `💡 rent -today`. Escaped quotes and backslashes survived
formatting and parsing. On one read cut, List Today returned the closed Task
and two open ones. Catalog Today returned the two open Tasks and the Overdue
Task. Narrowing before text let Catalog finish while the same matcher exceeded
its limit in the List pipeline. Empty Catalog groups retained their order.

There were no outstanding functional findings. Both independent committed-tree
gates and the combined locked check exited 0. All review runs ended. The
last feature run was the sandboxed native caller recorded in
`.scratch/l2/filter-consumer.log`. This proves the shared primitive's logic.
CLI flag binding, interactive chips and end-to-end Budgets have their own units.
