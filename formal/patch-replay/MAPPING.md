# M8-3 Formal Model Mapping: Patch Replay Equivalence (`PatchReplay.tla`)

This document maps `formal/patch-replay/PatchReplay.tla` (ADR-0026 model 3: Patch replay equals a full read) to the live repository modules under `packages/sync`, `packages/store`, `apps/server`, and `packages/client-core`.

## Model Scope & Abstractions

- **Profiles & Tasks:** Models two Profiles (`"A"`, `"B"`), one subscribed Profile (`SUB_PROFILE \in {"A", "B"}`), two Task identities (`"t1"`, `"t2"`), one Series id (`"s1"`), Planning days `{1, 2}`, and bounded op-log/generation horizons (`MAX_SEQ`, `MAX_GEN`, `PAGE_SIZE`).
- **Store & History:** Models `storeTasks` (including soft-deleted rows retained for replay), `storeDeps` (acyclic dependencies within a Profile), `storeSeries` (live recurrence rules per Profile even while unlinked), `storeGen` (internal `store_state.generation`), `storePubGen` (`store_state.public_generation`), `purgedTasks`, and `opLog` (`committed` + `rejected` rows, atomic `TaskMovedOut`/`TaskMovedIn` pairs at `seq, seq+1`, and generation barriers `DatabaseRestored`, `TaskPurged`, `TaskHistoryRedacted[original_kind = "TaskPurged"]`).
- **Server Patch Feed & Client State:** Models `ServerBootstrap` (`readProfileFacts` -> `deriveProfile`), `ServerTailBatch` (`scanCommitted(after, through)` bounded page + barrier detection + `transferCuts` + `advanceProfile` + `ruleEditTasks` fast-path + `buildPatch`), `ServerViewClockRollover` (`buildRollover`), `DropPatchFrame` (Gap injection), `ClientReconnectExpired` (`Reset("replay_expired")`), and client-side `fromBootstrap` / `applyPatch` / reset recovery.
- **Explicitly Non-Modeled (covered elsewhere):**
  - Cryptographic HMAC-SHA256 signing & constant-time verification of Cursor tokens (`apps/server/src/feed/cursor.ts`; covered by unit tests and M8-4 review).
  - SQLite WAL file mechanics, `FeedDelivery` read-fence races, and `StreamDeliveryTracker` telemetry (`Delivery.ts`; covered by `store` and `server` integration suites).
  - Auth token revocation & scope-deleted 404 transitions (`apps/server/src/feed/patches.ts`, `packages/client-core/src/profile-sync.ts`; covered by the M8 client sync state machine model and server tests).
  - Text ordering tie-breakers (`compareCatalogTasks`), Project/Tag summaries, and `Attachments` (`packages/domain`; orthogonal to graph/catalog/series replay equivalence).

## Code Anchors

