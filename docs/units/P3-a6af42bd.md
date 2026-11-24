# P3 a6af42bd (`rw-p3-job-followups-2`)

- **Original Parked Branch:** `platform/p3-a6af42bd-job-followups-2` @ `b7004a2ceba29927e74e0a46af260285bc5d2ea6` (off `main@01af4f8e87deeb450ff4223ffe2ebff5ddbdcdd4`)
- **Packaged Gating Branch:** `platform/offer-m6-8-and-followups` (merged via `c7c1b99`, tested on `cccdd478` / `ff4b5f31`)

## Changes (9 tracked files in `b7004a2c`; strictly within `packages/store` & `apps/server`)

- `packages/store/src/sqlite/paths.ts`: separated `!entry.isDirectory()` (plain `Error` -> `"internal"`) from existing-directory uid/mode `0o700` mismatch, attaching `{ cause: Object.assign(new Error("Directory permissions refused"), { code: "EACCES" }) }` when `entry.isDirectory()` fails owner/mode checks.
- `packages/store/src/sqlite/snapshot.ts`: attached `{ cause: error }` to the `AggregateError` thrown when `copyStagedSnapshot` cleanup fails.
- `packages/store/src/sqlite/owner-snapshot.ts`: attached `{ cause: error }` to the `AggregateError` thrown when `publishOwnerSnapshot` cleanup fails.
- `packages/store/test/credential-cleanup.test.ts`: port-free direct unit test of `pruneExpiredCredentials(store, () => exact)` & `nextCredentialExpiry` with `bun:sqlite` in-memory `credentials` + `op_log` tables (`vi.mock("../src/sqlite/store.ts")`), verifying exact-ms expiry, `ms - 1` no-op (`writersUsed === 0`), repeated pass no-op, and fractional ms expiry independently of `resolveAuthority`.
- `packages/store/test/credential-cleanup-runtime.test.ts`: added explicit cleanup-only assertions on `result.boundary` (`deleted: 2`, `rows: 1`, `writers: 1`, `after.short: "invalid_credential"`).
- `packages/store/test/snapshot-faults.test.ts`: port-free tests verifying `0o500` existing directory carries `cause.code === "EACCES"` (restoring `0o700` in `finally`), while `:memory:`, empty path, sidecar suffixes, and non-directory parent keep `cause === undefined`.
- `packages/store/test/snapshot-copy-fault.test.ts`: port-free tests verifying `AggregateError.cause === diskFull` on both `copyStagedSnapshot` and `publishOwnerSnapshot` cleanup failures.
- `apps/server/test/daily-snapshots.test.ts`: updated `result.failed` and `result.persistent` expectations from `"internal"` to `"storage"`.
- `apps/server/test/job-failure.test.ts`: added `AggregateError` cause vs bare-members classification test and real `dailySnapshots` against a `0o500` scratch `snapshots` directory (restoring `0o700` in `finally`) confirming Span metadata `{ operation: "snapshots", error: "storage" }` with no path/message leak.

## Lease-Free Verification (`b7004a2c`)

- `.scratch/a6af42bd/free-mutants.ts`: `6/6` killed (`M-A1..M-A6`, `rc=0`)
- `pnpm exec biome check --diagnostic-level=error .` & per-file `biome check`: `rc=0`
- `bun --no-install scripts/check-structure.ts`: `rc=0` (`9` workspaces, `harness`, `2425` tracked files)
- `pnpm typecheck`: `rc=0`
- `pnpm --filter @todo/contract openapi:check`: `rc=0`
- `@todo/store` port-free subset (`expiry`, `credential-cleanup`, `snapshot-faults`, `snapshot-copy-fault`): `4/4` files, `10/10` tests (`rc=0`)
- `@todo/server` port-free subset (`job`, `job-failure`): `2/2` files, `31/31` tests (`rc=0`)
- `@todo/client-core` vitest: `18/18` files, `213/213` tests (`rc=0`)
- `pnpm test:port-free`: `97/97` files, `1344/1344` tests (`rc=0`)
- `bun --no-install scripts/packaged/suite.ts check --root .`: `rc=0` (`71` files, `65` variables, `46` builds)
- Hygiene grep across changed files: `0` matches (`rc=1`)

## Post-Lift Packaged & Compiled Verification (`cccdd478` & `ff4b5f31`)

- **Targeted Subsets (`cccdd478` baseline via `.scratch/m68/subset-w2.ts`):**
  - `store-credential-cleanup-runtime` (`packages/store/test/credential-cleanup-runtime.test.ts`): `passed=1 failed=0 skipped=0 rc=0`.
  - `server-daily-snapshots` (`apps/server/test/daily-snapshots.test.ts`): `passed=1 failed=0 skipped=0 rc=0`.
  - `server-reminders-job` (`apps/server/test/reminders-job.test.ts`): `passed=1 failed=0 skipped=0 rc=0`.
- **Compiled Mutant (`M-O10` on `cccdd478`, `.scratch/m68/offer1-compiled-mutants.ts`):**
  - `M-O10` (`packages/store/src/authority/model.ts` return `false` from `isExpired`): **KILLED** in `store-credential-cleanup-runtime` (`0` passed, `1` failed, `rc=1`, `9199ms`).
- **Full Packaged Suite (`72/72` files on `ff4b5f31df3b2d1c472cbd1e20a340435a47abb1`):**
  - `packaged: store-credential-cleanup-runtime passed=1 failed=0 skipped=0 rc=0`
  - `packaged: server-daily-snapshots passed=1 failed=0 skipped=0 rc=0`
  - `packaged: server-reminders-job passed=1 failed=0 skipped=0 rc=0`
  - `packaged: TOTAL passed=360 failed=0 skipped=0 bad-runs=0 files=72`, `census clean`, `PASS` (`rc=0`).
  - Built binaries SHA-256 (`ff4b5f31df3b2d1c472cbd1e20a340435a47abb1`):
    - `todo-server`: `d9e30be3aa98d02adfabab45598eff358a3b019a6f57e7a3ad9b7f09858e8536`
    - `todo`: `3e5930863afe116af58881623611b0019bf5b3c072700065984471489abb3715`
    - `libtodo-sqlite3.dylib`: `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
- **Clean-clone gate:** Clean-clone gate: L2 (`scripts/gate-clean-clone.sh`). Not run by this worker.
