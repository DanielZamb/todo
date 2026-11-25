---
name: verify-electron
description: "Verify the rewrite Todo Electron desktop app (apps/electron) via CDP pipe under §5 sandbox-exec and macOS Keychain watch in a scratch HOME. Use after changing apps/electron/src, apps/electron/desktop, packages/client-core, Electron IPC, views, or visual styling."
---

# Verify Electron

Verify the rewrite Electron desktop application (`apps/electron`) in a private scratch `HOME` under `$(getconf DARWIN_USER_TEMP_DIR)` with a non-showing `BrowserWindow` stub, §5 `sandbox-exec`, `openControlLease`, `withFinalKeychainWatch`, and CDP pipe driving (`chromiumPipe` / `chromiumWindow`). Read [the feature map](features/README.md) before selecting coverage.

## Launch

**Port `14310` Lease Warning:** `scripts/verify.ts` and all packaged Electron harness runners (`harness/scripts/electron/{m7-2/run.ts,m6-9/run.ts,m7-1-track3/live.ts,rewrite-task-history.ts}`) run the §5 isolation controls via `openControlLease`, which briefly binds loopback port `14310`. Hold an exclusive `PORT 14310` lease before launching any live Electron verification. Never run `scripts/verify.ts` without the lease, and never target port `4310` or real-home Todo folders.

1. Ensure Electron (`44.9.3`), compiled CLI/server/engine binaries, and `apps/electron/dist` (`desktop/main.cjs`, `desktop/preload.cjs`, `renderer/index.html`) are built in the workspace:
   ```sh
   sh scripts/disk-guard.sh && pnpm compile && pnpm --filter @todo/electron build
   ```
2. Run the sandboxed CDP verification driver (under the `PORT 14310` lease):
   ```sh
   bun --no-install .agents/skills/verify-electron/scripts/verify.ts \
     --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" \
     --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist" \
     --appearance light \
     --layout wide \
     --evidence-dir "$(git rev-parse --show-toplevel)/.scratch/evidence/verify-electron-$(date -u +%Y%m%dT%H%M%SZ)"
   ```
   - Launches `Electron --no-sandbox --disable-gpu --use-mock-keychain --remote-debugging-pipe <scratchAppDir> --scratch` inside `sandbox-exec`.
   - Wraps `BrowserWindow.prototype.show` via `non-showing.cjs` so windows stay off-screen while exercising full Chromium rendering and IPC.
   - Connects Electron exclusively to the owned scratch `todo-server` on `TODO_PORT=0` with `TODO_DB="$SCRATCH/home/t.db"` and in-memory credentials.
   - Arms `/usr/bin/log stream` (`withFinalKeychainWatch`) before Electron starts and voids the run if any Keychain / `SecurityAgent` notification matches an owned group.

## Doctor

`scripts/doctor.ts` is strictly read-only and lease-free (it passively checks whether port `14310` is free via `lsof` without binding or opening Electron):

```sh
bun --no-install .agents/skills/verify-electron/scripts/doctor.ts \
  --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" \
  --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist"
```

Pass `--offline-authoring` when checking source/toolchain prerequisites before installing Electron or compiling `dist/`, `--strict-digest` to enforce the pinned Electron binary SHA-256 (`113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c`), or `--json` for machine output. `doctor.ts` inspects:
- Repo root, `apps/electron/package.json` (`electron: 44.9.3`), and CDP/isolation harness modules
- Electron binary at `apps/electron/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron` (digest check)
- `apps/electron/dist/{desktop/main.cjs,desktop/preload.cjs,renderer/index.html}`
- Compiled `todo`, `todo-server`, `libtodo-sqlite3.dylib` in `--bin-dir`
- `/usr/bin/sandbox-exec`, `/usr/bin/log`, `/usr/sbin/lsof`, `/bin/ps`, `node` (`>= 22.12.0`), `bun` (`>= 1.4.4`)
- Passive `lsof` port `14310` free check and `TODO_PORT` / `TODO_PORT_TRAP` / `TODO_DB` hygiene

## Drive

Drive the rendered UI through CDP accessibility snapshots (`Accessibility.getFullAXTree` / `chromiumWindow` / `observeWindow`) and semantic handles from `harness/scripts/electron/m5-9/selectors.ts` (`getByRole`/ARIA name, `data-testid`, CSS regions). `scripts/verify.ts` executes this user journey:

