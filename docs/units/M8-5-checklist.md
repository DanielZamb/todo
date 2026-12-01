# M8-5 Owner Hands-On macOS Desktop Verification Checklist

**Rulings & Scope:**
- `decisions.md#owner answer RW-2 (batch 5, 25 open Ledger rows)`
- `decision:L3-2026-11-25-surfaces-wave6-esc-batch1` (`L3-ESC-01`, `L3-ESC-02`, `L3-ESC-03`, `L3-ESC-04`, Wave 7 Task `107ff633`)
- `decision:L3-2026-11-30-m85-fix-wave` (`Bug #1`–`Bug #5` + `UX #1`–`UX #6` Fix Wave, unit report `docs/units/M8-5-fix-wave.md`, Option `1.A` approved difference)
- Landed Wave 7 (`107ff633` / merge `d15054fc`, unit report `docs/units/P2-107ff633.md`) & Wave 8 (`257c072e`, unit report `docs/units/M7-6-surfaces.md`, `UI REVIEWER` `14/14` PASS + `1,710/1,710` Capability Ledger green)
- Target candidate reference commit: `d9a9ef9a`

This checklist covers every real macOS verification required at **M8-5** in the separate macOS test account (per `M4-8`), exercising the **stock packaged rewrite Electron build** (never `--scratch`, never `TODO_STUB_OS_SHELL`, and never pointing at personal Todo data). Programmatic unit tests and §5 sandboxed visual proofs are green across Sections 1–3 (`d15054fc` and Wave 8 `257c072e`), while all `[ ]` owner hands-on checkboxes remain open for the owner's dedicated macOS test-account pass.

---

## Prerequisites & Separate macOS Test Account Setup

- [ ] Sign in to the dedicated macOS test account (separate from daily working account per `M4-8`).
- [ ] Point `TODO_DB` / `HOME` to a clean isolated test-account directory and verify no live development server holds port `14310`.
- [ ] Launch the **stock** packaged rewrite Electron app (normal Chromium sandbox + real macOS Keychain / `safeStorage` + real Finder/Launch Services + real `Notification`, zero `--scratch` flags).
- [ ] Confirm **Obsidian** (`md.obsidian`) is installed in `/Applications` for the `.md`/`.MD` positive check, and plan a clean absence/fallback check (Obsidian unavailable).
- [ ] Confirm macOS **System Settings > Notifications** toggle is accessible for both Allowed and Denied test steps.

---

## Section 1 — 12 Implemented Native `parity` Rows (`Bucket C`)

Under `decision:L3-2026-11-25-surfaces-wave6-esc-batch1` (`L3-ESC-01`), these 12 rows carry `RW-2` `d9a9ef9a` source anchors plus M8-5 real-OS verification. Eight (`8`) shipped initial passing desktop-main unit tests (`bucket-c-evidence.json`) and the remaining four (`4`) items (`9–12`) landed in Wave 7 (`107ff633` / `d15054fc`, verified via `docs/units/P2-107ff633.md`, `apps/electron/test/desktop-native-wave7.test.ts`, and `apps/electron/test/desktop-wave7-glue.test.ts`), alongside Wave 8 structural & visual re-verification (`257c072e`, `UI REVIEWER` `14/14` PASS). All `12/12` programmatic checks are now verified; real macOS hands-on checks remain `[ ]` below.

