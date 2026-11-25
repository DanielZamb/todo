# ClientSync Formal Model Mapping (`M8-3`)

Bidirectional mapping between [ClientSync.tla](ClientSync.tla) ([ClientSync.cfg](ClientSync.cfg)) and the `packages/client-core` sync engine (ADR-0007, ADR-0008, ADR-0025, ADR-0026).

Offline verification command:

```sh
TLA2TOOLS_JAR=<path-to-tla2tools-1.7.4.jar> bun formal/client-sync/check.ts
```

## Mapped Production Source Files (SHA-256 Pin)

`formal/client-sync/check.ts` parses this table and fails non-zero if any mapped file is missing or its digest drifts.

| Source File | SHA-256 |
| --- | --- |
| `packages/client-core/src/client.ts` | `e7518b70ec92d0bb7cb0fb90ea87773b1f096c08a3c6484ee7d3981a303effde` |
| `packages/client-core/src/profile-sync.ts` | `4576340a3408251613634136437bb996e699969392d51cc20435125d55027c8a` |
| `packages/client-core/src/profile-store.ts` | `06e377e793c9983e321773fc11eae54253f2489a4851c09efb73d1a0404e6d7a` |
| `packages/client-core/src/intents.ts` | `b0f287237dce5a150e888e92c32de9172878faa10acf0cf2f5e5726d1449c1cd` |
| `packages/client-core/src/patch-feed.ts` | `ba9fa012b8c1fe12a86ddc93bb1e8abac2bfed95d10b07286f88f8195b4d40a0` |
| `packages/client-core/src/query/task-query.ts` | `0f4c81b5ab931d2c98f827801e9f81709f5260736f6e4d44ed82b340d54315e9` |

---

## State Variables <-> Production Code

| TLA+ Variable / Field | ClientSync.tla Lines | Production Symbol & File | Production Lines |
| --- | --- | --- | --- |
| `activeEpoch`, `nextEpoch` | L22-23, L284-285 | `active` (`AbortController \| undefined`) in `createClient` (`client.ts`) | `client.ts:38-59` |
| `pendingReconnect` | L24, L125-137, L286 | `pendingReconnect: symbol \| undefined` + `reconnectProfile` closure (`client.ts`) | `client.ts:39, 72-102` |
| `credRejected` | L25, L287 | Invocation of `options.onCredentialRejected` via `stop(options.onCredentialRejected)` (`client.ts`, `profile-sync.ts`) | `client.ts:130-134`, `profile-sync.ts:275` |
| `sync.epoch`, `sync.scopeOpen`, `intents[i].scopeLive` | L109, L114, L142 | `epoch` (`AbortController`), `current` (`operationLifetime`), `scope = open(...)` (`client.ts`, `profile-sync.ts`) | `client.ts:110-128`, `profile-sync.ts:87-88, 251, 285, 296` |
| `sync.actualDb`, `sync.declDb` | L110-111 | Server DB backing `baseUrl` vs `options.databaseIdentity` (`client.ts`, `profile-sync.ts`) | `client.ts:88, 144-145`, `profile-sync.ts:35` |
| `sync.cred`, `sync.profile` | L112-113 | `identity: ScopeIdentity<ProfileId>` (`credential`, `profile`) and `scope.profile` (`client.ts`, `profile-sync.ts`) | `client.ts:118-127`, `profile-sync.ts:71, 88, 139, 296` |
| `sync.phase`, `sync.isReconnect`, `sync.scopeChanged`, `sync.probing` | L115-118 | `run()` loop control locals `reconnect`, `isReconnect`, `scopeChanged`, `probing`, `backoff`, and `await` suspension points (`profile-sync.ts`) | `profile-sync.ts:146-312` |
| `sync.connState` | L119 | `connectionState: ConnectionState` (`"connected" \| "reconnecting" \| "offline"`) (`profile-sync.ts`) | `profile-sync.ts:44, 100-106, 109, 203, 237, 266, 305` |
| `sync.snap`, `sync.prepSnap`, `sync.hasBootstrapped` | L120-122 | `store.getSnapshot()` (`state.snapshot` in `createProfileStore`), in-flight prepared `next`, non-null Bootstrap check (`profile-store.ts`, `profile-sync.ts`) | `profile-store.ts:140-177`, `profile-sync.ts:168, 200-204, 212-238, 254` |
| `sync.transferring` | L123 | `transferring: boolean` in `createIntents` (`intents.ts`) | `intents.ts:141, 172, 219, 228-229` |
| `stalePrepare` | L27, L289 | Unresolved async `queries.prepare(...)` or `selectProfile(...)` after `signal` aborts (`profile-sync.ts`) | `profile-sync.ts:157-165, 195-199, 226-234, 287-294` |
| `queryCut` | L28, L290 | `current` (`ProfileSnapshot \| null`) and `suspend()` / `clear()` / `setCut()` / `queryTasks()` cut fence in `createTaskQueries` (`query/task-query.ts`) | `query/task-query.ts:82, 215-279` |
| `intents`, `nextIntent` | L29-30, L291-292 | `nextId`, `pending` (`Map<number, Intent>`), `visible` (`PendingIntent[]`) in `createIntents` (`intents.ts`) | `intents.ts:136-154, 170-196` |
| `serverGen`, `serverSeq`, `profileAlive`, `credValid` | L17-20, L279-282 | Server database Generation, per-Profile `op_log` sequence, Profile existence (`404`/delete), Session/Token validity (`401`) | Contract `SyncEnvelope`, `patch-feed.ts:40-59` |
| `disruptions` | L21, L283 | Shared bounded disruption budget (`MaxDisruptions = 1`: Gaps, Resets, EOFs, `server_required`, Restores, Profile deletions, credential revocations; terminal-fail probes `ReceivePatchWithoutBootstrap` and `ConnectProbingEOF` need no budget) | Bounded TLC exploration parameter (`ClientSync.cfg`) |
| `staleEpochPublished`, `monotonicViolated`, `patchWithoutBootstrap`, `staleScopeCommitted`, `staleQueryPublished` | L31-35, L293-297 | Witness flags asserting zero bypassed epoch, monotonicity, bootstrap, commit, or query fences | Safety invariants L1095-1150 |

