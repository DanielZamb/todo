# SearchOrder Formal Model & Property Suite Mapping

This document establishes the bidirectional line-level correspondence between the formal specification ([`SearchOrder.tla`](./SearchOrder.tla), [`SearchOrder.cfg`](./SearchOrder.cfg)), the offline matcher property suite ([`matcher-properties.ts`](./matcher-properties.ts)), and the rewrite implementation across `@todo/domain`, `@todo/client-core`, and `apps/electron` (ADR-0022, ADR-0023, ADR-0026 Formal Model #5, Task `M8-3` / `ddca9916`).

[`check.ts`](./check.ts) parses the SHA-256 digests in the table below and fails if any mapped production source file drifts from its recorded hash.

---

## Source File Inventory

| File | SHA-256 | Role |
| --- | --- | --- |
| `packages/domain/src/task-query/search/parse-search.ts` | `ec836718fde6b7cc606a03a160bad92b0961055e0ab5516db0a8bdf35b7cf047` | Search clause parser (words, exclusions, quoted/open phrases, deduplication) |
| `packages/domain/src/task-query/search/normalize.ts` | `6986c2f128b3c0bc71cfc8392286afd00e5820ad06ff50e65a5b0950f8600002` | NFKD + combining-mark stripping + Unicode 17 case folding + UAX #29 word segmenter |
| `packages/domain/src/task-query/search/prepare-field.ts` | `89409bff4b154c7687bc0dd1fb4aea69aa4c498054fc24842c76cd6e6899cd25` | Synchronous ASCII/BMP fast path `prepareField` and cooperative generator `fieldWords` |
| `packages/domain/src/task-query/search/damerau-prefix.ts` | `a30a293a59734cf38061bcf63ad1141c08e746bbb320e3a10fc63965d1f5af15` | Bounded Damerau-Levenshtein prefix matcher (`0`/`1`/`2` edit budgets) & cell meter |
| `packages/domain/src/task-query/search/match-task.ts` | `89559ff81dde23dd1531203e3baefca814d2d66d1d89c237a687a8d705b0cd6d` | Sync/generator clause evaluation, highlight sort/merge, and work meter checks |
| `packages/domain/src/task-query/search/work.ts` | `f50e7b0ef31df04245e54bd4e85e258da0dff4e6b31db941cfe5cbdf2c2f7978` | Deterministic `TaskSearchWork` budget (`5_000_000` units) and `SearchTooBroad` refusal |
| `packages/domain/src/task-query/search/task-search-case-fold.ts` | `4f44913d63f3de2d65ecbee037b8810388945f0514d76079e7b24cc6141fe08e` | Generated Unicode 17.0.0 default full case-folding map |
| `packages/domain/src/queries/search-task-rows.ts` | `c33ddc1361bd2bc9b8afc844770ae3e12361a6cdd4cec1f2df379fd45a5820ff` | Pure order-preserving domain row search wrapper (`searchTaskRows`) |
| `packages/domain/src/task-order/default-order.ts` | `4933eba848748584e7ae47656a0812b524d1a8711082f5394675d02afa9da86c` | Deterministic catalog comparator (`compareCatalogTasks`: priority, due, created_at, id) |
| `packages/client-core/src/query/task-query.ts` | `0f4c81b5ab931d2c98f827801e9f81709f5260736f6e4d44ed82b340d54315e9` | Cut-fenced & lane-scoped query coordinator (`createTaskQueries`, `suspend`, `clear`, `setCut`, `queryTasks`) |
| `packages/client-core/src/query/search-rows.ts` | `e3c16dc979c3b1d7e525cec9b42ce5fb1bc8ec09703388312992b49c93ac2307` | Async `searchRows` driving `matchTaskSearchSteps` across cooperative checkpoints |
| `packages/client-core/src/query/checkpoint.ts` | `949f9eaa722f3c923adb0420e50a07a86182b403afde23ab064ee065ca85a18f` | Microtask turn (`nextQueryTurn`) and 5ms macrotask yield (`queryCheckpoint`) with abort rejection |
| `packages/client-core/src/query/prepared-fields.ts` | `d8142924d23ffc04da39439549dec676afda3924d4ef5cdbb1f742b9ac2b815a` | Bounded prepared-field cache updated on Bootstrap/Patch and cleared on Reset |
| `packages/client-core/src/query/query-input.ts` | `74e330141b73e3f7e4d329d978a14dd19b5b9683a461bde937bd22ecb054f9d3` | `parseQueryInput` producing `"invalid_filter"` refusal or parsed filter/text/typedWords |
| `apps/electron/src/search/use-search-results.ts` | `cf40595fef8adb49d4669eaafaacba6a502485d9cf1254f08b22f41abcb4c95a` | React hook managing `useLayoutEffect` lifetime, `publish`, `retainRows`, and `searchViewState` |
| `apps/electron/src/search/search-input.ts` | `f1b8db9f5613ecdc5475e558d302b9ccf4a8448943766fb62b8f545316a09f05` | Token-input parsing/chip conversion building `TaskQuery["input"]` |
| `packages/client-core/src/profile-sync.ts` | `4576340a3408251613634136437bb996e699969392d51cc20435125d55027c8a` | Sync loop calling `queries.suspend()`, `queries.clear()`, `queries.prepare()`, `queries.setCut()`, `publish()` |
| `apps/electron/src/session/session-bridges.ts` | `d89d50d9df392e89d54ec51f5fec84fdea8851389e95ac21ead02b67f0984ed1` | Snapshot fence `active?.getSnapshot() === snapshot` before calling `active.queryTasks(...)` |
| `apps/electron/src/search/catalog-display.ts` | `46923c3635ae90ccb8cb91011cefea7e567bb6faa8a97d3833d2274c328ba9a6` | View-coupled display post-processing (`displayCatalogGroups`) paired with `rowsQuery` |

---

## Model to Implementation (`SearchOrder.tla` -> Rewrite Source)

### State Variables & Projections

| TLA+ Symbol (`SearchOrder.tla`) | Lines | Concrete Rewrite State / Expression | Source Location |
| --- | --- | --- | --- |
| `CutProfile(c)`, `CutGen(c)`, `CutSeq(c)` | `L67-69` | `snapshot.profile_id`, `snapshot.through.generation`, `snapshot.through.seq` | `packages/client-core/src/profile-store.ts:10-18` |
| `OutcomeOf(spec)` | `L71-76` | `TaskQueryResult["kind"]`: `"catalog"` \| `"too_broad"` \| `"invalid_filter"` | `packages/client-core/src/query/task-query.ts:118,178,203-211` |
| `currentCut` | `L38` | `let current: ProfileSnapshot \| null = null` inside `createTaskQueries` | `packages/client-core/src/query/task-query.ts:82,216,249` |
| `preparedCleared` | `L39` | `queries.clear()` vs `queries.suspend()` only (`prepared.clear(); indexed = undefined`) | `packages/client-core/src/query/task-query.ts:215-223`; `packages/client-core/src/profile-sync.ts:154-155,193-194,225,249-250` |
| `rendererSnapshot` | `L40` | `snapshot` prop passed into `useSearchResults` | `apps/electron/src/search/use-search-results.ts:112,117` |
| `rendererQuery` | `L41` | `query` prop (`{ view, order, filter, input }`) passed into `useSearchResults` | `apps/electron/src/search/use-search-results.ts:113,118` |
| `activeCoreSlot` | `L42` | `activeByLane.get(lane)` (`Map<string, operationLifetime>` per query lane, default `"default"`) in `createTaskQueries` | `packages/client-core/src/query/task-query.ts:83,217-218,254-257,265,276` |
| `activeEffectSlot` | `L43` | Live `life = new AbortController()` created in `useLayoutEffect` (aborted on cleanup) | `apps/electron/src/search/use-search-results.ts:128,131,158,187` |
| `slots[s].stage` | `L44,82-88` | Async execution stage across `nextQueryTurn` (`"Queued"`), `queryCheckpoint` yield (`"Yielded"`), and `nextMacrotask` resume (`"Resumed"`) | `packages/client-core/src/query/task-query.ts:259-263`; `packages/client-core/src/query/search-rows.ts:39-49`; `packages/client-core/src/query/checkpoint.ts:6-55` |
| `publication` | `L45,90-103` | `[publication, setPublication] = useState<SearchPublication>()` (with `lastRows.current === publication?.retained`) | `apps/electron/src/search/use-search-results.ts:122,125,132-151` |
| `publicationOK` | `L46` | Ghost invariant history observing every `publish` satisfies `cutOK /\ activeOK /\ effectOK` | `packages/client-core/src/query/task-query.ts:264-270`; `apps/electron/src/search/use-search-results.ts:130-131,167-182` |
| `stable` | `L47` | Quiescence predicate for bounded `Convergence` liveness check | `SearchOrder.tla:345-351,430-431` |

### Derived View State & Scope Predicates

| TLA+ Operator (`SearchOrder.tla`) | Lines | Concrete Rewrite Function / Logic | Source Location |
| --- | --- | --- | --- |
| `SameScope(r, snap, q)` | `L105-108` | `previous.rowsSnapshot.profile_id === snapshot.profile_id && previous.rowsSnapshot.through.generation === snapshot.through.generation && previous.rowsQuery.view.name === query.view.name` | `apps/electron/src/search/use-search-results.ts:51-54` |
| `RetainRows(prev, snap, q)` | `L110-114` | `retainRows(previous, snapshot, query)` | `apps/electron/src/search/use-search-results.ts:45-58` |
| `ViewCurrent` | `L118-123` | `current = publication !== undefined && publication.snapshot === snapshot && publication.query === query ? publication : undefined` | `apps/electron/src/search/use-search-results.ts:65-70` |
| `ViewRetained` | `L125-127` | `retained = retainRows(publication?.retained, snapshot, query)` (populates `rows`, `rowsSnapshot`, `rowsQuery`) | `apps/electron/src/search/use-search-results.ts:71-76` |
| `ViewPending` | `L129` | `pending: current === undefined` | `apps/electron/src/search/use-search-results.ts:77` |
| `ViewMessage` | `L131-134` | `message: current?.value.kind === "message" ? current.value : undefined` | `apps/electron/src/search/use-search-results.ts:78` |

### Actions

| TLA+ Action (`SearchOrder.tla`) | Lines | Concrete Rewrite Flow | Source Location |
| --- | --- | --- | --- |
| `Init` | `L141-156` | Initial `useLayoutEffect` mount runs `queryTasks` on live `current === snapshot` | `apps/electron/src/search/use-search-results.ts:127-160`; `packages/client-core/src/query/task-query.ts:251-259` |
| `ChangeQuery(q)` | `L161-195` | `query` dependency change triggers `life.abort()` cleanup + synchronous `useLayoutEffect` re-run (`session-bridges` cut check; `stale_scope` if `current === null`; `undefined` if `getSnapshot() !== snapshot`) | `apps/electron/src/search/use-search-results.ts:127-190`; `apps/electron/src/session/session-bridges.ts:147-153`; `packages/client-core/src/query/task-query.ts:252-253` |
| `SuspendForPatch` | `L197-206` | `case "patch"` calls `queries.suspend()` while `prepared` stays intact (`prepared` incrementally updated before `setCut(next)`) | `packages/client-core/src/profile-sync.ts:225-236`; `packages/client-core/src/query/task-query.ts:215-219` |
| `SuspendForReset` | `L208-215` | `bootstrap` / `reset` / `abort` calls `queries.suspend(); queries.clear();` | `packages/client-core/src/profile-sync.ts:93-94,111-112,154-155,193-194,249-250`; `packages/client-core/src/query/task-query.ts:215-223` |
| `CompleteCutTransition(c)` | `L217-225` | `await queries.prepare(...)` finishes and `queries.setCut(next)` activates new `ProfileSnapshot` cut | `packages/client-core/src/profile-sync.ts:167,202,236`; `packages/client-core/src/query/task-query.ts:242-250` |
| `DeliverCutToRenderer` | `L227-241` | `publish(next)` propagates updated `snapshot` prop to `useSearchResults`, aborting previous `life` and launching query for new cut | `packages/client-core/src/profile-sync.ts:142-144,168,204,238`; `apps/electron/src/search/use-search-results.ts:127-190` |
| `YieldCheckpoint(s)` | `L243-252` | `checkpoint()` detects `performance.now() >= deadline` (5 ms slice) and yields to `nextMacrotask(signal)` | `packages/client-core/src/query/search-rows.ts:39-40,48-49`; `packages/client-core/src/query/checkpoint.ts:46-55` |
| `ResumeCheckpoint(s)` | `L254-263` | Macrotask timer fires while `!signal.aborted`, resetting 5 ms deadline and resuming evaluation | `packages/client-core/src/query/checkpoint.ts:30-35,51-53` |
| `CompleteQuery(s)` | `L265-321` | `evaluate()` finishes and checks `if (cut !== current) throw staleCut()`, `if (activeByLane.get(lane) !== lifetime \|\| lifetime.signal.aborted) throw cancelled`, `if (life.signal.aborted) return`, then calls `publish(display(result))` | `packages/client-core/src/query/task-query.ts:260-275`; `apps/electron/src/search/use-search-results.ts:82-109,130-183` |
| `CancelSlot(s)` | `L323-343` | Aborted microtask/macrotask checkpoint or superseded lifetime settles (`cancelled` suppressed if `cut === current` or `life.signal.aborted`; `stale_scope` published if `cut !== current` while `!life.signal.aborted`) | `packages/client-core/src/query/checkpoint.ts:13-25,36-42,49`; `packages/client-core/src/query/task-query.ts:272-275`; `apps/electron/src/search/use-search-results.ts:166-183` |

### Invariants & Liveness Properties

| Property (`SearchOrder.tla`) | Lines | Guarantee | Mutants Proving Sensitivity |
| --- | --- | --- | --- |
| `TypeOK` | `L380-392` | Type & active-slot non-null discipline across all variables | Checked in every stage |
| `OneSnapshot` | `L394-401` | Published `rows` and `search_matches` always originate from the identical `(cut, query)` | `MutantSplitMatchesSnapshot` (`exit 12`) |
| `LatestPublication` | `L403` | No superseded (`active !== lifetime` or `life.signal.aborted`) or cross-cut response ever publishes | `MutantDropPublishGuard` (`exit 12`) |
| `ShowingIsCurrent` | `L405-413` | Whenever `pending === false`, `current` matches live `(rendererSnapshot, rendererQuery)` and any `"catalog"` rows match them | `MutantDropViewCurrentCheck` (`exit 12`) |
| `RetainedScopeSafety` | `L415-418` | Retained rows never cross `profile_id`, `through.generation`, or `view.name` boundaries | `MutantDropRetainScope` across profile/gen/view (`exit 12`) |
| `TooBroadIsolation` | `L420-428` | `SearchTooBroad` never stores partial rows in `retained`; previous complete catalog rows stay isolated or empty, and refusal message renders cleanly | `MutantTooBroadPartialRows` (`exit 12`) |
| `Convergence` | `L430-431` | Once inputs settle under fairness (`FairSpec`), `currentCut = rendererSnapshot`, `pending = false`, and `ViewCurrent # NoVal` hold | `MutantBreakProgress` (`exit 13`) |

---

## Implementation to Model and Property Suite

| Rewrite Source File | Lines | Mapped Target (`SearchOrder.tla` / `matcher-properties.ts`) |
| --- | --- | --- |
| `packages/domain/src/task-query/search/parse-search.ts` | `L12-50` | `matcher-properties.ts` (`damerau-prefix-and-ties` `L601-722`, `utf16-spans-and-algebra` `L724-895`) |
| `packages/domain/src/task-query/search/normalize.ts` | `L1-17` | `matcher-properties.ts` (`normalization-case-fold` `L501-538`, `prepare-field-parity` `L540-599`) |
| `packages/domain/src/task-query/search/prepare-field.ts` | `L285-500` | `matcher-properties.ts` (`prepare-field-parity` `L540-599` comparing `prepareField` and `fieldWords` bit-for-bit) |
| `packages/domain/src/task-query/search/damerau-prefix.ts` | `L3-85` | `matcher-properties.ts` (`damerau-prefix-and-ties` `L601-722`, exhaustive Lowrance-Wagner oracle `L191-231` + 320 seeded Unicode cases) |
| `packages/domain/src/task-query/search/match-task.ts` | `L74-381` | `matcher-properties.ts` (`damerau-prefix-and-ties`, `utf16-spans-and-algebra`, `too-broad-budget` `L897-990`); `SearchOrder.tla` `OutcomeOf` & `YieldCheckpoint` |
| `packages/domain/src/task-query/search/work.ts` | `L1-36` | `matcher-properties.ts` (`too-broad-budget` `L897-990`); `SearchOrder.tla` `OutcomeOf(spec) = "too_broad"` & `TooBroadIsolation` |
| `packages/domain/src/task-query/search/task-search-case-fold.ts` | `L1-1592` | `matcher-properties.ts` (`normalization-case-fold` `L501-538` verifying every entry and full Unicode 17 scalar range `0x0000..0x10FFFF`) |
| `packages/domain/src/queries/search-task-rows.ts` | `L9-19` | `matcher-properties.ts` (`deterministic-order` `L330-499`, `utf16-spans-and-algebra` `L724-895`, `too-broad-budget` `L897-990`) |
| `packages/domain/src/task-order/default-order.ts` | `L18-25` | `matcher-properties.ts` (`deterministic-order` `L330-499` strict total-order axioms & permutation invariance) |
| `packages/client-core/src/query/task-query.ts` | `L32-281` | `SearchOrder.tla` (`currentCut`, `activeCoreSlot`, `CompleteQuery`, `CancelSlot`, `SuspendFor*`, `CompleteCutTransition`); `matcher-properties.ts` (`deterministic-order` `binaryIdOrder`/supersession/`invalid_filter`/`stale_scope`, `too-broad-budget`) |
| `packages/client-core/src/query/search-rows.ts` | `L11-52` | `SearchOrder.tla` (`YieldCheckpoint`, `ResumeCheckpoint`, `CompleteQuery`, `OneSnapshot`); `matcher-properties.ts` (`utf16-spans-and-algebra`, `too-broad-budget`) |
| `packages/client-core/src/query/checkpoint.ts` | `L6-55` | `SearchOrder.tla` (`Stages`, `YieldCheckpoint`, `ResumeCheckpoint`, `CancelSlot`) |
| `packages/client-core/src/query/prepared-fields.ts` | `L18-66` | `SearchOrder.tla` (`preparedCleared` across `SuspendForPatch` vs `SuspendForReset`); `matcher-properties.ts` (`utf16-spans-and-algebra` warm vs cold parity) |
| `packages/client-core/src/query/query-input.ts` | `L24-49` | `SearchOrder.tla` (`OutcomeOf(3) = "invalid_filter"` non-yielding refusal); `matcher-properties.ts` (`deterministic-order` invalid filter check) |
| `apps/electron/src/search/use-search-results.ts` | `L45-220` | `SearchOrder.tla` (`RetainRows`, `ViewCurrent`, `ViewRetained`, `ViewPending`, `ViewMessage`, `ChangeQuery`, `DeliverCutToRenderer`, `CompleteQuery`, `OneSnapshot`, `ShowingIsCurrent`, `RetainedScopeSafety`, `TooBroadIsolation`) |
| `apps/electron/src/search/search-input.ts` | `L25-51` | Pure synchronous TokenInput-to-`TaskQuery["input"]` projection driving `rendererQuery` (`ChangeQuery`) in `SearchOrder.tla` |
| `packages/client-core/src/profile-sync.ts` | `L81-260` | `SearchOrder.tla` (`SuspendForPatch`, `SuspendForReset`, `CompleteCutTransition`, `DeliverCutToRenderer`) |
| `apps/electron/src/session/session-bridges.ts` | `L147-153` | `SearchOrder.tla` (`ChangeQuery` `currentCut # rendererSnapshot` branch dropping stale snapshot calls without publishing) |
| `apps/electron/src/search/catalog-display.ts` | `L29-49` | `ViewRetained` pairing of `rows` with `rowsQuery` (`use-search-results.ts:74-76`; verified in `task-search.tsx:233-236`) |

---

## Modeling Assumptions and Abstraction Boundaries

1. **Pure Matcher / Order Separation**: String normalization, Damerau-Levenshtein prefix matching, UTF-16 grapheme match-range calculation, `TaskSearchWork` budget arithmetic, and `compareCatalogTasks` / `binaryIdOrder` deterministic ordering are pure functions with no concurrency. Rather than encoding string automata in TLA+, they are exhaustively and property-tested directly against the live TypeScript modules in [`matcher-properties.ts`](./matcher-properties.ts) (`1,211,584` checks).
2. **`lastRows.current === publication?.retained` Invariant**: In `apps/electron/src/search/use-search-results.ts:122-151`, `lastRows.current` is mutated exclusively inside `publish(value)` and immediately assigned `retained = retainRows(lastRows.current, snapshot, query)` before calling `setPublication({ ..., retained })`. Therefore, across all reachable states, `lastRows.current` equals `publication?.retained`.
3. **Keyed Unmount on Profile Switch**: `apps/electron/src/search/task-search.tsx:156-159` keys `<ProfileTaskSearch key={props.project ?? props.snapshot.profile_id} />`, resetting hook state on Profile changes. `SearchOrder.tla` models the stronger non-unmounted worst case where `useSearchResults` stays mounted across `CutProfile(4)` transitions and still relies strictly on `retainRows` (`RetainedScopeSafety`) to discard prior-profile rows.
4. **Bounded Multi-Slice TLC Strategy**: Liveness (`FairSpec` + `Convergence`) is exhaustively checked in `SearchOrder.cfg` (`Cuts = {1, 2}, Views = {1, 2}, Specs = {1, 2}, Slots = {1, 2}`), while `check.ts` additionally verifies wider `Spec` slices exhaustively covering all 4 cuts (Patch + Restore + Profile switch), all 3 query outcomes (`catalog`, `too_broad`, `invalid_filter`), both views, and 3 concurrent overlapping request slots (`Slots = {1, 2, 3}, MaxInFlight = 3`), all finishing with `0 states left on queue`.
5. **Out-of-Scope Host Concerns**: DOM measurement (`layout.current.getBoundingClientRect()`), profiler span telemetry (`ShellInteraction`), debounce/IME composition UI events, and IPC transport sit outside the formal search response-order model and remain covered by compiled Electron unit/E2E suites.