| # | Capability ID | Candidate `d9a9ef9a` Anchor | Programmatic Status | Stock macOS Hands-On Check | Pass |
| --- | --- | --- | --- | --- | :---: |
| 1 | `electron.native.menu-diagnostics` | `apps/electron/src/main.ts:496` | **Verified** (`apps/electron/test/diagnostics-window.test.ts`) | Choose `Window > Diagnostics` and press `Cmd+Shift+D`; confirm the dedicated Diagnostics window opens/focuses once, tracks live activity, and restores bounds on reopen. | [ ] |
| 2 | `electron.native.notification-click` | `apps/electron/src/main.ts:171` | **Verified** (`apps/electron/test/desktop-notifications.test.ts`) | Trigger a live `ReminderFired` (or Settings > Notifications test banner) while Todo is minimized/backgrounded; click the native macOS banner and confirm Todo un-minimizes, focuses, and highlights/selects the Task once. | [ ] |
| 3 | `electron.native.notification-failure` | `apps/electron/src/main.ts:163` | **Verified** (`apps/electron/test/desktop-notifications.test.ts`) | Disable notifications for Todo in macOS System Settings; trigger a reminder/test notification and confirm Todo surfaces guidance to enable notifications and clears active notification tracking so re-enabling delivers cleanly. | [ ] |
| 4 | `electron.native.notification-restore` | `apps/electron/src/main.ts:138` | **Verified** (`apps/electron/test/desktop-notifications.test.ts`) | Leave a live native reminder banner in Notification Center, restore a Snapshot from Settings > Snapshots, and confirm existing banners close cleanly and the new generation can deliver notifications again. | [ ] |
| 5 | `electron.native.snapshot-reveal` | `apps/electron/src/main.ts:235` | **Verified** (`apps/electron/test/desktop-shell-paths.test.ts`, `M6-9`) | In Settings > Snapshots, click **Reveal** on a Snapshot; confirm Finder opens highlighting `<snapshotsRoot>/<uuid>.sqlite` (not `manifest.json` or any external directory). | [ ] |
| 6 | `electron.native.menu-edit` | `apps/electron/src/main.ts:462` | **Verified** (`apps/electron/test/diagnostics-window.test.ts`) | Verify native Edit menu roles (`Undo`, `Redo`, `Cut`, `Copy`, `Paste`, `Select All`) and `Cmd+Z`/`Cmd+X`/`Cmd+C`/`Cmd+V`/`Cmd+A` work inside Task title, description, and Quick add inputs. | [ ] |
| 7 | `electron.native.menu-window` | `apps/electron/src/main.ts:501` | **Verified** (`apps/electron/test/diagnostics-window.test.ts`) | With Main + Diagnostics windows open, verify native Window menu `Minimize` (`Cmd+M`), `Zoom`, and `Bring All to Front` reorder and minimize windows accurately. | [ ] |
| 8 | `electron.native.navigation-guard` | `apps/electron/src/main.ts:351` | **Verified** (`apps/electron/test/desktop.test.ts` `installBrowserPolicy`) | Confirm attempting an external `window.open(...)` popup or main-frame navigation away from `dist/renderer/index.html` is denied cleanly with zero external Electron renderer windows opened. | [ ] |
| 9 | `electron.native.safe-storage` | `apps/electron/src/main.ts:253` | **Verified — Wave 7** (`107ff633` / `d15054fc`: `desktop/credentials.ts`, `docs/units/P2-107ff633.md`, `apps/electron/test/desktop-native-wave7.test.ts`, `desktop-wave7-glue.test.ts`) | Sign in with real Keychain/`safeStorage`; quit & relaunch -> session stays signed in via encrypted credential file (`0600`); sign out -> file removed; corrupt ciphertext on disk -> relaunch recovers cleanly to signed-out form. | [ ] |
| 10 | `electron.native.clipboard-copy` | `apps/electron/src/attachment-native.ts:18` | **Verified — Wave 7** (`107ff633` / `d15054fc`: `desktop/clipboard-native.ts`, `desktop/ipc-native.ts`, `docs/units/P2-107ff633.md`, `apps/electron/test/desktop-native-wave7.test.ts`, `desktop-wave7-glue.test.ts`) | Copy Mermaid diagram from Graph view and Copy full Task id from row/editor; verify `pbpaste` matches exact strings, and verify ids with control characters or length > 128 UTF-16 code units are refused. | [ ] |
| 11 | `electron.native.clipboard-paste` | `apps/electron/src/attachment-native.ts:42` | **Verified — Wave 7** (`107ff633` / `d15054fc`: `desktop/clipboard-native.ts`, `desktop/ipc-native.ts`, `docs/units/P2-107ff633.md`, `apps/electron/test/desktop-native-wave7.test.ts`, `desktop-wave7-glue.test.ts`) | Copy PNG/JPEG/GIF/WebP image data to macOS clipboard, focus Task Attachments, press `Cmd+V`; verify supported image bytes and MIME type upload and render preview cleanly. | [ ] |
| 12 | `electron.native.file-chooser` | `apps/electron/src/attachment-native.ts:49` | **Verified — Wave 7** (`107ff633` / `d15054fc`: `desktop/native-runtime.ts`, `desktop/ipc-native.ts`, `docs/units/P2-107ff633.md`, `apps/electron/test/desktop-native-wave7.test.ts`, `desktop-wave7-glue.test.ts`) | Trigger the OS file picker for attachments; select multiple files and confirm all selected paths are returned; trigger again and press **Cancel** to confirm an empty list is returned cleanly. | [ ] |