---

## TLA+ Actions <-> Production Functions & Branches

| TLA+ Action / Helper | ClientSync.tla Lines | Production Function / Branch | Production Lines |
| --- | --- | --- | --- |
| `Covers(through, pos)` | L175-176 | `covers(through, position)` | `intents.ts:337-341` |
| `PreserveCarry(...)` | L178-180 | `transfer(databaseIdentity !== undefined && databaseIdentity === syncOptions.databaseIdentity && replacement.credential === identity.credential && replacement.profile === currentProfile())` | `client.ts:143-148` |
| `ApplyPatchMatch(...)` | L182-184 | `applyPatch(snapshot, patch)` guard checking `patch.predecessor !== snapshot.cursor \|\| patch.profile_id !== snapshot.profile_id \|\| patch.through.generation !== snapshot.through.generation` | `profile-store.ts:84-93` |
| `ScopeCanCommit(i)` | L186-192 | `scoped().commit(publish)` (`if (epoch.aborted) return false; publish(); return true;`) | `client.ts:207-211` |
| `AdvanceIntents(...)` | L194-207 | `intents.advance(through, bootstrap)` (`covers` -> `settled`, else `bootstrap && position?.generation !== through.generation` -> `unknown`) | `intents.ts:200-214` |
| `ClearIntents(...)` | L209-219 | `intents.clear(reason)` (`carried = position !== undefined && (transferring \|\| !transmission)`, resolving `unknown` vs `stale_scope`) | `intents.ts:215-226` |
| `CloseScopeIntents(...)` | L221-229 | `scope = open(scope.profile)` closing the previous `operationLifetime` on non-`scope_changed` `Reset` while keeping pending intents until next Bootstrap | `profile-sync.ts:251`, `client.ts:119-127` |
| `StartInitialSync(initMode)` | L301-320 | `client.syncProfile` -> `activate()` -> `startProfileSync` + `initialSnapshot` profile check (`initial && initial.profile_id === profile`) | `client.ts:66-71, 105-157`, `profile-sync.ts:152-155` |
| `FinishInitialHydration` | L322-338 | `queries.prepare(initial)` -> `!signal.aborted` -> `intents.advance(initial.through, true)` -> `queries.setCut(initial)` -> `publish(initial)` | `profile-sync.ts:157-169` |
| `ActivateSwitchEpoch(...)` | L340-366 | `activate()` (`pendingReconnect = undefined; previous?.abort()`) -> `signal` `"abort"` listener (`intents.clear("stale_scope")`, `queries.suspend()`, `queries.clear()`, `publish(null)`) -> new `syncProfile` | `client.ts:41-48, 105-157`, `profile-sync.ts:89-98` |
| `SignOut` | L368-381 | `signOut()` -> `pendingReconnect = undefined; clearActive()` -> `previous?.abort()` -> abort listener clears intents/queries/snapshot | `client.ts:50-59`, `profile-sync.ts:89-98` |
| `StartReconnect(...)` | L383-421 | `reconnectProfile` (`pendingReconnect = opening; if (source?.epoch !== active) clearActive(); source?.transfer(...)`) -> `intents.transfer` (`transferring = true`, aborts `!intent.position` transmissions, awaits `sent`) | `client.ts:72-89`, `intents.ts:227-234` |
| `FinishReconnect` | L423-456 | `transfer` callback resolves `carried` (`pending.delete` if `preserve && position`, else `unknown`), `if (active === epoch) clearActive()`, supersession guard (`pendingReconnect !== opening \|\| signal?.aborted` -> `retireConfirmation`), else `syncProfile(..., confirmed)` | `client.ts:90-101, 141-155`, `intents.ts:235-266, 388-390` |
| `StalePrepareDeliver` | L458-466 | `if (signal.aborted) return;` after `queries.prepare` or `untilAbort(selectProfile)` when an aborted epoch's promise settles | `profile-sync.ts:162, 196-199, 231-234, 294` |
| `ConnectStreamSuccess` | L470-484 | `connections: while (!signal.aborted)` opening `scope.patches(...)`, validating `200`, `text/event-stream`, framing, `profile_id`, first-event bootstrap rule | `profile-sync.ts:171-183`, `patch-feed.ts:61-188` |
| `ReceiveBootstrap(bSeq)` | L486-509 | `case "bootstrap":` -> `queries.suspend(); queries.clear(); await queries.prepare(...)` | `profile-sync.ts:184-195` |
| `FinishPrepareBootstrap` | L511-530 | `!signal.aborted` -> `fromBootstrap` -> `intents.advance(envelope.through, true)` -> `queries.setCut(next)` -> `setConnectionState("connected")` -> `publish(next)` -> `probing = false; scopeChanged = false` | `profile-sync.ts:196-208`, `profile-store.ts:60-82` |
| `ReceivePatch` | L532-554 | `case "patch":` -> `applyPatch(before, envelope)` non-null -> `queries.suspend(); await queries.prepare(upserted, removed)` | `profile-sync.ts:210-230`, `profile-store.ts:84-138` |
| `FinishPreparePatch` | L556-572 | `!signal.aborted` -> `intents.advance(next.through, false)` -> `queries.setCut(next)` -> `setConnectionState("connected")` -> `publish(next)` | `profile-sync.ts:231-240` |
| `ReceiveGapPatch` | L574-587 | `applyPatch(before, envelope) === null` -> `finish("failed"); continue connections;` (retains snapshot/cut, reconnects from last cursor) | `profile-sync.ts:220-224`, `profile-store.ts:88-93` |
| `ReceivePatchWithoutBootstrap` | L589-606 | `if (before === null) throw invalidResponse("A Todo Patch requires a Bootstrap.");` (plus `patch-feed.ts:172` guard) -> `done.catch` | `profile-sync.ts:108-116, 213-214`, `patch-feed.ts:172-177` |
| `ReceiveReset` (`ReceiveRequiredReset`, `ReceiveFaultReset`) | L608-644 | `case "reset":` -> `queries.suspend(); queries.clear(); scope = open(scope.profile); if (reason === "scope_changed") intents.clear("stale_scope"); publish(null); scopeChanged = (reason === "scope_changed"); continue connections;` | `profile-sync.ts:242-258`, `patch-feed.ts:158-189` |
| `StreamEOF` | L646-663 | Normal generator exit when `!probing` -> `if (!signal.aborted && store.getSnapshot() !== null && !backoff) setConnectionState("reconnecting");` | `profile-sync.ts:260, 265-266`, `patch-feed.ts:132-138` |
| `ConnectProbingEOF` | L665-683 | `if (probing) throw invalidResponse("The Todo Profile Bootstrap ended before a response was established.");` -> `done.catch` | `profile-sync.ts:261-264, 108-116` |
| `StreamRevokedDrop` | L685-701 | Mid-stream close on revoked credential before next `scope.patches` handshake sees `401` | `profile-sync.ts:265-266`, `patch-feed.ts:132-138` |
| `ConnectServerRequired` | L703-720 | `catch` when `error instanceof ClientFailure && error.code === "server_required"` -> `setConnectionState("offline")` (when snapshot exists) -> `waitToReconnect` | `profile-sync.ts:300-310`, `patch-feed.ts:123` |
| `ConnectAuthRejected` | L722-751 | `401` `authRequired()` -> if `isReconnect`, `stop(options.onCredentialRejected)` (`signOut()` + callback); else rethrow to `done.catch` | `profile-sync.ts:269-280, 108-116`, `client.ts:130-134`, `patch-feed.ts:57` |
| `ConnectProfile404` | L753-778 | `HttpRefusal(404)` -> if `probing`, `closeScope()` and await `selectProfile`; else rethrow to `done.catch` | `profile-sync.ts:281-289, 108-116`, `patch-feed.ts:58` |
| `FinishSelectAliveProfile` / `FinishSelectAborted` | L780-816 | `selectProfile` returns valid `next !== previousProfile` -> `scope = open(next); scopeChanged = false; continue;` vs `null`/`previousProfile`/missing `selectProfile` -> `throw error` -> `done.catch` | `profile-sync.ts:286-298, 108-116` |
| `SubmitIntent` / `SubmitIntentRejected` | L820-861 | `bind(scope).submitIntent`: checks `if (transferring) finish(stale)` and `scope.commit(...)` (`admitted`) | `intents.ts:166-198`, `profile-sync.ts:123-124` |
| `WriteReplyAccepted` / `WriteReplyAlreadyApplied` | L863-904 | `send()` -> `scope.commit` -> `through && covers(through, position) ? settled : (intent.position = position)` | `intents.ts:274-333` |
| `WriteReplyOutcome` | L906-916 | `send()` -> `unchanged` (no `operation_position`), `HttpRefusal` -> `refused`, transport `ClientFailure` -> `failed`, `write_outcome_unknown` / malformed -> `unknown` | `intents.ts:283-309, 392-420` |

