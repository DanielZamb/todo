# Native windows, Tray, Settings, and Menus

Native windows, Tray, Settings, and Menus cover the standalone `Settings — Todo` window (`Cmd+,`), `Diagnostics & Profiler — Todo` window (`Cmd+Shift+D`), Menu Bar Tray Quick add composer (`Quick add — Todo`), application menus, and `M8-5` macOS native integrations.

## Sub-features

- `settings-window` opens standalone `Settings — Todo` (`#settings`), manages General/Server/Snapshots/Tokens/Appearance sections, persists bounds, and syncs appearance & sign-out across windows.
- `diagnostics-window` opens standalone `Diagnostics & Profiler — Todo` (`#diagnostics`), switches telemetry/operations/recordings tabs, and dry-run validates recording ingests.
- `tray-composer` installs the macOS Menu Bar Tray (`+`, tooltip `Todo quick add`), parses Quick add tasks while the main window stays hidden, and hands off created Tasks or sign-in requests.
- `app-menus-lifecycle` wires `Todo` (`Settings…`, `Quick add`, `Show Todo`, `Quit`), `File`, `Edit`, `View` (`Compact mode` `Cmd+Shift+M`, `Toggle appearance` `Cmd+Shift+L`, zoom/reload), and `Window` menus plus close-to-hide and Dock `activate`.
- `native-os-bridges` provides encrypted `safeStorage` credentials, W3C clipboard read/write, multi-file native chooser, Finder snapshot reveal, and `Notification` reminder banners (`M8-5`).

## How to get to it (user POV)

- Choose `Todo > Settings…` (`Cmd+,`) or click `Settings` in the app shell.
- Choose `Window > Diagnostics` (`Cmd+Shift+D`) or click `Open Diagnostics` inside Settings.
- Click the macOS Menu Bar `+` tray icon or choose `Todo > Quick add` (`Cmd+Shift+N`).
- Choose `View > Compact mode` (`Cmd+Shift+M`), `View > Toggle appearance` (`Cmd+Shift+L`), or `Todo > Show Todo`.

## Driving it with verify-electron

Preconditions:

- Sandboxed CDP verification runs cover renderer views, `#diagnostics` window, IPC bridges, and in-memory scratch state.
- Full stock macOS checks (`safeStorage`, Keychain, `Tray`, `Menu`, `Notification`, Finder, Obsidian) run in the dedicated macOS test account per `docs/units/M8-5-checklist.md` (never `--scratch`).

- **Open Diagnostics window via IPC/UI.** In Settings, click `Open Diagnostics`, switch CDP target to `#diagnostics`, assert `main` `Diagnostics & Profiler`, `tablist` `Diagnostics sections`, `Rolling latency telemetry`, click tab `Operations & Streams`, click tab `Recordings`, and verify `Validate (dry run)`.
- **Verify Access Token reveal masking.** In Settings -> Access Tokens, issue a synthetic token, assert `[assert-no-secret-leak]` confirms `tok_` is masked before clicking `Reveal token`, copy/dismiss, then revoke the token.
- **Verify Snapshots UI and Finder reveal guard.** In Settings -> Snapshots, create a Snapshot, open `Restore…` (`alertdialog` `Restore database from Snapshot?`), verify `Restore task count impact` table, cancel cleanly, and check `Prune…` dialog settlement.
- **Verify standalone Settings & Tray renderers.** Exercise `apps/electron/test/{settings-window,tray-composer,desktop-native-wave7,desktop-wave7-glue}.test.ts` (and `docs/units/M8-5-checklist.md` sections 1–3 on stock macOS) for standalone bounds, tray anchor clamping, and cross-window appearance sync.

## Gotchas

- In `--scratch` runs (`apps/electron/desktop/main.ts`), `Menu.setApplicationMenu(null)` is enforced, Tray creation is disabled by default (`allowInScratch: false`), and `memoryCredentials()` replaces `safeStorage` so Keychain prompts never fire (`keychain-watch: clean`).
- Never launch the stock un-sandboxed app inside automated agent runs against personal `HOME` or port `4310`/`14310`; always isolate `HOME`/`TODO_DB` in the separate `M8-5` macOS test account.
- Check `Cmd+Shift+L` shortcut scoping between main window `Toggle appearance` and Diagnostics `live-pause` during `M8-5` hands-on verification.
