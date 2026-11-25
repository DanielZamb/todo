# Unit Report: M8-3 ClientSync Formal Model

- **Task**: `M8-3` (`ddca9916`, ADR-0026 Formal Model #4: `client-core` sync state machine)
- **Branch**: `surfaces/m8-formal-client-sync`
- **Date**: `2026-11-25 11:31:56 -0500`
- **Owner / Seat**: SURFACES M8 W1 · ClientSync Formal Model
- **Proof Levels (Standing Orders §8)**:
  - `looks right in a capture`: N/A (headless TLA+ specification and offline model-checker proof; no UI)
  - `logic passes`: **Shown** (`bun formal/client-sync/check.ts` exited `0`, TLC clean & restored-green runs passed all 7 invariants and `Convergence` with `0 states left on queue`, and `4/4` sensitivity mutants failed with their expected invariant violations)
  - `used for real`: Not shown by this formal model unit (covered by `packages/client-core` integration tests and Harness parity Scenarios)

---

## 1. Model Scope & Design

[formal/client-sync/ClientSync.tla](../formal/client-sync/ClientSync.tla) and [formal/client-sync/ClientSync.cfg](../formal/client-sync/ClientSync.cfg) model the `packages/client-core` sync engine across [formal/client-sync/MAPPING.md](../formal/client-sync/MAPPING.md):

- **Credential epochs & reconnect transfer (`client.ts`)**: `StartInitialSync`, `ActivateSwitchEpoch`, `SignOut`, `StartReconnect`, `FinishReconnect` with `pendingReconnect` supersession (`retireConfirmation`), `isReconnect && auth_required` `stop(onCredentialRejected)` -> `signOut()`, and `transfer(preserve)` guards requiring `databaseIdentity !== undefined && databaseIdentity === previous && credential === identity.credential && profile === currentProfile()`.
- **Bootstrap, `initialSnapshot`, and query cuts (`profile-sync.ts`, `profile-store.ts`, `query/task-query.ts`)**: Optional `initialSnapshot` hydration when `initial.profile_id === profile`, Snapshot replacement on `Bootstrap`, `queries.suspend()`/`clear()`/`setCut()`/`publish()` sequencing, and abort checks after async `prepare` / `selectProfile` (`StalePrepareDeliver`).
- **Patch stream & Gap recovery (`profile-sync.ts`, `profile-store.ts`, `patch-feed.ts`)**: `applyPatch` predecessor cursor, `profile_id`, and `through.generation` validation vs catch-up reconnect on Gap, monotonic `through.seq` within a Generation, and rejection of `Patch` before `Bootstrap`.
- **Reset & 404 profile reselection (`profile-sync.ts`)**: `Reset` (`generation_changed`, `replay_expired`, `scope_changed`), clearing intents as `"stale_scope"` on `scope_changed`, closing prior inner scope on non-`scope_changed` `Reset`, 404 reselection via `selectProfile` (`FinishSelectAliveProfile` / `FinishSelectAborted`), and probing EOF handling (`ConnectProbingEOF`).
- **Intent lifecycle (`intents.ts`)**: `SubmitIntent`, `SubmitIntentRejected`, `WriteReplyAccepted`, `WriteReplyAlreadyApplied`, `WriteReplyOutcome`, `covers(through, position)` generation + seq check, `bootstrap && position?.generation !== through.generation` `"unknown"` resolution, and `clear("stale_scope" | "unknown")` carried-confirmation rules.

### Bounded Constants & Reductions

- `Profiles = {"work", "home"}`, `Dbs = {"db1", "db2"}`, `Creds = {"c1", "c2"}`, `IntentIds = {1}`, `MaxEpoch = 2`, `MaxGen = 2`, `MaxSeq = 1`, `MaxDisruptions = 1` (with terminal-fail probes `ReceivePatchWithoutBootstrap` and `ConnectProbingEOF` unconstrained by `disruptions`).
- **Pointwise single-intent independence**: `intents.ts` maintains `pending: Map<number, Intent>` independently per intent ID without cross-intent branching in `submitIntent`, `advance`, `clear`, `transfer`, or `send`, making `IntentIds = {1}` lossless for all modeled per-intent invariants, `Convergence`, and sensitivity mutants.
- **Offline TLC 2.19 `MSBDiskFPSet` bound**: Under the required pinned flags (`-workers 1 -fp 17 -seed 1 -fpmem 0.5` with `tla2tools-1.7.4.jar`), keeping `distinct * (generated - distinct)` (`16974 * 43182 = 7.33e8`) below `1.0E-10 * 2^64` (`1.844e9`, optimistic collision estimate `4.0E-11`) avoids `tla2tools-1.7.4.jar`'s `MSBDiskFPSet.checkFPs()` `ArithmeticException: / by zero` bug.

---

## 2. Invariants & Liveness Checked

All 7 safety invariants and 1 temporal property were checked over the complete reachable state space:

- `TypeOK`
- `NoStaleEpochPublish`
- `MonotonicWithinGeneration`
- `SettledCoveredBySnapshot`
- `NoCrossProfileOrDatabaseCarry`
- `PatchRequiresBootstrap`
- `NoStaleScopeLeak`
- `Convergence` (`AllIntentsResolve /\ StableProfileConverges` under weak fairness `Fairness`)

---

## 3. Offline Proof Execution & TLC Results

Invocation:

```sh
TLA2TOOLS_JAR=<path-to-tla2tools-1.7.4.jar> bun formal/client-sync/check.ts
```

- **Exit code**: `0`
- **TLC JVM & Flags**: `java -Xmx2G -cp $TLA2TOOLS_JAR tlc2.TLC -workers 1 -fp 17 -seed 1 -fpmem 0.5 -cleanup`
- **Pinned `tla2tools-1.7.4.jar` SHA-256**: `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`
- **Final summary JSON**:

```json
{"kind":"formal-result","model":"client-sync","status":"pass","evidenceDir":".scratch/evidence/client-sync-2026-11-25T16-31-21-634Z","resultSha256":"d0c0719561a201a0846b5c2c1e9282ea62f7f1b6e3937c613e544e9685638ff4","statesGenerated":60156,"distinctStates":16974,"statesLeftOnQueue":0,"depth":25,"mutantsCaught":4,"mutantsTotal":4}
```

### Clean & Restored-Green Runs

| Run | Exit Code | States Generated | Distinct States | States Left on Queue | Depth | Duration (ms) | Outcome |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `clean` | `0` | `60156` | `16974` | `0` | `25` | `3446` | `Model checking completed. No error has been found.` |
| `clean-rerun` | `0` | `60156` | `16974` | `0` | `25` | `3435` | `Model checking completed. No error has been found.` |

### Sensitivity Mutants (`4/4` Red -> Restored Green)

All mutants ran against temporary copies inside the scratch evidence directory; tracked files remained untouched (verified via pre/post SHA-256 and `clean-rerun`).

| Mutant | Injected Break | Exit Code | States Generated | Distinct States | Depth | Violated Invariant | Duration (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `covers-drop-generation` | Drop `through.gen = pos.gen` from `Covers` | `12` | `14732` | `5192` | `11` | `SettledCoveredBySnapshot` | `1479` |
| `transfer-drop-db-profile` | Weaken `PreserveCarry` to `dstCred = srcCred` | `12` | `1277` | `589` | `7` | `NoCrossProfileOrDatabaseCarry` | `925` |
| `stale-epoch-publish` | Allow `StalePrepareDeliver` to publish on aborted epoch | `12` | `41` | `33` | `4` | `NoStaleEpochPublish` | `799` |
| `scope-changed-no-clear` | Omit `ClearIntents` on `Reset("scope_changed")` | `12` | `1052` | `474` | `7` | `NoStaleScopeLeak` | `937` |

---

## 4. Source Mapping & Evidence SHA-256 Receipts

### Mapped Production Sources (`packages/client-core/src/`)

| Source File | Verified SHA-256 |
| --- | --- |
| `packages/client-core/src/client.ts` | `e7518b70ec92d0bb7cb0fb90ea87773b1f096c08a3c6484ee7d3981a303effde` |
| `packages/client-core/src/profile-sync.ts` | `4576340a3408251613634136437bb996e699969392d51cc20435125d55027c8a` |
| `packages/client-core/src/profile-store.ts` | `06e377e793c9983e321773fc11eae54253f2489a4851c09efb73d1a0404e6d7a` |
| `packages/client-core/src/intents.ts` | `b0f287237dce5a150e888e92c32de9172878faa10acf0cf2f5e5726d1449c1cd` |
| `packages/client-core/src/patch-feed.ts` | `ba9fa012b8c1fe12a86ddc93bb1e8abac2bfed95d10b07286f88f8195b4d40a0` |
| `packages/client-core/src/query/task-query.ts` | `6ffd03dee13d2ddad6a2492d599fa95f1c85e33f87b30e1ee165278c6c7e92c1` |

### Tracked Model Artifacts

| File | SHA-256 |
| --- | --- |
| `formal/client-sync/ClientSync.tla` | `1db8388fb5792751889023511f08f24eba1e0084fce3d9897259f0dc42d88c74` |
| `formal/client-sync/ClientSync.cfg` | `d650386e9773b09efd9d3d920a5370da65460fe8c5fd47121eb02e7ccad9511a` |
| `formal/client-sync/MAPPING.md` | `3dccd17a31f9c01a9db8cf0f8fc31bea4a87605034388dbd48535245a3053748` |
| `formal/client-sync/check.ts` | `3be5ce922d19690e209228a6a024d06c0df381b8139949bcbc1b72ca5cb5de61` |

### Local Scratch Evidence Receipts

Evidence directory (git-ignored): `.scratch/evidence/client-sync-2026-11-25T16-31-21-634Z`

| Artifact | SHA-256 |
| --- | --- |
| `result.json` | `d0c0719561a201a0846b5c2c1e9282ea62f7f1b6e3937c613e544e9685638ff4` |
| `clean.stdout.log` | `6c5bfb1ad995f6024e8f7330f2237c3c10737e4c4731046c68ae1f5940cccbcd` |
| `clean.stderr.log` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `mutant-covers-drop-generation.stdout.log` | `e4a984525576a6d03038362d27c848b2331fab5f0daf49a7712db469fac46342` |
| `mutant-transfer-drop-db-profile.stdout.log` | `82691ba6be528a1a959ff8a1cee19aa401022a8c176f1e32993d4f532004b568` |
| `mutant-stale-epoch-publish.stdout.log` | `fd4818001c61bcfacfea4e9559723a1e38a1f105b9647fdc5a3be2b2bc8e9f12` |
| `mutant-scope-changed-no-clear.stdout.log` | `9df8613eb5e65c79c23bb3339eb90f99b3d2412529f42323cfe817daf285e07f` |
| `clean-rerun.stdout.log` | `9c203535d67c60594a59052fd2d25d0ccb5e18441fb6408721d08761e39058ae` |
| `clean-rerun.stderr.log` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |

---

## 5. Hygiene, Structure & Lint Gates

- Machine-path check: zero `<user-home>` machine paths across all 5 files under `formal/client-sync/` and `docs/units/M8-3-client-sync.md`.
- `bun --no-install scripts/check-structure.ts` (on staged tree): exit `0` (`check-structure ok: 9 workspaces, harness, 3115 tracked files`).
- `pnpm exec biome check --config-path .scratch/biome-formal.json formal/client-sync/check.ts`: exit `0` (`Checked 1 file`).
- `pnpm exec biome check --no-errors-on-unmatched formal/client-sync docs/units/M8-3-client-sync.md`: exit `0`.
- `pnpm exec biome check .`: exit `0` (`Checked 2009 files`).