---

## Section 2 — Implemented Native `approved-difference` Rows (`2` Rows)

These two `electron.native.*` rows are approved differences already implemented (`RW-1` / `L3-ESC-02`) that explicitly require real-OS owner checks at M8-5:

### 2.1 `electron.native.attachment-open` (`decision:L3-2026-11-25-surfaces-wave6-esc-batch1`, `L3-ESC-02`; updated per `decision:L3-2026-11-30-m85-fix-wave` Option `1.A`)
Candidate reference: `d9a9ef9a:apps/electron/src/attachment-native.ts:81` | Rewrite unit proof: `apps/electron/test/desktop-shell-paths.test.ts` + `docs/units/M8-5-fix-wave.md`.

- [ ] Attach an eligible `.md` file inside `<attachmentsRoot>` **and** an existing OS-picked `.md` file outside `<attachmentsRoot>` (`Option 1.A` approved difference) and click **Open** -> both open directly in **Obsidian** (`md.obsidian`).
- [ ] Attach an eligible uppercase `.MD` file (inside `<attachmentsRoot>` or in-place regular local file outside `<attachmentsRoot>`) and click **Open** -> opens directly in **Obsidian** (`md.obsidian`).
- [ ] Temporarily test with Obsidian unavailable/not installed -> opening `.md` and `.MD` falls back cleanly to the macOS system default Markdown handler (`shell.openPath`).
- [ ] Open a non-Markdown eligible local file (e.g. `.txt`, `.png`, `.pdf`, in-place regular file or inside `<attachmentsRoot>`) -> opens via macOS system default handler (never Obsidian).
- [ ] Attach an `https://example.com/guide.md` URL and click **Open** -> opens in the default web browser via `shell.openExternal` (never Obsidian).
- [ ] Click **Reveal** (**Show in Finder** / context menu) on `.md`, `.MD`, and other eligible regular local files (including in-place files outside `<attachmentsRoot>`) -> highlights exact file in Finder (`shell.showItemInFolder`, never Obsidian).
- [ ] Verify unsafe targets (`.sh` / `.app` bundles, relative / `..` traversal, NUL bytes, symlink escape, non-regular files, executable POSIX mode bits on Open, `file:///etc/passwd`, `https://user:pass@example.com/`) are rejected cleanly at attach time and refused before any application lookup (and any pre-existing unsafe rows render as clearly blocked).

### 2.2 `electron.native.notification-show` (`RW-1` item 32)
Candidate reference: `d9a9ef9a:apps/electron/src/main.ts:150` | Rewrite proof: `apps/electron/desktop/bridge.ts`, `apps/electron/test/desktop-notifications.test.ts`, `M6-9` (`m69-notifications`).

- [ ] With notifications enabled, let a Task due reminder fire (`ReminderFired`) on the live SSE stream -> verify **one** macOS native notification appears for that sequence with the **Task title** as heading and **`Due now · <Profile>`** in the body (with default alert sound unless macOS Focus overrides).
- [ ] Reconnect SSE / replay same sequence without Snapshot restore -> verify no duplicate native banner fires.
- [ ] Pause notifications in Settings -> verify new `ReminderFired` events do not display banners while paused.

---

## Section 3 — Wave 7 (`107ff633`) Landed Native Desktop Items (`10` Rows — Programmatic & §5 Visual Verified; Owner Hands-On Pending)