---

## Invariants & Liveness <-> Code Guarantees & Unit Tests

| TLA+ Property | ClientSync.tla Lines | Enforced By (Code) | Exercised By (`packages/client-core/test/`) |
| --- | --- | --- | --- |
| `TypeOK` | L1035-1088 | TypeScript / Effect Schema domain types & state records | Whole `client-core` test suite |
| `NoStaleEpochPublish` | L1095-1101 | `activate()` / `signOut()` abort previous `epoch`, `scoped().commit` checks `epoch.aborted`, `signal` `"abort"` listener clears `intents`, `queries`, and publishes `null` | `sync-scope-cases.ts` (`cancelLateSelection`, `fenceLateRead`), `intent-recovery.ts` (`oldScope`), `query-cut-cases.ts` (`scopeChange`) |
| `MonotonicWithinGeneration` | L1103-1106 | `applyPatch` requires `patch.predecessor === snapshot.cursor` and `patch.through.generation === snapshot.through.generation`; `Patch` schema enforces `cursor !== predecessor` | `sync-replay-cases.ts` (`replay`, `advanceAndRollover`), `intent-ordering.ts` (`ordering`) |
| `SettledCoveredBySnapshot` | L1108-1118 | `covers(through, position)` checks `through.generation === position.generation && through.seq >= position.seq` in both `send()` and `advance()`; `bootstrap && position?.generation !== through.generation` marks stale-generation writes `unknown` | `intent-recovery.ts` (`replacement`), `intent-ordering.ts` (`ordering`), `intent-purge.test.ts` |
| `NoCrossProfileOrDatabaseCarry` | L1120-1129 | `reconnectProfile` / `transfer` preserves `ConfirmedIntent[]` only when `databaseIdentity !== undefined && databaseIdentity === syncOptions.databaseIdentity && replacement.credential === identity.credential && replacement.profile === currentProfile()`; `scope_changed` clears intents before 404 profile reselection | `reconnect-cases.ts` (`reconnectConfirmed`, `reconnectUnconfirmed`, `reconnectDestinationFenced`), `sync-scope-cases.ts` (`deletedProfile`) |
| `PatchRequiresBootstrap` | L1131-1134 | `profile-sync.ts:213` throws `invalidResponse` when `store.getSnapshot() === null`; `patch-feed.ts:172` rejects first uncursored non-bootstrap frame; `initialSnapshot` checks `initial.profile_id === profile` | `profile-sync-cursor.test.ts`, `patch-feed.test.ts`, `sync-recovery-cases.ts` (`uncertainAuth`) |
| `NoStaleScopeLeak` | L1136-1150 | `sync.getScope()` returns `null` when snapshot is `null` or `scope` is aborted; `queries.suspend()`/`clear()`/`setCut()`/`publish()` fence stale cuts and active `queryTasks`; `scope_changed` clears intents; `done.catch` closes scope and clears queries/intents | `sync-recovery-cases.ts` (`purgeAndRestore`, `incompatible`), `sync-scope-cases.ts` (`deletedProfile`, `fenceLateRead`), `query-cut-cases.ts` |
| `Convergence` | L1177-1200 | Every submitted/confirmed intent resolves (`settled`/`unchanged`/`refused`/`failed`/`unknown`/`stale_scope`), and a stable connected epoch catches up through resets/gaps/backoffs to `(serverGen, serverSeq)` with `queryCut = snap` | `sync-replay-cases.ts`, `sync-recovery-cases.ts`, `connection-state.test.ts` |

