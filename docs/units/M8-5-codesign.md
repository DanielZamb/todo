# M8-5 Inside-Out Electron Codesign Fix (`decision:L3-2026-12-10-m85-inside-out-codesign`)

**Base Commit (`origin/main` / `line/surfaces`):** `bdee7f2617f367fe50d8cff45c62ae707c7eb3fc`  
**Offer Branch:** `surfaces/offer-m85-codesign`  
**Boundary:** SURFACES packaging & packaging unit tests/docs only (`scripts/package-electron-codesign.ts`, `scripts/package-electron.ts`, `apps/electron/test/package-electron-codesign.test.ts`, `docs/units/M8-5-codesign.md`). Zero edits to `packages/**`, `apps/server/**`, `harness/ledger/**`, `apps/electron/{src,desktop}/**`, or `scripts/package-electron-lib.ts`.

---

## 1. Root Cause & Fix

The signed M8-5 `Todo.app` (`origin/main@bdee7f26`) crashed in `dyld` (`SIGABRT`) because `scripts/package-electron.ts` (`--sign <identity>`) signed `Contents/Resources/bin/*` and the outer `Todo.app` wrapper (`--options runtime`) while leaving `Contents/Frameworks/*` ad-hoc (`TeamIdentifier=not set`), triggering macOS Hardened Runtime Library Validation (`mapping process and mapped file (non-platform) have different Team IDs`).

### Implemented Solution
1. **Selective 4-Tier Inside-Out Signing ([scripts/package-electron-codesign.ts](../../scripts/package-electron-codesign.ts)):**
   - Walks only `Contents/Frameworks/` via `lstatSync` and skips all symlinks (`Versions/Current` and top-level framework aliases) and non-signable resources while excluding `Contents/Resources/bin/*` (`__BUN` payloads intact) and never passing `--deep`.
   - When `--sign <identity>` is passed, runs `/usr/bin/codesign` sequentially in strict inside-out order:
     1. Inner Mach-O binaries & `.dylib`s (`app_shim_loader`, `chrome_crashpad_handler`, `libffmpeg.dylib`, `libvk_swiftshader.dylib`, `ShipIt`) with `--force --options runtime --sign <identity>`.
     2. Nested frameworks (`Mantle.framework`, `ReactiveObjC.framework`, `Squirrel.framework`, then `Electron Framework.framework` last) with `--force --options runtime --sign <identity>`.
     3. Helper apps (`Electron Helper (GPU).app`, `Electron Helper (Plugin).app`, `Electron Helper (Renderer).app`, `Electron Helper.app`) with `--force --options runtime --entitlements <entitlements.mac.plist> --sign <identity>`.
     4. Outer `Todo.app` last with `--force --options runtime --entitlements <entitlements.mac.plist> --sign <identity>`.
   - Preserves offline ad-hoc signing (`--force --sign - <appPath>`) when `--sign` is omitted.

2. **`verifySignedBundle` Upgrade ([scripts/package-electron.ts](../../scripts/package-electron.ts)):**
   - Retains existing `otool -L`, binary/wrapper `codesign --verify`, and `cli`/`server --version` checks.
   - When `--sign <identity>` is active, adds `/usr/bin/codesign --verify --deep --strict --verbose=2 <appPath>` and asserts matching non-empty `TeamIdentifier` on `Todo.app` and `Contents/Frameworks/Electron Framework.framework` using combined stdout+stderr capture (`spawnSync`, since `codesign -dvv` emits `TeamIdentifier=` on `stderr`).

---

## 2. Pre-Commit Verification & Mutant Proofs

- **Targeted Vitest (Bun):** `bun --no-install --bun apps/electron/node_modules/vitest/vitest.mjs run --root apps/electron --maxWorkers=1 test/package-electron-codesign.test.ts test/package-electron.test.ts` -> **2 files passed, 12/12 tests passed** (synthetic 14-step inside-out ordering, real vendored `Electron.app` discovery, symlink & `bin/*` exclusion, ad-hoc & missing-entitlements fail-closed guards, `TeamIdentifier` parity/mismatch checks, zero hardcoded identities/paths).
- **Mutant Proofs (`apps/electron/test/package-electron-codesign.test.ts`):**
  1. Switched `lstatSync` -> `statSync` in `discoverFrameworkCodesignTargets` (following symlinks): **RED (`2 failed | 3 passed (5)`)** -> restored -> **GREEN (`5/5`)**.
  2. Disabled `appTeam !== frameworkTeam` mismatch guard in `assertTeamIdentifierParity`: **RED (`1 failed | 4 passed (5)`)** -> restored -> **GREEN (`5/5`)**.
- **Live Offline Ad-Hoc Packaging & 14-Step Apple `codesign` Proof (`$TMPDIR`, Xcode `SDKROOT`):**
  - `bun --no-install scripts/package-electron.ts --out <scratch> --allow-dirty` -> **exit `0`**, `/usr/bin/codesign --verify --strict --verbose=2` passed (`AD_HOC_SHALLOW_VERIFY_OK`).
  - Executed the exact 14-step inside-out plan (`identity: "-"`, `--options runtime` + entitlements on helpers/wrapper) via `/usr/bin/codesign` -> **exit `0` (`INSIDE_OUT_SIGN_STEPS_OK count=14`)**; `/usr/bin/codesign --verify --deep --strict --verbose=2 <scratch>/Todo.app` passed (`INSIDE_OUT_DEEP_VERIFY_OK`); `Contents/Resources/bin/todo --version` and `todo-server --version` exited **`0`** (`BUN_BINARIES_INTACT_OK`); cleaned up scratch cleanly (`SMOKE_REMOVED_OK`).
- **Host Toolchain Note:** On darwin `27.2.0` where CommandLineTools installs `MacOSX27.2.sdk` (`arm64e.x1-macos` `.tbd`) while `xcode-select` points to Xcode `26.5` (`tapi-2100.0.2.6`), setting `SDKROOT=/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk` aligns `clang`/`ld` with Xcode's SDK without modifying shared scripts.

---

## 3. §9 Self-Review & §13 Handoff Summary

- **`server-core-structure`:** **N/A** (zero files touched in `packages/**`, `apps/server/**`, or `harness/ledger/**`).
- **`post-implementation-review`:**
  - Every file respects `< 600` lines (`package-electron-codesign.ts` extracted to keep `package-electron-lib.ts` untouched at `571` lines; tests isolated in `package-electron-codesign.test.ts` rather than expanding `package-electron.test.ts`).
  - Zero hardcoded Apple signing identities, emails, Team IDs, or machine paths in any tracked file.
  - Ad-hoc offline packaging requires zero Keychain credentials.
- **§13 Handoff Summary:**
  - **Verification:** Targeted Vitest (`12/12`), 2 rule-removal mutants (both RED -> restored -> GREEN), live 14-step Apple `codesign` inside-out + `--verify --deep --strict --verbose=2` + Bun binary check PASS; full `pnpm check` and non-author Clean-Clone Gate #1 execute on the committed `surfaces/offer-m85-codesign` tree.
  - **Files changed (`4`):** `scripts/package-electron-codesign.ts`, `scripts/package-electron.ts`, `apps/electron/test/package-electron-codesign.test.ts`, `docs/units/M8-5-codesign.md`.
  - **Follow-ups:** L3 merges `surfaces/offer-m85-codesign`, runs Clean-Clone Gate #2 (passing Xcode `SDKROOT` on this host if CommandLineTools remains on `MacOSX27.2.sdk` vs Xcode `26.5`), and rebuilds the signed stock `Todo.app` (`--sign <identity>`) for the owner's M8-5 re-test.
