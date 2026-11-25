# Electron verification map

This directory is the maintained source for verifying the user-facing behavior of the rewrite Electron desktop app (`apps/electron`). Read the index before driving the UI, then use the matching feature file as the recipe.

## Baseline preconditions

- Hold an exclusive `PORT 14310` lease before running `scripts/verify.ts` or any `harness/scripts/electron/` live suite.
- Build `apps/electron/dist` (`pnpm --filter @todo/electron build`) and compile `todo`, `todo-server`, and `libtodo-sqlite3.dylib` (`pnpm compile`).
- Run `bun --no-install .agents/skills/verify-electron/scripts/doctor.ts` and require exit `0`.
- Allocate a private scratch directory inside `$(getconf DARWIN_USER_TEMP_DIR)` with `TODO_DB="$SCRATCH/home/t.db"` and `TODO_PORT=0`.
- Launch Electron with `--no-sandbox --disable-gpu --use-mock-keychain --remote-debugging-pipe <scratchAppDir> --scratch` inside §5 `sandbox-exec`, backed by the non-showing `BrowserWindow` stub and `/usr/bin/log stream` Keychain watch.

## Driving conventions

- Drive UI elements through ARIA roles and accessible names (`Accessibility.getFullAXTree`) or explicit `data-testid` / semantic selectors from `harness/scripts/electron/m5-9/selectors.ts`.
- Never write credentials to `user-data` in scratch mode; verify `credential-*` files stay absent and Keychain log watch reports `verdict: "clean"`.
- Verify both Wide (`1100×750`) and Compact (`393×640` / `393×426`) layouts plus `light` and `dark` appearances where UI layout or styling changes.
- Verify horizontal overflow (`scrollWidth <= clientWidth`) and capture `2×` Retina PNG screenshots for visual changes.

## Proof and skip reporting

- UI proof combines AX tree assertions, `todo:diagnostic` interaction telemetry, `2×` Retina PNG captures, and server HTTP readback confirming persisted Version/state.
- Programmatic scratch runs do not replace real macOS Keychain/`safeStorage`/Obsidian/Finder/Notification checks; track real-OS checks in `docs/units/M8-5-checklist.md`.
- Leave all PNGs, JSON receipts, and Keychain logs in `--evidence-dir`; never delete evidence during scratch cleanup.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user UI/keyboard/menu entry point.
3. `Driving it with verify-electron` starts with `Preconditions:` and pairs each action with exact selectors/commands and observable state.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Task list, priority groups, and Task editor](./task-list-and-editor.md) covers planning views, Priority groups, Task ID copy, inline editing, OCC conflicts, and History/Revert.
- [Search, filters, and Quick add](./search-filters-and-quick-add.md) covers `Cmd+K` spotlight/search, typed filter chips, filter popover, and Quick add parsing.
- [Dependencies, drag-and-drop, and Graph stage](./dependencies-and-graph.md) covers Dependencies tab, picker, batch dependencies, drag linking, and interactive Mermaid/SVG Graph stage.
- [Series recurrence and Attachments](./series-and-attachments.md) covers Series creation/presets/skip/custom rules, Attachments upload/paste/links, and `md.obsidian`/Finder shell rules.
- [Native windows, Settings, Tray, and Menus](./native-windows-and-tray.md) covers standalone Settings window, Diagnostics & Profiler window, Menu Bar Tray Quick add composer, native menus, and `M8-5` real-OS boundaries.
