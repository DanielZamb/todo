# M7-5 Part A: Release Packaging, Symlink Sibling Lookup & Compiled CLI Lifecycle Verification

Task `P2 65e808ad`, PLATFORM Worker 1, branch `platform/m7-5-packaging` (from `main` `6a6db4388d3b16bd9d9040d2bea1aef81f03cefa`).
Approved architecture and scope: `decision:L3-2026-11-24-m75-packaging-q1-q5` (**Option A** across `Q1..Q5`) plus cross-line authorization for CLI sibling lookup (`apps/cli/src/{server-host.ts,command-context.ts}`).
All LaunchAgent tests executed against a fake `launchctl` alone on `PATH` and scratch `HOME` directories under the Darwin user temp folder (`0` contact with real `~/.todo`, `~/.todo-cli`, `~/Library/LaunchAgents`, real `launchctl`, port `4310`, or PID `605`).

## Commits on `platform/m7-5-packaging`

| Commit | Summary |
| --- | --- |
| `fced82d53903d20e90fbe6f3831ae60a5c986e8a` | Step 2: release packaging CLI & helpers (`scripts/package-release*.ts`, `scripts/compile.ts`, root `package.json`), symlink sibling resolution (`packages/store`, `apps/cli`), unit tests, and `apps/server/test/packaged-cli-lifecycle.test.ts` registered in `scripts/packaged/tests.json` |
| `3c2c2935a4f197e7aae1963fe46783434a703425` | Step 3a: bump timeouts (`spawnSync` `50_000 ms`, `it` `60_000 ms`) and align `todo server install` fake `launchctl` call trace in `apps/server/test/packaged-cli-lifecycle.test.ts` |
| `5e11f16c4ded34e0d19eb7905466468ad9745ca3` | Step 3b: fix Bun `os.userInfo().homedir` following `$HOME` by resolving macOS account home via `/usr/bin/dscacheutil` in `apps/cli/src/managed-server-ports.ts` (`resolveAccountHome`) and add regression tests |

## Delivered Behavior (`Q1..Q5`)

1. **Release Bundle Script (`package:release`):**
   - Root script `"package:release": "bun scripts/package-release.ts"` in `package.json`, backed by `scripts/package-release.ts` and `scripts/package-release-lib.ts` (`dist/` remains git-ignored in `.gitignore`).
   - `scripts/compile.ts` validates explicit `TODO_BUILD_ID` against `^(?:[0-9a-f]{8,64}|dev)$` and removes regular `.*.bun-build` temporary files via `cleanBunBuildTemporaries` in a `finally` block (never following symlinks, never recursive).
   - Default bundle layout: `dist/release/todo-darwin-<arch>/` containing `bin/todo` (`0755`), `bin/todo-server` (`0755`), `bin/libtodo-sqlite3.dylib` (`0644`), `manifest.json` (`0644`), and `SHA256SUMS` (`0644`). Supports `--out <dir>`, `--tarball [path]`, `--allow-dirty`, `--build-id <id>`, `--sign <identity>`, and `--skip-verify`.
   - Fails closed on a dirty git working tree unless `--allow-dirty` is supplied; embeds one validated `TODO_BUILD_ID` into both `todo` and `todo-server` while preserving existing `--version` formats (`parseServerVersion`).
2. **Mach-O & `codesign` Verification (`Q3`):**
   - Verifies `/usr/bin/otool -L` on `libtodo-sqlite3.dylib` (`@loader_path/libtodo-sqlite3.dylib` install ID and Apple system libraries under `/usr/lib/` or `/System/Library/` only) and on `todo` / `todo-server` (Apple system libraries only; rejects Homebrew or machine-specific paths).
   - Runs `/usr/bin/codesign --verify --strict` on Bun linker-signed outputs without blindly `--force`-resigning unless `--sign <identity>` is explicitly passed; always re-verifies `--version` on both `todo` and symlinked `todo` after any `codesign` step so Bun's embedded `__BUN` payload stays intact.
3. **Symlink Sibling Lookup (`Q4`):**
   - Exported `resolveExecutableDir(execPath)` (`dirname(realpathSync(execPath))` with `dirname(execPath)` fallback) and `engineSidecarPath(execPath)` in `packages/store/src/sqlite/engine.ts` (re-exported from `packages/store/src/index.ts`) and `resolveSiblingServer(execPath)` in `apps/cli/src/server-host.ts` (used by both `siblingServer` and `apps/cli/src/command-context.ts`).
4. **Bun Account-Home Lookup Fix (`apps/cli/src/managed-server-ports.ts`):**
   - Compiled Step 3 E2E runs revealed that under Bun `1.4.4`, `node:os` `userInfo().homedir` returns `process.env.HOME` rather than the OS passwd record (unlike Node), causing `refuseRealHome` to reject scratch-`HOME` invocations of compiled `todo server ...`.
   - Added `resolveAccountHome()` using `/usr/bin/dscacheutil -q user -a uid <uid>` on darwin (keeping `/usr/bin/dscl` untouched for `reset-passphrase-bypass.test.ts` and passing inside `scripts/packaged/isolation.sb` under `sandbox-exec`).
