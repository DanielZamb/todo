# P2 1652f2ba (Sub-Unit) — M6-9 Electron Profiler Recordings UI & `I27 exportRecording` / `compareRecordings`

**Branch:** `surfaces/p2-1652f2ba-electron-profiler-ui` (cut cleanly off `line/surfaces` at `ceaaa09839876758dff7545bd4e6263bcedcdaf3`)  
**Proof level:** `logic passes` (strictly off port `14310` and zero-compile while PLATFORM holds port `14310`; `pnpm check`, `pnpm compile`, `scripts/gate-clean-clone.sh`, packaged Electron smoke checks, and port-`14310` live runs are deferred until the hold lifts).

## Scope

Implemented the Electron Owner profiler recordings UI and fenced HTTP bridge across all five `api.profiler.*` routes (`ingest`, `runs`, `show`, `export`, `compare`) plus `I27 exportRecording` and `I27 compareRecordings` interaction profiling:

- **Fenced Electron Session Profiler Bridge (`apps/electron/src/session/session-profiler.ts` & `session-bridges.ts`):**
  - Wires `ingestProfilerBatch` (`POST /diagnostics/profiler/ingest`, optional `?dry_run=true`), `listProfilerRuns` (`GET /diagnostics/profiler/runs`, optional `?cursor=`), `showProfilerRun` (`GET /diagnostics/profiler/runs/:run`), `exportProfilerRun` (`GET /diagnostics/profiler/runs/:run/export`, optional `?cursor=`), and `compareProfilerRuns` (`GET /diagnostics/profiler/compare?before=&after=`), unwrapping `{ body }` from `HttpApiSchema.WithHeaders(..., { "cache-control": "no-store" })`.
  - Runs behind shared `AdminScopeStore` with pre/post `accessVersion`, `connection`, `credential`, `view` (`signingOut`/`reconnecting`/signed-out), `adminScope.matches`, `signal.aborted`, and `scope.commit` fencing (`apps/electron/src/session/session.ts` kept untouched at `581` lines with all `17` removal markers intact).
  - Maps `401` (scope-safe `onCredentialRejected`, zero side effects on stale scopes), `403` (`owner_required` / `direct_loopback_required`), `404` (`not_found`), `409` (`RecordingConflict` with `reason` + `recovery`), `400` (`RecordingBadRequest`), `413` (both `ClientFailure("request_too_large")` and `HttpRefusal` `413`), `503` (`ServiceUnavailable`), and `ClientFailure("server_required")`.
- **Electron Recordings UI & `I27` Interactions (`apps/electron/src/shell/`):**
  - Added `Recordings` tab to [diagnostics-format.ts](../../apps/electron/src/shell/diagnostics-format.ts), [diagnostics-view.tsx](../../apps/electron/src/shell/diagnostics-view.tsx), and [workspace-settings.tsx](../../apps/electron/src/shell/workspace-settings.tsx).
  - Implemented [diagnostics-recordings-state.ts](../../apps/electron/src/shell/diagnostics-recordings-state.ts), [diagnostics-recordings-panels.tsx](../../apps/electron/src/shell/diagnostics-recordings-panels.tsx), [diagnostics-recordings-pane.tsx](../../apps/electron/src/shell/diagnostics-recordings-pane.tsx), and [diagnostics-recordings.css](../../apps/electron/src/shell/diagnostics-recordings.css) using `@ui-sdk/react` primitives and theme tokens only (`0` `--warning` or `--tint-warning` tokens).
  - Supports cursor-paginated run listing, run summary inspection (omitted groups, clock discontinuities, sequence gaps, recovery flags), batch JSON export (page cursor navigation, clipboard copy, file download), comparable run comparison (`DiagnosticRunId` validation + conflict/mismatch handling), and `128 KiB` `IncomingRecordingBatch` JSON ingest & dry-run validation.
  - Emits `I27 exportRecording` and `I27 compareRecordings` in [diagnostics-interactions.ts](../../apps/electron/src/shell/diagnostics-interactions.ts) with `useLayoutEffect` post-commit layout measurement (`root?.getBoundingClientRect()` via `commitLayoutReceipts`), monotonic per-channel generation/abort fencing, and unmount/blocked superseding.