All `10` `electron.native.*` rows (`3` Track 1 `approved-difference` + `7` Bucket C `parity`) **landed in Wave 7 (`107ff633` / `d15054fc`, `docs/units/P2-107ff633.md`)** with programmatic unit tests (`apps/electron/test/desktop-native-wave7.test.ts`, `desktop-wave7-glue.test.ts`, `settings-window.test.ts`, `tray-composer.test.ts`, `packages/client-core/test/profile-sync-cursor.test.ts`), §5 sandboxed visual sign-off (`UI REVIEWER` `11/11` `2×` Retina PASS), and Wave 8 visual/structural re-verification (`257c072e`, `UI REVIEWER` `14/14` PASS). Complete these real-OS hands-on checks at M8-5:

### 3.1 Track 1 Landed `approved-difference` Items (`3` Rows)
- [ ] **Settings window (`electron.native.menu-settings`, `RW-1` item 13):** Select `Todo > Settings` and press `Cmd+,`; confirm Settings opens in its own dedicated `BrowserWindow` while the main Task window stays open and interactive.
- [ ] **Menu bar Tray composer (`electron.native.tray`, `RW-1` item 2, `UX #5`):** Click the macOS menu bar monochrome Todo template Tray icon (tooltip `Todo — Quick Add`, no `+` text title); verify it adapts to light/dark menu bar appearances, the standalone menu bar Quick add composer accepts Task creation while the main window stays hidden, and sign-in guidance displays when signed out.
- [ ] **On-disk Patch Cursor persistence (`electron.native.cursor-persistence`, `RW-2` row 5):** Save per-Profile Patch Cursor and generation in stock `state.json`; relaunch with matching materialized view -> resumes from saved cut without duplicate ops; relaunch without matching view -> requests clean Bootstrap once.

### 3.2 Bucket C Landed `parity` Items (`7` Rows)
- [ ] **Session Quick add draft persistence (`electron.native.session-draft-persistence`, `L3-ESC-04`, `main.ts:296`):** Type unsaved text into Quick add, quit cleanly (`Cmd+Q`), relaunch stock app -> verify per-Profile Quick add draft text restores accurately from `state.json`.
- [ ] **App menu Compact mode (`electron.native.menu-compact`, `L3-ESC-03`, `main.ts:470`):** Toggle `View > Compact mode` and press `Cmd+Shift+M` -> verify menu checkbox state tracks window Compact mode cleanly.
- [ ] **App menu Quick add (`electron.native.menu-quick-add`, `L3-ESC-03`, `main.ts:446`):** Choose `Todo > Quick add` and press `Cmd+Shift+N` -> verify main window shows/focuses and opens Quick add.
- [ ] **App menu Show Todo (`electron.native.menu-show`, `L3-ESC-03`, `main.ts:449`):** Close/hide main window, choose `Todo > Show Todo` -> verify main window reappears and focuses.
- [ ] **App menu Theme toggle (`electron.native.menu-theme`, `L3-ESC-03`, `main.ts:476`):** Choose `View > Toggle appearance` and press `Cmd+Shift+L` -> verify main window light/dark appearance switches (confirm shortcut scoping alongside Diagnostics `live-pause` `Cmd+Shift+L`).
- [ ] **App menu View roles (`electron.native.menu-view`, `L3-ESC-03`, `main.ts:480`):** Verify View menu Reload, Force Reload, Toggle Developer Tools, Zoom In/Out/Actual Size, and Toggle Full Screen dispatch cleanly.
- [ ] **Native window lifecycle (`electron.native.window-lifecycle`, `main.ts:507`):** Click red window close button -> window hides without quitting (`app` remains active in Dock); click Dock icon (`activate`) -> main window reopens; press `Cmd+Q` / `Todo > Quit` -> stream closes cleanly and process exits `0`.