5. **Preserved Safety Guards & Deferrals (`Q1`, `Q5`):**
   - `0` edits to `apps/electron/` and `0` new npm dependencies.
   - `managedServerCutover = false` (`packages/client-core/src/managed-server/guards.ts`) and `~/Library/Logs/<label>/` (`apps/server/src/lifecycle/service.ts`) preserved untouched.
   - Compiled `apps/server/test/packaged-cli-lifecycle.test.ts` registered in `scripts/packaged/tests.json` as `server-packaged-cli-lifecycle` (`mode: "outer"`).
   - **Deferred to M7-5 Part B:** `apps/electron/` `.app` bundle, `.dmg` creation, and Apple signing/notarization remain scoped to Part B.

## Compiled Verification Results (Step 3 on `5e11f16c4ded34e0d19eb7905466468ad9745ca3`)

### 1. Dirty-Tree Refusal & `pnpm run package:release -- --tarball`

- **Dirty-tree refusal (pre-commit check on uncommitted Step 3 edit):** `pnpm run package:release` exited `1` with zero compiles and printed `Error: Refusing to package a dirty git working tree; commit or stash changes, or pass --allow-dirty.`
- **Clean-tree release build (`pnpm run package:release -- --tarball`):** exited `0` on `5e11f16c4ded34e0d19eb7905466468ad9745ca3`, contract `1dd4e89fdbdf48d63c326a53595c33335cf73fe63d5ef036244b21f479c2dd3c`, SQLite `3.54.1` (`555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`), `dirty: false`, `signedIdentity: null`, `0` remaining `.*.bun-build` files:
  - `bin/libtodo-sqlite3.dylib`: `1,168,424` bytes, mode `0644`, sha256 `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
  - `bin/todo`: `90,860,642` bytes, mode `0755`, sha256 `8c366f54c7f40e17cef02ca30b117ad80ce847a64e5a284e7d1027630cbaae04`
  - `bin/todo-server`: `94,592,354` bytes, mode `0755`, sha256 `afd666f7517c6a4066e93ccdf79c3ab12312b8d087f51c6c64e56a188c50fb26`
  - `manifest.json`: `996` bytes, mode `0644`, sha256 `5a367756699d3b0bb5dcf72c0c5a44fbfcea1ad15901774dec32b672a86b8396`
  - `SHA256SUMS`: `329` bytes, `/usr/bin/shasum -a 256 -c SHA256SUMS` exited `0` (`4/4` `OK`)
  - `todo-darwin-arm64.tar.gz`: `83,277,453` bytes, sha256 `451d64068c91be8281ce5028f972c105afa8589339a1986c5beccd354dc7cdea`, `/usr/bin/tar -tzf` verified `7` entries (`todo-darwin-arm64/{,bin/{,libtodo-sqlite3.dylib,todo,todo-server},manifest.json,SHA256SUMS}`)
- **`otool -L` linkage:** `libtodo-sqlite3.dylib` reported `@loader_path/libtodo-sqlite3.dylib` + `/usr/lib/libSystem.B.dylib`; `todo` and `todo-server` linked solely against `/usr/lib/{libicucore.A,libresolv.9,libc++.1,libSystem.B}.dylib`.
- **`/usr/bin/codesign --verify --strict --verbose=2`:** all 3 Mach-O artifacts reported `valid on disk` and `satisfies its Designated Requirement`.
- Release build artifacts under `dist/` were cleanly deleted after verification (`dist/` remains untracked and git-ignored).

### 2. Compiled E2E & Outer Sandbox Parity Runs (`0` Skips)

Executed against the freshly built `5e11f16c` release binaries (`TODO_CLI_TEST_BINARY` + `TODO_HTTP_TEST_SERVER`):

| Suite | Mode | Passed | Failed | Skipped | Duration |
| --- | --- | --- | --- | --- | --- |
| `apps/server/test/packaged-cli-lifecycle.test.ts` | Direct | `2` | `0` | `0` | `22.01s` |
| `apps/server/test/packaged-server-cli.test.ts` | Direct | `2` | `0` | `0` | `6.60s` |
| `apps/server/test/packaged-server-lifecycle.test.ts` | Direct | `5` | `0` | `0` | `21.16s` |
| `apps/server/test/packaged-cli-lifecycle.test.ts` | `/usr/bin/sandbox-exec` (`scripts/packaged/isolation.sb`) | `2` | `0` | `0` | `14.34s` |
| `apps/cli/test/read-only-home.test.ts` | Direct | `32` | `0` | `0` | `6.75s` |

### 3. Free Mutants (Step 2, Isolated Detached Worktree `.scratch/m75/mutants-step2.json`)

`10/10` rule-removal mutants (`M1..M10`) killed across `scripts/package-release-lib.ts` (`M1..M6`), `scripts/compile.ts` (`M7`), `packages/store/src/sqlite/engine.ts` (`M8`), `apps/cli/src/server-host.ts` (`M9`), and `apps/cli/src/command-context.ts` (`M10`).
