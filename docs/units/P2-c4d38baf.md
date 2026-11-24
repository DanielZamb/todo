# P2 c4d38baf (`rw-p2-lifecycle-not-ours`)

- **Original Parked Branch:** `platform/p2-c4d38baf-lifecycle-not-ours` @ `487f4377f1a04528aac11f0c1b1915926d72f904` (off `main@01af4f8e87deeb450ff4223ffe2ebff5ddbdcdd4`)
- **Packaged Gating Branch:** `platform/offer-m6-8-and-followups` (merged via `49f0f5b`, tested on `cccdd478` / `ff4b5f31`)
- **SURFACES Sign-off:** Approved (`2026-11-24 05:51:12 -0500`) across `packages/contract/src/{ports,index,lifecycle}.ts` (zero OpenAPI / `CONTRACT_ID` diff, zero conflict with `P1 6994253f`).

## Changes (12 tracked files in `487f4377`)

- `packages/contract/src/ports.ts`, `packages/contract/src/index.ts`, `packages/contract/src/lifecycle.ts`: shared `reservedPorts = [4310, 14310] as const` (`ReservedPort`), `ManagedServerRefusalReason`, `ManagedServerRefusal`, and `ManagedServerOutput`.
- `apps/server/src/config.ts`, `apps/server/src/lifecycle/{failure,service,status}.ts`, `apps/server/src/main.ts`: typed stdout ownership refusals (`"port_in_use"`, `"foreign_server"`, `"not_ours"`) on lifecycle/listen refusals without mutating foreign or non-managed servers.
- `packages/contract/test/lifecycle.test.ts`, `apps/server/test/config.test.ts`, `apps/server/test/lifecycle-run.test.ts`, `apps/server/test/packaged-server-lifecycle.test.ts`: port-free and packaged coverage for `reservedPorts`, refusal decoding, config validation, and foreign-server ownership checks.

## Lease-Free Verification (`487f4377`)

- `.scratch/c4d38baf/free-mutants.ts`: `11/11` killed (`rc=0`)
- `pnpm exec biome check .`: `rc=0`
- `bun --no-install scripts/check-structure.ts`: `rc=0` (`2425` tracked files)
- `pnpm typecheck`: `rc=0`
- `pnpm --filter @todo/contract openapi:check`: `rc=0` (`0` diff lines on `openapi.json` / `contract-id.ts`)
- `@todo/contract` vitest: `2/2` files, `22/22` tests (`rc=0`)
- `@todo/server` vitest: `4/4` files, `15/15` tests (`rc=0`)
- `@todo/client-core` vitest: `18/18` files, `213/213` tests (`rc=0`)
- `pnpm test:port-free`: `97/97` files, `1344/1344` tests (`rc=0`)
- `bun --no-install scripts/packaged/suite.ts check --root .`: `rc=0` (`71` files, `65` variables, `46` builds)
- Hygiene grep across changed files: `0` matches (`rc=1`)

## Post-Lift Packaged & Compiled Verification (`cccdd478` & `ff4b5f31`)

- **Targeted Subset (`cccdd478` baseline via `.scratch/m68/subset-w2.ts`):**
  - `server-packaged-server-lifecycle` (`apps/server/test/packaged-server-lifecycle.test.ts`): `passed=5 failed=0 skipped=0 rc=0`.
- **Compiled Mutant (`M-O9` on `cccdd478`, `.scratch/m68/offer1-compiled-mutants.ts`):**
  - `M-O9` (`apps/server/src/lifecycle/failure.ts` return `null` from `lifecycleRefusalLine`): **KILLED** in `server-packaged-server-lifecycle` (`3` passed, `2` failed, `rc=1`, `22582ms`).
- **Full Packaged Suite (`72/72` files on `ff4b5f31df3b2d1c472cbd1e20a340435a47abb1`):**
  - `packaged: server-packaged-server-lifecycle passed=5 failed=0 skipped=0 rc=0`
  - `packaged: TOTAL passed=360 failed=0 skipped=0 bad-runs=0 files=72`, `census clean`, `PASS` (`rc=0`).
  - Built binaries SHA-256 (`ff4b5f31df3b2d1c472cbd1e20a340435a47abb1`):
    - `todo-server`: `d9e30be3aa98d02adfabab45598eff358a3b019a6f57e7a3ad9b7f09858e8536`
    - `todo`: `3e5930863afe116af58881623611b0019bf5b3c072700065984471489abb3715`
    - `libtodo-sqlite3.dylib`: `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
- **Clean-clone gate:** Clean-clone gate: L2 (`scripts/gate-clean-clone.sh`). Not run by this worker.