| File | Lines | Symbol | Model Counterpart |
| --- | --- | --- | --- |
| `packages/sync/src/projection/derive.ts` | `38-71` | `deriveProfile` | `DeriveProfile(facts, day)` |
| `packages/sync/src/projection/catalog.ts` | `24-79` | `deriveCatalog` | `DeriveCatalog(visTasks, day)` |
| `packages/sync/src/projection/planning-view.ts` | `22-39` | `derivePlanningView` | `DeriveCatalog(visTasks, day).planning` |
| `packages/sync/src/projection/planning.ts` | `16-28` | `planningMembership` | `DeriveCatalog(visTasks, day)` open/due membership |
| `packages/sync/src/projection/visible-series.ts` | `9-24` | `visibleSeries` | `VisibleSeries(visTasks, seriesMap)` |
| `packages/sync/src/projection/graph-rows.ts` | `9-28` | `deriveGraphRows` | `DeriveGraph(visTasks, visDeps)` |
| `packages/sync/src/replay/replay.ts` | `24-108` | `applyFacts` | `ApplyFacts(facts, entry)` |
| `packages/sync/src/replay/replay.ts` | `111-133` | `replayOperation` | `ServerTailBatch` barrier, foreign-profile & rejected skip |
| `packages/sync/src/replay/series.ts` | `6-38` | `replaySeries` | `ReplaySeries(curSeries, entry)` |
| `packages/sync/src/patch/advance.ts` | `22-83` | `advanceProfile` | `ServerTailBatch` fast-path vs `DeriveProfile` + `BuildPatchDelta` |
| `packages/sync/src/patch/build.ts` | `50-74` | `buildBootstrap` | `ServerBootstrap` frame construction |
| `packages/sync/src/patch/build.ts` | `126-166` | `buildPatch` | `BuildPatchDelta(beforeProj, afterProj)` |
| `packages/sync/src/patch/build.ts` | `169-201` | `buildRollover` | `ServerViewClockRollover` |
| `packages/sync/src/patch/rule-edit.ts` | `12-57` | `ruleEditTasks` | `RuleEditEligible(entry, priorFacts, nextFacts)` |
| `packages/store/src/feed/cut.ts` | `34-52` | `readProfileFacts` | `ReadProfileFacts(snap, prof)` |
| `packages/store/src/feed/scan.ts` | `23-49` | `matchedArrival` | `StoreMoveTask` pairing + `cutSeq = k + 1` |
| `packages/store/src/feed/scan.ts` | `51-109` | `scanCommitted` | `ServerTailBatch` bounded `PAGE_SIZE` scan + `IsBarrier` + `transferCuts` |
| `packages/store/src/feed/batch.ts` | `30-63` | `readFeedBatch` | `ServerTailBatch` `publicGeneration` check + `scanCommitted` |
| `packages/store/src/feed/reads.ts` | `61-241` | `feedReads` | `ServerBootstrap` (`cut`) and `ServerTailBatch` (`batch`) leases |
| `packages/store/src/feed/position.ts` | `26-39` | `readFeedPosition` | `LastCommittedSeq` & `(storeGen, storePubGen)` |
| `packages/store/src/feed/series.ts` | `12-21` | `readLiveSeries` | `ReadProfileFacts(snap, prof).series` |
| `packages/store/src/sqlite/generation.ts` | `9-36` | `generationOf` | `storeGen` and `storePubGen` state |
| `packages/store/src/append/move.ts` | `33-106` | `commitMove` | `StoreMoveTask(t, dst)` atomic pair + `depNeighbors` version bumps |
| `packages/store/src/append/purge.ts` | `48-248` | `appendPurge` | `StorePurgeTask(t, redactedForm)` |
| `packages/store/src/sqlite/replace-content.ts` | `212-238` | `DatabaseRestored` | `StoreRestoreDatabase` |
| `apps/server/src/feed/patches.ts` | `27-222` | `patchPublications` | `ServerBootstrap`, `ServerTailBatch`, `ServerViewClockRollover`, `Reset` |
| `apps/server/src/feed/cursor.ts` | `53-99` | `createCursorCodec` | `ClientReconnectExpired` (`replay_expired` reset) |
| `apps/server/src/feed/delivery.ts` | `26-111` | `StreamDeliveryTracker` | SSE frame correlation (non-modeled telemetry envelope around `wireQueue`) |
| `packages/client-core/src/profile-store.ts` | `60-138` | `applyPatch` | `ClientApplyBootstrap` & `ClientApplyPatch` (`ApplyPatchDelta` + Gap check) |
| `packages/client-core/src/profile-sync.ts` | `61-313` | `startProfileSync` | Client sync loop (`Bootstrap` -> `Patch` -> `Gap`/`Reset` reconnect) |

## Sensitivity Mutant Mapping

| Mutant Config | `FAULT_MODE` | Guard Removed in Live Code | Expected Violated Invariant(s) |
| --- | --- | --- | --- |
| `mutant-skip-barrier.cfg` | `skip_barrier` | `scanCommitted` (`scan.ts:60-63`) barrier flag and `patchPublications` (`patches.ts:148-150`) internal `generation` check | `GenerationBarrierForcesReset` (and `ReplayEqualsFullRead`) |
| `mutant-skip-gap.cfg` | `skip_gap` | `applyPatch` (`profile-store.ts:89`) `patch.predecessor !== snapshot.cursor` guard | `ReplayEqualsFullRead` |
| `mutant-stale-derived.cfg` | `stale_derived` | `advanceProfile` (`advance.ts:73-81`) calling `deriveProfile` on non-rule-edit operations | `ReplayEqualsFullRead` |
| `mutant-apply-rejected.cfg` | `apply_rejected` | `scanCommitted` (`scan.ts:64`) `outcome = 'committed'` predicate and `replayOperation` (`replay.ts:115`) | `ReplayEqualsFullRead` |
| `mutant-split-move.cfg` | `split_move` | `scanCommitted` (`scan.ts:94-95`) `transferCuts` and `patchPublications` (`patches.ts:179`) `page.transferCuts?.get(entry.seq)` | `MoveCutConsistency` (and `ReplayEqualsFullRead`) |
