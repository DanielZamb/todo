# M7-5 Part B — Electron macOS Packaging, Signing Assets, and Port Alignment

Status: **Implemented & Port-Free Verified** on branch `surfaces/wave5-m75-part-b-electron-packaging` (base `6eb66c3827aa89522afda1b6a7850619764d8927`, strict 9-file fence).

## Locked Design Alignment (`Q1`–`Q5`)

1. **`Q1` (`userData` pre-cutover isolation):**
   - Packaged `Contents/Resources/app/package.json` sets `"name": "Todo-Next"` (`ELECTRON_USERDATA_NAME`) alongside `"productName": "Todo"` so macOS packaged runs store Electron `userData` under `~/Library/Application Support/Todo-Next` instead of candidate 15's protected `~/Library/Application Support/Todo` until `M8-6`.
2. **`Q2` (Executable & non-deep codesign):**
   - Retains upstream `Contents/MacOS/Electron` and sets `CFBundleExecutable: "Electron"`, `CFBundleName: "Todo"`, `CFBundleDisplayName: "Todo"`, `CFBundleIdentifier: "com.todo.desktop"`.
   - Signs ONLY the top-level `Todo.app` bundle via `buildAppCodesignArgs` (explicitly omitting `--deep`) so nested Helper `.app` bundles and `Contents/Resources/bin/{todo-server,todo}` Bun Mach-O `__BUN` sections remain intact.
3. **`Q3` (Checked-in icon & entitlements):**
   - Ships offline-generated `apps/electron/packaging/Todo.icns` (`107,539` bytes via `/usr/bin/iconutil -c icns`, zero network/npm deps) and `apps/electron/packaging/entitlements.mac.plist` (`com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory`).
4. **`Q4` (Offline Electron input):**
   - Supports `--electron-app <path>`, `--electron-zip <path>` (unpacked via `/usr/bin/ditto -xk`), `ELECTRON_APP_PATH`, or existing local `apps/electron/node_modules/electron/dist/Electron.app`. Fails closed with offline guidance if missing; never downloads.
5. **`Q5` (`managedServerCutover` & `resolveAccountHome`):**
   - Preserves `managedServerCutover = false` until `M8-6`.
   - Ports `resolveAccountHome()` (`/usr/bin/dscacheutil -q user -a uid <uid>` on darwin with `userInfo().homedir` fallback) into `apps/electron/desktop/managed-server-ports.ts` so Bun packaged scratch-`HOME` runs keep `realHome()` distinct from startup `HOME`.

## Usage (Offline macOS Packaging)

```bash
pnpm run package:desktop -- --electron-app /path/to/Electron.app --release-dir dist/release/todo-darwin-arm64 --dmg
```

- Omit `--release-dir` to run Part A `packageRelease` automatically before staging `Todo.app`.
- Pass `--electron-zip /path/to/electron-v44.9.3-darwin-arm64.zip` to extract offline via `/usr/bin/ditto -xk`.

## Files & Line Counts

- `scripts/package-electron-lib.ts` (`491` L) — pure Electron `.app`/`.dmg` CLI parser, runtime resolver, manifest/plist/LaunchAgent/codesign builders, and `verifyDesktopBundleLayout`
- `scripts/package-electron.ts` (`397` L) — macOS offline packaging entrypoint (`pnpm run package:desktop`)
- `package.json` — adds `"package:desktop": "bun scripts/package-electron.ts"`
- `apps/electron/packaging/Todo.icns` (`107,539` B) & `apps/electron/packaging/entitlements.mac.plist` (`/usr/bin/plutil -lint` OK)
- `apps/electron/desktop/managed-server-ports.ts` (`187` L) — `resolveAccountHome()` wired to `realHome`
- `apps/electron/test/package-electron.test.ts` & `apps/electron/test/managed-server-ipc.test.ts` — port-free packaging & Bun startup-`HOME` `realHome()` regression coverage

## Port-Free Verification & Mutants

- **10/10 single-fault mutants (`M1`–`M10`) killed** against `package-electron.test.ts` + `managed-server-ipc.test.ts`:
  `M1` `Todo-Next` constant (`Q1`), `M2` `--deep` prohibition (`Q2`), `M3` `CFBundleExecutable: "Electron"` (`Q2`), `M4` offline runtime fail-closed (`Q4`), `M5` `--electron-app`/`--electron-zip` mutual exclusion (`Q4`), `M6` forbidden LaunchAgent port `14310`, `M7` `.bun-build` leftover check, `M8` `Todo.icns` `"icns"` header (`Q3`), `M9` `verifyDesktopBundleLayout` `Todo-Next` check (`Q1`), `M10` Bun startup-`HOME` `resolveAccountHome()` wiring (`Q5`).

## Wave 5 Live Offline Packaging Verification

Verified on `surfaces/wave5-staging` at `a8bfecbb` (`verifySignedBundle` `/usr/bin/otool -L` stdout inspection fix in `scripts/package-electron.ts`):

- **Unit Suites:** `pnpm --filter @todo/electron exec vitest run test/package-electron.test.ts test/managed-server-ipc.test.ts` passed (`11/11` tests).
- **Offline Build & DMG:** `pnpm run package:release` followed by `pnpm run package:desktop -- --release-dir ... --electron-app ... --out ... --dmg --allow-dirty` exited `0`:
  - `/usr/bin/plutil -lint .../Todo.app/Contents/Info.plist`: `OK`
  - `Contents/Resources/app/package.json`: `"name": "Todo-Next"`, `"productName": "Todo"`, `"todoBuildId": "a8bfecbba507db64cc185af49f6375eed33fa47e"`
  - `Contents/Resources/bin/todo-server --version`: `todo-server build=a8bfecbba507db64cc185af49f6375eed33fa47e contract=1dd4e89fdbdf48d63c326a53595c33335cf73fe63d5ef036244b21f479c2dd3c`
  - `/usr/bin/otool -L .../todo-server`: system libraries only (`/usr/lib/{libicucore.A.dylib,libresolv.9.dylib,libc++.1.dylib,libSystem.B.dylib}`)
  - `/usr/bin/codesign --verify --strict --verbose=2 .../Todo.app`: `valid on disk`, `satisfies its Designated Requirement`
  - `/usr/bin/hdiutil verify .../desktop.dmg`: `VALID`
  - `Contents/Resources/launchagent/com.todo.server.plist.template`: `__HOME__`-tokenized paths and `TODO_PORT=4311`
  - **Verified SHA-256 Digests:** `desktop.dmg` (`a2fe6f22b61ebaa97b90075a794881530e73dfee96f12ddeb9026f3222bf4a8c`), `todo-server` (`a41b4f738c3caaa110c86878feb8a7d7c343bb23e910676d191cc3595f2e096b`), `todo` (`4a44f73479711f894c50f6686af96f73278146b4471a4a452ddc2123acb1b812`).