- **Surface Coverage & Producer Census:**
  - Marked `(profiler.ingest, electron)`, `(profiler.runs, electron)`, `(profiler.show, electron)`, `(profiler.export, electron)`, and `(profiler.compare, electron)` as `covered` (`ui`) in [harness/fixtures/surface-coverage/matrix.tsv](../../harness/fixtures/surface-coverage/matrix.tsv), lowering `pinnedGapsBySurface.electron` from `8` to `3` in [harness/test/surface-coverage.test.ts](../../harness/test/surface-coverage.test.ts).
  - Claimed `I27 exportRecording` and `I27 compareRecordings` (`pair`) in [harness/fixtures/interaction-producers/census.tsv](../../harness/fixtures/interaction-producers/census.tsv), lowering `pinnedGaps` from `87` to `85` in [harness/test/interaction-producers.test.ts](../../harness/test/interaction-producers.test.ts).
  - Zero diff in `packages/**`, `apps/server/**`, `apps/cli/**`, `apps/electron/src/session/session.ts`, `apps/electron/src/tasks/**`, and `harness/fixtures/surface-coverage/internal-callers.tsv`.

## Files & Line Counts

- `apps/electron/src/session/session-profiler.ts`: `400` lines (`< 600`)
- `apps/electron/src/session/session-bridges.ts`: `182` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-interactions.ts`: `84` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-format.ts`: `117` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-view.tsx`: `379` lines (`< 600`)
- `apps/electron/src/shell/workspace-settings.tsx`: `61` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-recordings-state.ts`: `592` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-recordings-panels.tsx`: `358` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-recordings-pane.tsx`: `393` lines (`< 600`)
- `apps/electron/src/shell/diagnostics-recordings.css`: `106` lines (`< 600`)
- `apps/electron/src/session/session.ts`: `581` lines (untouched)
- Tests & harness: `apps/electron/test/session-profiler.test.ts`, `apps/electron/src/shell/diagnostics-recordings.test.tsx`, `harness/fixtures/surface-coverage/matrix.tsv`, `harness/test/surface-coverage.test.ts`, `harness/fixtures/interaction-producers/census.tsv`, `harness/test/interaction-producers.test.ts`

## Verification & Mutation Checks (Strictly Lease-Free / Zero-Compile)

- Isolated Vitest mutants (`M1`..`M12`, SHA-256 restore verified on every target): **12/12 killed**
  - `M1`: Drop `now.accessVersion === version` fence (`session-profiler.ts`) -> killed (`test/session-profiler.test.ts`, `exit=1`)
  - `M2`: Drop post-catch `isCurrent()` stale-scope guard (`session-profiler.ts`) -> killed (`test/session-profiler.test.ts`, `exit=1`)
  - `M3`: Force `403` to always return `owner_required` instead of detecting `direct_loopback_required` (`session-profiler.ts`) -> killed (`test/session-profiler.test.ts`, `exit=1`)
  - `M4`: Drop `recovery` field on `409` `RecordingConflict` (`session-profiler.ts`) -> killed (`test/session-profiler.test.ts`, `exit=1`)
  - `M5`: Disable `ClientFailure("request_too_large")` handling on `413` (`session-profiler.ts`) -> killed (`test/session-profiler.test.ts`, `exit=1`)
  - `M6`: Drop `dry_run: "true"` query param on `ingestProfilerBatch` (`session-profiler.ts`) -> killed (`test/session-profiler.test.ts`, `exit=1`)
  - `M7`: Disable `128 KiB` byte-limit check in `parseIncomingBatchJson` (`diagnostics-recordings-state.ts`) -> killed (`src/shell/diagnostics-recordings.test.tsx`, `exit=1`)
  - `M8`: Drop `pendingReceipts.push` on completed `exportRun` (`diagnostics-recordings-state.ts`) -> killed (`src/shell/diagnostics-recordings.test.tsx`, `exit=1`)
  - `M9`: Omit `supersedeCompare()` before overlapping `compareRuns` (`diagnostics-recordings-state.ts`) -> killed (`src/shell/diagnostics-recordings.test.tsx`, `exit=1`)
  - `M10`: Omit `supersedeReceipts()` in `abortAll()` on `dispose()` (`diagnostics-recordings-state.ts`) -> killed (`src/shell/diagnostics-recordings.test.tsx`, `exit=1`)
  - `M11`: Omit `root?.getBoundingClientRect()` in `commitLayoutReceipts` (`diagnostics-interactions.ts`) -> killed (`src/shell/diagnostics-recordings.test.tsx`, `exit=1`)
  - `M12`: Omit `<ComparePanel>` rendering in `RecordingsPane` (`diagnostics-recordings-pane.tsx`) -> killed (`src/shell/diagnostics-recordings.test.tsx`, `exit=1`)

Post-commit checks run on `HEAD` (`surfaces/p2-1652f2ba-electron-profiler-ui`):
- `pnpm exec biome check .`
- `bun scripts/check-structure.ts`
- `pnpm typecheck`
- `pnpm --filter @todo/client-core test`
- `pnpm --filter @todo/electron test`
- `pnpm test:port-free`