### 3.3 M8-5 Fix Wave Owner Hands-On Verification (`Bugs #1`–`#5` & `UX #1`–`#6`, `11` Items)
- [ ] **Connected dirty-draft tab copy (`Bug #1`):** While online, edit a Task title without saving and switch to **Dependencies**, **Attachments**, and **Batch attach** -> verify tab-specific save/discard draft guidance appears and `"Offline (read only)"` does **NOT** appear while connected; disconnect network -> offline read-only banner appears cleanly.
- [ ] **Developer Tools policy (`Bug #2`):** Choose `View > Toggle Developer Tools` -> DevTools opens cleanly without CSP/request blocking while external URL navigation in app windows stays blocked.
- [ ] **In-place OS-picked attachments (`Bug #3`, Option `1.A`):** Pick `.md` and `.txt` files outside `<dbDir>/attachments` -> Open launches `.md`/`.MD` in Obsidian (fallback to OS default) and `.txt` in OS default, Reveal highlights the file in Finder, and unsafe files remain blocked.
- [ ] **Due reminders, Notification Center alert style, Settings feedback, & main-window banner (`Bug #4`):** Create a Task with a near-future reminder -> verify native macOS Notification Center alert (`NSUserNotificationAlertStyle = "alert"`), live in-app `<DueReminderBanner />` toast in the main window with **Open task** / **Dismiss**, and clear inline delivery + System Settings / Focus guidance on **Send test notification** in Settings.
- [ ] **Non-scratch `Todo-Next` userData directory (`Bug #5`):** Launch stock `Todo.app` -> verify `state.json`, window bounds, and `credential-*` files are written under `~/Library/Application Support/Todo-Next/` rather than `~/Library/Application Support/Todo/`.
- [ ] **Graph sidebar storytelling & promoted `Copy as Mermaid` (`UX #1`):** Open the Dependency Graph panel -> verify `Copy as Mermaid` is directly accessible outside any collapsible section and blocker/unlocks flow storytelling + directional cues read clearly.
- [ ] **Attachment right-click context menu (`UX #2`):** Right-click (or focus + Shift+F10) an attachment row -> verify the `@ui-sdk/react` context menu opens with full path/URL, `Copy path`/`Copy URL`, `Open`, `Reveal in Finder`, `Rename label`, and `Detach`.
- [ ] **Unsafe attachment validation & blocked rendering (`UX #3`):** Attempt to attach `file:///...`, `https://user:pass@...`, `.sh`, or `.app` paths via compose, file chooser, and batch attach -> inline validation rejects them; any pre-existing unsafe attachment stored on a Task renders visibly blocked / non-clickable with `Detach` + `Copy` available.
- [ ] **Purple `Todo.icon` Dock & Finder icon (`UX #4`):** Open Finder / Dock / `Cmd+Tab` on packaged `Todo.app` -> verify the compiled purple rounded-card Todo app icon renders crisply (`Assets.car` + `Todo.icns`, stock `electron.icns` absent).
- [ ] **Monochrome Todo Tray template icon (`UX #5`):** Inspect the macOS menu bar beside system icons in both Light and Dark menu bar styles -> crisp monochrome rounded-card + checkmark silhouette with no `+` text label.
- [ ] **Last-active Profile & cross-profile draft awareness (`UX #6`):** Switch Profiles (`Personal` -> type draft -> switch to `Work`), quit (`Cmd+Q`) and relaunch stock `Todo.app` -> relaunches into last-active `Work`, shows `"Unsaved draft in Personal"` banner with one-click `Switch` and subtle draft badge in profile switcher/chooser; in CLI test `todo profile use <name>` / `--clear` and read-only stderr draft hint in `md`/`table` while `--format json` stdout remains clean.

---

## Section 4 — Owner Hands-On Sign-Off

| Check Date | Rewrite Build SHA | macOS Version | Test Account Name | Obsidian Bundle Present | Section 1 (`12`) | Section 2 (`2`) | Section 3 (`10 + 11`) | Notes / Follow-ups |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `_YYYY-MM-DD_` | `_commit-sha_` | `_macOS X.Y_` | `_todo-test_` | `[ ] Yes / [ ] Tested Fallback` | `[ ] Pass` | `[ ] Pass` | `[ ] Pass` |  |