---

## Sensitivity Mutants <-> Production Guards

| Mutant Name (`check.ts`) | Injected Defect | Expected Violation | Production Guard Proved |
| --- | --- | --- | --- |
| `covers-drop-generation` | Drops `through.gen = pos.gen` from `Covers` | `SettledCoveredBySnapshot` | `intents.ts:339` (`through.generation === position.generation`) |
| `transfer-drop-db-profile` | Weakens `PreserveCarry` to `dstCred = srcCred` only | `NoCrossProfileOrDatabaseCarry` | `client.ts:144-147` (`databaseIdentity` and `profile` equality checks) |
| `stale-epoch-publish` | Lets `StalePrepareDeliver` publish after epoch abort | `NoStaleEpochPublish` | `profile-sync.ts:162, 196, 231, 294` (`if (signal.aborted) return;`) |
| `scope-changed-no-clear` | Omits `ClearIntents` on `Reset("scope_changed")` | `NoStaleScopeLeak` | `profile-sync.ts:252-253` (`if (envelope.reason === "scope_changed") intents.clear("stale_scope")`) |

---

## Abstractions & Notes

- **Bounded finite domains & pointwise intent independence**: `ClientSync.cfg` bounds `Profiles = {"work", "home"}`, `Dbs = {"db1", "db2"}`, `Creds = {"c1", "c2"}`, `IntentIds = {1}`, `MaxEpoch = 2`, `MaxGen = 2`, `MaxSeq = 1`, and shared `MaxDisruptions = 1` (while terminal-fail transitions `ReceivePatchWithoutBootstrap` and `ConnectProbingEOF` run without consuming `disruptions`). In `packages/client-core/src/intents.ts`, `pending: Map<number, Intent>` processes every intent pointwise and independently (`submitIntent`, `advance`, `clear`, `transfer`, and `send` never inspect another intent's state to determine an intent's transition), so `IntentIds = {1}` is a lossless data-independence reduction for all per-intent safety invariants, liveness (`Convergence`), and sensitivity mutants. Similarly, foreign `initialSnapshot` takes the unhydrated `"none"` path per `profile-sync.ts:153` (`initial.profile_id === profile`). Epoch numbers are allocated monotonically (`nextEpoch`) without symmetry reduction, avoiding any TLC symmetry-liveness pitfalls.
- **Offline TLC 2.19 `MSBDiskFPSet.checkFPs()` bound**: Under `-workers 1 -fp 17 -seed 1 -fpmem 0.5`, `tla2tools-1.7.4.jar` invokes `MSBDiskFPSet.checkFPs()` whenever `distinct * (generated - distinct) >= 1.0E-10 * 2^64` (`1,844,674,407`), where `tla2tools-1.7.4.jar`'s flushed `MSBDiskFPSet` bucket files trigger `ArithmeticException: / by zero`. Keeping the state space cleanly below that threshold preserves the exact pinned TLC flags while avoiding the `tla2tools-1.7.4.jar` bug.
- **`connectionState` on empty reconnect**: In `packages/client-core/src/profile-sync.ts`, `setConnectionState("connected")` runs when a `bootstrap` (line 203) or `patch` (line 237) envelope is applied, not merely when an SSE HTTP 200 stream opens (`test/connection-state.test.ts` relies on this). `ClientSync.tla` matches this exact transition.
- **Data payload abstraction**: Task maps, dependency graphs, search prepared fields, and `SpanObserver` spans are abstracted to cut coordinates `(profile, gen, seq)`, non-null snapshot presence, and `queryCut` suspension/publication states; the underlying Patch replay equivalence and search ordering are covered by sibling ADR-0026 models (`M8-1..5`).