1. **Sign in & Profile selection:** Assert heading `Sign in to Todo`, fill textbox `Passphrase`, click button `Sign in`, wait for heading `All tasks` (single-profile auto-selects).
2. **Appearance & Layout mode:** Apply `--appearance light|dark` via CDP `Emulation.setEmulatedMedia` (`prefers-color-scheme`) and Settings radio (`Light appearance` / `Dark appearance`), assert rendered theme matches `--appearance`, return to `All tasks`, and apply `--layout wide|compact` (if `compact`, click `Compact mode`, assert `.todo-shell[data-layout="compact"]`).
3. **Quick add & Editor inspection:** Click button `Quick add`, wait for region `Quick add`, fill textbox `Title` (`Verify Electron Task p1 #smoke`), click button `Add task`, wait for button `Open Verify Electron Task`, open it, verify `region` `Edit task`, visible Task ID (`.task-id-record code`), and `Version 1`.
4. **Layout & Visual Check:** Set `Emulation.setDeviceMetricsOverride` at `2×` Retina (`deviceScaleFactor: 2`), assert `document.documentElement.scrollWidth <= document.documentElement.clientWidth` (`0` horizontal overflow), and capture `2×` PNG screenshot.
5. **Telemetry & Server Readback:** Collect `window.m49.events` (`todo:diagnostic`), `listExpression`, `editorExpression`, AX elements, and cross-check Task persistence via `GET /profiles/<id>/tasks` (without recording any credential).

For comprehensive feature sweeps beyond the smoke drive, invoke the existing packaged harness runners under a `PORT 14310` lease (`m7-2/run.ts`, `m6-9/run.ts`, `m7-1-track3/live.ts`, `rewrite-task-history.ts`). Stock macOS native integration checks (`safeStorage`, Keychain, Finder Reveal, Obsidian `md.obsidian`, real `Notification`) remain tracked in `docs/units/M8-5-checklist.md`.

## Evidence

`scripts/verify.ts` writes durable artifacts into `--evidence-dir` (default `.scratch/evidence/verify-electron-<timestamp>/`):
- `doctor.json` — read-only prerequisite & binary digest report
- `electron-<layout>-<appearance>.png` — verified `2×` Retina PNG screenshot (`89504e470d0a1a0a` header)
- `telemetry.json` — `todo:diagnostic` interaction Spans, `listExpression`, `editorExpression`, viewport & overflow metrics, and HTTP readback summary (credentials omitted)
- `ax-tree.json` — non-ignored Chromium AX role/name elements snapshot
- `electron-main.jsonl` — main-process scratch events confirming `electron-main-controls`, `non-showing-window`, and `renderer-loaded`
- `keychain.raw.log` & `keychain.json` — raw `/usr/bin/log stream` capture and `withFinalKeychainWatch` verdict (`verdict: "clean"`)
- `summary.json` — overall status, owned PGIDs, ephemeral server port, leak scan (`0` secrets), and post-cleanup survival receipt

## Cleanup

Teardown runs in `withCleanup` / `withScratch` finalizers on completion or error:
- Closes CDP `chromiumPipe` and sends `close\n` / `SIGTERM` to Electron, then reaps via `stopGroup` for Electron, `todo-server`, and `/usr/bin/log stream` (only owned PGIDs, never by process name).
- Closes `openControlLease`, asserts `requireEmptyGroup` on all owned PGIDs, asserts `requireReleasedListener` on the ephemeral port, and verifies port `14310` has no listener.
- Verifies Keychain log watch `verdict === "clean"` and no `credential-*` file written to `user-data`.
- Deletes only `$(getconf DARWIN_USER_TEMP_DIR)/todo-verify-electron-*` and confirms all evidence artifacts in `--evidence-dir` survived before printing `PASS; evidence survived cleanup`.

## Helpers

| Helper | Purpose | Invocation |
| --- | --- | --- |
| `scripts/doctor.ts` | Lease-free prerequisite & digest check | `bun --no-install .agents/skills/verify-electron/scripts/doctor.ts [--bin-dir <dir>] [--dist-dir <dir>] [--offline-authoring] [--json]` |
| `scripts/verify.ts` | Sandboxed CDP pipe Electron drive (needs `PORT 14310` lease) | `bun --no-install .agents/skills/verify-electron/scripts/verify.ts [--appearance light\|dark] [--layout wide\|compact] [--evidence-dir <dir>]` |

Claude discovery link lives at `.claude/skills/verify-electron` (`../../.agents/skills/verify-electron`). Verify symlink resolution with `readlink .claude/skills/verify-electron && realpath .claude/skills/verify-electron`, and verify registration in a fresh Claude session. Use `/maintain-verification-skill` when selectors or flows change.
