# SURFACES M8 W3 — Whole-Tree Security & Correctness Review (`M8-4`)

- **Task:** `M8-4` (`e1addf38-2a19-4c94-b0d0-96d1acb9985e`, SURFACES half)
- **Branch:** `surfaces/m8-review-seat-surfaces`
- **Audited Baseline:** `9edb15d79f78d497c05ce5213e74315b2fa9786b`
- **Audit Date (UTC):** `2026-11-25T16:09:02Z`
- **Scope:** `packages/client-core`, `apps/cli`, `apps/electron`, `harness`, `scripts/packaged` / `scripts/remove-scratch.sh`, plus read-only search alignment across `packages/domain/src/task-query/search/` and `packages/domain/src/queries/`
- **Overall Verdict:** `FIX REQUIRED`
- **Finding Counts:** `P0: 0` · `P1: 3` · `P2: 8` · `P3: 6` (17 total)

---

## Executive Summary

Whole-tree adversarial inspection of the SURFACES packages found **zero P0 critical vulnerabilities or CAS data-corruption defects**. Foundational security and correctness controls are well-engineered:

- Every `BrowserWindow` runs with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, and `navigateOnDragDrop: false`, and stock launches refuse `--no-sandbox`.
- Preload exposes a minimal typed `contextBridge` API (`window.todo`); all main-process IPC handlers verify `isTrustedAppFrame` and frame abort state and collapse internal errors to static strings (`"Todo bridge operation failed."`).
- The `todo:http` bridge enforces UUID exchange IDs, endpoint pins, method/header allowlists, strict path validation, `redirect: "error"`, upgrade rejection, `127.0.0.1` loopback confinement, reserved-port `4310`/`14310` refusal, and bounded concurrency/payload sizes.
- Credentials use `safeStorage` encryption with `0600` atomic writes, decrypt-failure recovery, and `memoryCredentials()` in `--scratch`; Attachment file opening refuses symlinks, executables, and out-of-root paths; CLI/client-core cleanly separate transport from `@todo/store`, `@todo/sync`, and `bun:sqlite`.
- Task writes across editor, Conflict resolution, Series, Delete/Purge, Transfer, History Revert, Dependency picker/drag, Attachments, Batch Edit, Batch Depend, and Import consistently carry the drawn `Version` (`from_version`).

The overall verdict is **`FIX REQUIRED`** due to **3 confirmed P1 findings**:

1. **`P1-1` (Auth / Multi-Window Sign-Out):** Cross-window `authCleared` broadcasts trigger `session.restore()` in sibling Electron windows, which skips `bridge.credential.read()` whenever an in-memory `session` closure is already populated (`apps/electron/src/session/session.ts:254`). Signing out in one window leaves sibling windows authenticated with their cached in-memory Access Token (`tok_...`) or Session credential (`ses_...`). *(Touches `apps/electron/src/` -> requires `UI REVIEWER`.)*
2. **`P1-2` (Settings Notifications IPC):** `installChildBridge` omits `notifications` when installing IPC handlers for the standalone Settings window (`apps/electron/desktop/main.ts:193-208`, `apps/electron/desktop/ipc.ts:540-564`), causing every Notification Settings control (`status`, `setEnabled`, `showTest`) in `SettingsWindowApp` to reject with an unhandled channel error.
3. **`P1-3` (`--scratch` Isolation Leak):** `main.ts:212-213` passes live Electron `clipboard` and `dialog` instances into `createDesktopNativeRuntime`, where `native-runtime.ts:100-104` wires `readClipboardImageFromSource` and `createFileChooser` with no `scratch` guard, exposing real macOS pasteboard image reads and the real macOS Finder Open dialog during `--scratch` runs.

---

## Ranked Findings Summary

| ID | Severity | Audit Area | Primary `file:line` | Summary | `UI REVIEWER` Needed |
| --- | --- | --- | --- | --- | --- |
| `P1-1` | **P1** | 3 (`safeStorage` / Sign-Out) | `apps/electron/src/session/session.ts:254` | Cross-window sign-out retains in-memory `session` credential in sibling windows | Yes (`apps/electron/src/`) |
| `P1-2` | **P1** | 1, 2 (Windows / IPC) | `apps/electron/desktop/main.ts:193-208` | Standalone Settings window lacks `notifications` IPC bridge handlers | No (`apps/electron/desktop/`) |
| `P1-3` | **P1** | 3, 4, 8 (`--scratch`) | `apps/electron/desktop/main.ts:212-213` | `--scratch` leaks real macOS pasteboard (`readImage`) and Finder Open dialog (`chooseFiles`) | No (`apps/electron/desktop/`) |
| `P2-1` | **P2** | 1 (Sandbox / CSP) | `apps/electron/index.html:1-12` | Missing Content-Security-Policy (CSP) in `index.html` and `browser-policy.ts` | No (`apps/electron/desktop/` or `index.html`) |
| `P2-2` | **P2** | 7 (Search / Concurrency) | `packages/client-core/src/query/task-query.ts:253` | Single-slot `queryTasks` cancellation triggers unhandled rejections in `useDependencySearch` and can strand `useSearchResults` in `pending: true` | Yes (`apps/electron/src/`) |
| `P2-3` | **P2** | 6, 7 (CAS / Search) | `apps/electron/src/tasks/dependency-dialog-state.ts:233-249` | `projectDrawnCandidates` pairs live `search_matches` UTF-16 ranges with drifted `drawnTask.title`; `MatchText` performs unclamped slicing | Yes (`apps/electron/src/`) |
| `P2-4` | **P2** | 6 (CAS / Bulk) | `apps/electron/src/tasks/batch-edit-format.ts:340-382` | Multi-step Form mode Batch Edit Preview masks earlier-step rejections and can misreport partial Apply failures | Yes (`apps/electron/src/`) |
| `P2-5` | **P2** | 2 (HTTP Bridge) | `apps/electron/desktop/ipc.ts:392-405,485-511` | Unbounded `ownedExchanges` leak on child windows + main-window navigation aborts child-window exchanges | No (`apps/electron/desktop/`) |
| `P2-6` | **P2** | 2, 4 (Clipboard / IPC) | `apps/electron/desktop/ipc.ts:477-479` | `channels.copyText` bypasses `validateClipboardCopyText`; `DiscoveryDialog` bypasses `copyTaskId` | Yes (for `discovery-dialog.tsx`) |
| `P2-7` | **P2** | 3 (State Persistence) | `apps/electron/desktop/ipc.ts:453-476` | Plaintext `state.json` (Task snapshots and Quick add drafts) is not cleared via `stateStore.clearAll()` on sign-out or passphrase reset | No (`apps/electron/desktop/`) |
| `P2-8` | **P2** | 5 (CLI Hygiene) | `apps/cli/src/main.ts:1-6`, `apps/cli/src/program.ts:254-279,347-358` | Missing `process.stdout` `EPIPE` error handler (`SO-5`) causes unhandled stream error or double-write on broken pipe | No (`apps/cli/src/`) |
| `P3-1` | **P3** | 1, 4 (Browser Policy) | `apps/electron/desktop/browser-policy.ts:22-53` | `session.on("will-download")` listener leaks on shared `"todo-window"` `Session` per child window creation | No |
| `P3-2` | **P3** | 2, 3 (Multi-Window IPC) | `apps/electron/desktop/settings-window.ts:323-352`, `tray-composer.ts:456-485`, `ipc-native.ts:145-156,232-243,262-273` | Duplicate `authCleared` and `appearanceChanged` cross-window delivery | Yes (if deduplicating renderer listeners) |
| `P3-3` | **P3** | 3 (Bounds Persistence) | `apps/electron/desktop/settings-window.ts:146-155`, `diagnostics-window.ts:121-130` | Non-atomic `writeFileSync` for Settings and Diagnostics bounds files | No |
| `P3-4` | **P3** | 1 (Window Hardening) | `apps/electron/desktop/main.ts:95-105`, `settings-window.ts:161-171`, `tray-composer.ts:212-222`, `diagnostics-window.ts:136-146` | Explicit `webviewTag: false` and `allowRunningInsecureContent: false` omitted from `webPreferences` | No |
| `P3-5` | **P3** | 5 (CLI Spawn Env) | `apps/cli/src/server-host.ts:118-125` | `siblingServer` receives raw `process.env` instead of propagating injected `options.home` (`HOME`) | No |
| `P3-6` | **P3** | 8 (Scratch Cleanup) | `scripts/remove-scratch.sh:16-28,43` | Trailing slash on symlink argument bypasses `[ -L "$dir" ]` (bounded to real temp/scratch + prefix namespace) | No |

---

## Detailed Findings

### P1 — High Severity

#### `P1-1`: Cross-window sign-out fails to clear in-memory `session` credentials in sibling Electron windows
- **Citations:**
  - `apps/electron/src/session/session.ts:213-237,248-266,273,286-296,356-360,404-412`
  - `apps/electron/desktop/ipc.ts:453-476`
  - `apps/electron/desktop/ipc-native.ts:151-155,238-242,268-272`
  - `apps/electron/src/App.tsx:96-106`
  - `apps/electron/src/shell/settings-window-app.tsx:183,190-191`
  - `apps/electron/src/shell/diagnostics-window-app.tsx:78-81`
  - `apps/electron/src/tasks/tray-composer-app.tsx:472,480-481`
- **Reproduction & Impact:**
  1. Sign in across Main and a child window (Settings, Diagnostics, or Tray Quick Add) using an Access Token (`tok_...`) — or trigger offline sign-out (`clearLocal()`).
  2. Sign out from one window (`session.signOut`). For `tok_...`, `session.ts:409` skips server revocation and clears only local state plus `bridge.credential.clear()`.
  3. Main process deletes the `safeStorage` credential file (`ipc.ts:470`) and broadcasts `authCleared` to the other open windows.
  4. All four window apps handle `onAuthCleared` by calling `session.restore()` (`session.ts:356-360`), which invokes `authorize(signal)`.
  5. At `apps/electron/src/session/session.ts:254`, `if (!input && !session)` evaluates **`false`** because the receiving window still holds `session = { value, stored: true }` in its closure! It skips `bridge.credential.read()`, reuses `session.value` at `:273`, successfully queries `/profiles` (`:290`), and remains signed in (`stored: true` is true so `:292` does not rewrite disk, keeping disk empty while memory stays authenticated). Even for a Session credential (`ses_...`), if the server is temporarily unreachable, sibling windows enter `unavailable` with the revoked secret retained in memory rather than `signedOut`.
- **Minimal Proposed Fix:**
  Add `handleExternalSignOut()` to the session store in `apps/electron/src/session/session.ts` that resets `profiles = []`, `selection = undefined`, `session = undefined`, calls `retireConnection()`, ends active observation, and publishes `{ kind: "signedOut" }` **without** calling `bridge.credential.clear()`, and wire all four windows' `onAuthCleared` handlers (`App.tsx`, `settings-window-app.tsx`, `diagnostics-window-app.tsx`, `tray-composer-app.tsx`) to call it instead of `session.restore()`. *(Touches `apps/electron/src/` -> run `UI REVIEWER`.)*

#### `P1-2`: Standalone Settings window cannot access Notification Settings because `installChildBridge` omits `notifications`
- **Citations:**
  - `apps/electron/desktop/main.ts:193-208,231-244`
  - `apps/electron/desktop/ipc.ts:397-405,416-422,540-564`
  - `apps/electron/desktop/preload.ts:90-119`
  - `apps/electron/src/shell/settings-window-app.tsx:274-282,554-560`
- **Reproduction & Impact:**
  1. Open the standalone Settings window (`Todo > Settings…` or `Cmd+,`) and switch to the Notifications tab.
  2. `SettingsWindowApp` mounts `useDesktopNotifications` (`settings-window-app.tsx:274`) and renders `<NotificationSettings>` (`:555`), invoking `bridge.notifications.status()`, `setEnabled()`, and `showTest()`.
  3. Although `preload.ts:90-119` exposes `window.todo.notifications` to every window, `main.ts:193-208` (`installChildBridge`) never passes `notifications` into `installBridge(...)`.
  4. Because `ipc.ts:540` gates all `todo:notification:*` handlers and `notificationStatusChanged` pushes behind `if (notifications)`, every IPC invoke from the Settings window rejects with Electron's `No handler registered for 'todo:notification:...'`.
- **Minimal Proposed Fix:**
  Pass `notifications` to `installChildBridge` in `apps/electron/desktop/main.ts:193-208` (or specifically for the Settings window), and gate `notifications?.clear()` (`ipc.ts:404`) and `notifications.subscribeOpened(...)` (`ipc.ts:558-560`) on `if (ownsTransport)` so closing/reloading Settings does not clear live reminders or fire click-to-open navigation inside Settings.

#### `P1-3`: `--scratch` mode leaks real macOS system pasteboard (`readImage`) and real macOS Finder Open dialog (`chooseFiles`)
- **Citations:**
  - `apps/electron/desktop/main.ts:85-86,158-160,209-230`
  - `apps/electron/desktop/native-runtime.ts:98-105`
  - `STANDING-ORDERS.md` §4 (never touch system pasteboard, Finder, or Keychain)
- **Reproduction & Impact:**
  1. Launch Electron in `--scratch` mode (`main.ts:59,88,158`). While `copyText`, `desktopShell`, `credentials`, `notifications`, `Menu`, `stateStore`, and `trayComposer` are stubbed for scratch isolation, `main.ts:212-213` passes the real Electron `clipboard` and `dialog` directly into `createDesktopNativeRuntime`.
  2. `native-runtime.ts:100-104` unconditionally wires `readClipboardImageFromSource(clipboard)` (`todo:clipboard:readImage`) and `createFileChooser(dialog, ...)` (`todo:fileChooser:chooseFiles`) with zero `scratch` guard.
  3. Triggering image paste or "Choose files" in `--scratch` reads the owner's real macOS clipboard or opens a real macOS Finder dialog.
- **Minimal Proposed Fix:**
  In `apps/electron/desktop/main.ts:212-213` (or inside `createDesktopNativeRuntime` when `scratch` is true), substitute scratch-safe stubs: `{ availableFormats: () => [], readBuffer: () => new Uint8Array(0) }` for `clipboard` and `{ showOpenDialog: async () => ({ canceled: true, filePaths: [] }) }` for `dialog`.

---

### P2 — Medium Severity

#### `P2-1`: Missing Content-Security-Policy (CSP) in `apps/electron/index.html` and `browser-policy.ts`
- **Citations:**
  - `apps/electron/index.html:1-12`
  - `apps/electron/desktop/browser-policy.ts:11-54`
  - `apps/electron/src/tasks/attachment-state.ts:388-392` (`imageDataUrl` emits `data:<mime>;base64,...`)
  - `apps/electron/src/tasks/task-row.tsx:72`, `apps/electron/src/search/task-spotlight.tsx:44` (inline `style={{ "--energy": energy }}` attributes)
- **Impact:**
  While `onBeforeRequest` enforces origin/root allowlists and `sandbox: true` + `contextIsolation: true` isolate the renderer, no `<meta http-equiv="Content-Security-Policy">` or `onHeadersReceived` CSP header restricts `script-src`, `object-src`, `base-uri`, or `frame-ancestors`. If any future bug introduces unsanitized HTML injection or `javascript:` URL navigation, Chromium does not block inline script execution or dynamic code evaluation as defense-in-depth.
- **Minimal Proposed Fix:**
  Inject a response header CSP in `browser-policy.ts` (for packaged `file:` and dev origin responses) alongside a matching policy in `index.html` such as `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` (preserving Vite HMR in dev if needed and supporting `data:` Attachment image previews and inline `--energy` style attributes).

#### `P2-2`: Single-slot `queryTasks` cancellation triggers unhandled rejections in `useDependencySearch` and can strand `useSearchResults` in `pending: true`
- **Citations:**
  - `packages/client-core/src/query/task-query.ts:83,250-277`
  - `apps/electron/src/tasks/dependency-search.ts:114-168`
  - `apps/electron/src/search/use-search-results.ts:127-190`
  - `apps/electron/src/tasks/workspace.tsx:513-556`
- **Reproduction & Impact:**
  1. `createTaskQueries` keeps a single profile-wide `active` lifetime (`task-query.ts:83,253`): any new `queryTasks()` call closes the previous in-flight query across the entire Profile.
  2. When the user types in search or triggers an SSE snapshot refresh while opening `DependencyDialog`, `useDependencySearch` schedules `session.queryTasks(...)` after `setTimeout(..., query ? 250 : 0)` (`dependency-search.ts:114-160`).
  3. First, `dependency-search.ts:136-157` calls `void result.then(...)` with **no rejection handler** and **no `AbortSignal` cleanup**. Any `ClientFailure("cancelled")` or `stale_scope` throws an unhandled promise rejection.
  4. Second, when `DependencyDialog` mounts and fires `queryTasks` at `0 ms`, it aborts `TaskSearch`'s in-flight `queryTasks` (`use-search-results.ts:156`). `useSearchResults` catches `error.code === "cancelled"` (`:168-171`), returns without publishing, and never re-triggers until `snapshot` or `query` changes — leaving `pending` permanently `true`.
- **Minimal Proposed Fix:**
  Scope `createTaskQueries` cancellation per caller signal (or keyed lane) instead of letting independent callers on the same Profile abort one another while preserving `cut !== current` stale-cut checks, AND wire an `AbortController` + `.catch()` handling into `useDependencySearch` (`dependency-search.ts:86-168`). *(Touches `packages/client-core/` and `apps/electron/src/` -> requires `UI REVIEWER`.)*

#### `P2-3`: `projectDrawnCandidates` pairs live-snapshot `search_matches` UTF-16 ranges with drifted `drawnTask.title`, and `MatchText` performs unclamped slicing
- **Citations:**
  - `apps/electron/src/tasks/dependency-dialog-state.ts:233-249,285-305`
  - `apps/electron/src/tasks/dependency-dialog.tsx:240-249,467`
  - `apps/electron/src/tasks/dependency-dialog-rows.tsx:109`
  - `apps/electron/src/search/match-text.tsx:17-35`
- **Reproduction & Impact:**
  1. While `DependencyDialog` is open on a frozen `drawnSnapshot`, an external update renames a candidate Task in `liveSnapshot`.
  2. `useDependencySearch` runs `session.queryTasks(snapshot, ...)` against the **live** snapshot (`dependency-search.ts:123-124`) and passes the rows to `projectDrawnCandidates(answer.tasks, drawnSnapshot)`.
  3. `projectDrawnCandidates` keeps `drawnTask` (old `title` and `version`) for CAS safety, but attaches `row.search_matches` computed from the **live** Task's `title` (`dependency-dialog-state.ts:243-246`).
  4. `DependencyChoiceRow` passes those offsets directly to `<MatchText text={task.title} matches={matches} />`, slicing the old title at mismatched indices (possibly splitting a UTF-16 surrogate pair or duplicating suffixes if unsorted/out-of-bounds). Additionally, `match-text.tsx:20-29` computes `text.slice(offset, start)` without clamping or checking `start >= offset` and `end <= text.length`.
- **Minimal Proposed Fix:**
  In `projectDrawnCandidates`, attach `row.search_matches` only when `row.title === drawnTask.title` (or `row.version === drawnTask.version`), otherwise omit highlights for that drifted row; and clamp/validate monotonic `offset <= start <= end <= text.length` inside `MatchText`. *(Touches `apps/electron/src/` -> requires `UI REVIEWER`.)*

#### `P2-4`: Multi-step Form mode Batch Edit Preview masks earlier-step per-Task rejections and can misreport partial Apply failures
- **Citations:**
  - `apps/electron/src/tasks/batch-edit-format.ts:340-382`
  - `apps/electron/src/tasks/batch-edit-state.ts:465-508`
  - `apps/electron/src/tasks/batch-edit-dialog.tsx:245-286`
- **Reproduction & Impact:**
  1. Open Batch Edit in **Form** mode (`mode === "form"`) with 2+ enabled fields (e.g., `priority` then `due_at`), generating `requests.length >= 2` (`batch-edit-state.ts:502-506`).
  2. On **Preview** (`dryRun = true`): `advanceBatchItems` (`batch-edit-format.ts:368`) returns `next` unfiltered whenever `dryRun` is `true`, so Step 2 re-tests a Task that Step 1 rejected. `mergeStepReports` (`:348`) executes `for (const row of next.items) byId.set(row.task_id, row)`, **overwriting** Step 1's `"rejected"` outcome with Step 2's `"updated"` outcome!
  3. On **Apply** (`dryRun = false`): if Step 1 succeeds (`v1 -> v2`) and Step 2 fails with a non-`occ_conflict` validation error (or an intervening `occ_conflict` at `v2 -> v3`), `advanceBatchItems` drops already-rejected items cleanly, **but** `mergeStepReports` replaces the Task's row with Step 2's failure without indicating that Step 1's field change actually committed on the server (nor refreshing the panel's stale `v1` drawn Version).
- **Minimal Proposed Fix:**
  In `advanceBatchItems` (`batch-edit-format.ts:368`), stop passing tasks rejected in earlier steps to subsequent dry-run steps too (or make `mergeStepReports` keep `"rejected"` sticky over `"updated"` during `dry_run`), and annotate partial multi-step apply rows so the user knows earlier steps committed before a later-step failure. *(Touches `apps/electron/src/` -> requires `UI REVIEWER`.)*

#### `P2-5`: Unbounded `ownedExchanges` growth on child windows and Main-window navigation aborts active child exchanges
- **Citations:**
  - `apps/electron/desktop/ipc.ts:392-405,485-511`
  - `apps/electron/desktop/main.ts:176-244`
- **Reproduction & Impact:**
  1. Child windows (`ownsTransport: false`) insert `{ id, pin }` into `ownedExchanges` inside `channels.httpOpen` (`ipc.ts:486-496`), but only call `ownedExchanges.delete(value.id)` inside `channels.httpCancel` (`ipc.ts:500-511`). Every normal JSON inline response, refused open, or SSE stream that ends cleanly without `cancel()` leaks an entry in `ownedExchanges` indefinitely.
  2. All windows share one `desktopHttpPipe` instance (`main.ts:176-244`). When Main navigates/reloads (`ipc.ts:411-415`), `closeFrame()` runs `if (ownsTransport) pipe.close()` (`ipc.ts:399`), terminating active HTTP/SSE exchanges belonging to open Settings, Diagnostics, and Tray windows.
- **Minimal Proposed Fix:**
  Delete finished exchange IDs from `ownedExchanges` when `pipe.open` throws or returns `{ kind: "refused" | "failed" }` or `streaming: false`, and when `pipe.read` throws or returns `null`; track per-window `ownedExchanges` for Main as well so Main reload cancels only Main's exchanges (reserving `pipe.close()` for app shutdown).

#### `P2-6`: `channels.copyText` bypasses `validateClipboardCopyText` and `DiscoveryDialog` bypasses `copyTaskId`
- **Citations:**
  - `apps/electron/desktop/ipc.ts:477-479`
  - `apps/electron/desktop/clipboard-native.ts:163-174,177-195`
  - `apps/electron/desktop/native-runtime.ts:99`
  - `apps/electron/src/shell/discovery-dialog.tsx:196`
- **Reproduction & Impact:**
  `clipboard-native.ts:163-174` implements `validateClipboardCopyText` (rejecting ASCII control characters outside `\t`, `\n`, `\r`, and enforcing the byte cap), yet `ipc.ts:477-479` still calls raw `copyText(textInput(value, 1024 * 1024, true))`, permitting NUL or C0 control characters in `todo:clipboard:copy`. In addition, `discovery-dialog.tsx:196` calls `bridge.copyText(match.task_id)` instead of `bridge.clipboard?.copyTaskId ?? bridge.copyText`, skipping the dedicated `<= 128` UTF-16 Task ID validator.
- **Minimal Proposed Fix:**
  Route `channels.copyText` in `apps/electron/desktop/ipc.ts:477-479` through `validateClipboardCopyText` (or `native.clipboard.copyText`), and update `DiscoveryDialog` (`discovery-dialog.tsx:196`) to prefer `bridge.clipboard?.copyTaskId`. *(Updating `discovery-dialog.tsx` touches `apps/electron/src/` -> requires `UI REVIEWER`.)*

#### `P2-7`: Plaintext `state.json` (Task snapshots and Quick add drafts) is never cleared on sign-out or passphrase reset
- **Citations:**
  - `apps/electron/desktop/ipc.ts:453-476`
  - `apps/electron/desktop/desktop-state.ts:544-547` (`clearAll()`)
  - `apps/electron/src/session/session.ts:213-237`
- **Impact:**
  Although `state.json` contains no Session credentials or passphrases, it persists full materialized Task titles, descriptions, tags, dependencies, and Quick add drafts in plaintext at `0600` under `userData`. Neither `channels.clearCredential` nor `channels.resetPassphrase` calls `native?.stateStore?.clearAll()`, leaving local Task contents cached on disk after an explicit sign-out or Owner passphrase reset.
- **Minimal Proposed Fix:**
  Call `native?.stateStore?.clearAll()` inside `channels.clearCredential` (`ipc.ts:470`) and inside the `if (result.ok)` branch of `channels.resetPassphrase` (`ipc.ts:455`).

#### `P2-8`: Missing `process.stdout` `EPIPE` handler in CLI (`SO-5`) causes unhandled stream errors on piped truncation
- **Citations:**
  - `apps/cli/src/main.ts:1-6`
  - `apps/cli/src/program.ts:254-279,329-358`
- **Impact:**
  Piping `todo` output to a consumer that closes early (e.g., `todo ls | head -n 1`) triggers an `EPIPE` error event on `process.stdout` with no `'error'` listener registered, crashing or printing an unhandled Bun stack trace; if caught in `program.ts:329`, line `:355` can attempt to write the failure envelope back onto the same broken `process.stdout` stream.
- **Minimal Proposed Fix:**
  Attach a `process.stdout.on("error", ...)` handler in CLI startup (`apps/cli/src/main.ts` / `program.ts`) that exits `0` cleanly on `EPIPE`, and ignore `EPIPE` in `write()` without emitting a second failure write to `stdout`.

---

### P3 — Low / Hardening

#### `P3-1`: Duplicate `session.on("will-download")` listener registration on shared `"todo-window"` `Session`
- **Citations:** `apps/electron/desktop/browser-policy.ts:22-53`, `apps/electron/desktop/ipc.ts:593`
- **Detail & Fix:** Every window (`Main`, `Settings`, `Diagnostics`, `Tray`) shares `partition: "todo-window"`, and `installBrowserPolicy` attaches `session.on("will-download", ...)` on every child-window open without removing the listener on `contents.once("destroyed")`. Guard per-session listener installation with a `WeakSet<Session>` (or remove on `destroyed`).

#### `P3-2`: Duplicate cross-window `authCleared` and `appearanceChanged` IPC broadcasts
- **Citations:** `apps/electron/desktop/settings-window.ts:323-352`, `apps/electron/desktop/tray-composer.ts:456-485`, `apps/electron/desktop/ipc-native.ts:145-156,232-243,262-273`
- **Detail & Fix:** `settings-window.ts` and `tray-composer.ts` default `syncActiveWindow = true` and send directly to `activeWindow.webContents` while also invoking subscriber callbacks that send via `ipc-native.ts` to the same `contents` on the same channel, and renderer windows subscribe to multiple channels simultaneously (`App.tsx:96-106`, `settings-window-app.tsx:188-191`, `tray-composer-app.tsx:478-481`). Deduplicate delivery on one broadcast source (`diagnostics` or single `ipc-native` pub-sub). *(If changing renderer subscriptions in `apps/electron/src/`, run `UI REVIEWER`.)*

#### `P3-3`: Non-atomic bounds persistence writes in `settings-window.ts` and `diagnostics-window.ts`
- **Citations:** `apps/electron/desktop/settings-window.ts:146-155`, `apps/electron/desktop/diagnostics-window.ts:121-130`
- **Detail & Fix:** `saveSettingsBounds` and `saveDiagnosticsBounds` call `writeFileSync(filePath, ..., { mode: 0o600 })` directly rather than using atomic temp-file `openSync(..., "wx", 0o600)` + `renameSync` like `credentials.ts` and `desktop-state.ts`.

#### `P3-4`: Explicit `webviewTag: false` and `allowRunningInsecureContent: false` omitted from `webPreferences`
- **Citations:** `apps/electron/desktop/main.ts:95-105`, `apps/electron/desktop/settings-window.ts:161-171`, `apps/electron/desktop/tray-composer.ts:212-222`, `apps/electron/desktop/diagnostics-window.ts:136-146`
- **Detail & Fix:** Safe by Electron defaults plus `will-attach-webview` denial (`browser-policy.ts:40-42`), but explicitly setting both flags makes all four constructors self-enforcing across Electron major upgrades.

#### `P3-5`: `apps/cli/src/server-host.ts` forwards raw `process.env` instead of injected `options.home`
- **Citations:** `apps/cli/src/server-host.ts:118-125`, `apps/cli/src/program.ts:281-283`
- **Detail & Fix:** `siblingServer` receives `process.env` directly rather than ensuring `HOME: resolvedHome` when `runCli` was called with an injected `options.home` override (bounded impact because real CLI execution passes matching `process.env.HOME`, but explicit `HOME` propagation strengthens in-process harness parity).

#### `P3-6`: `scripts/remove-scratch.sh` trailing-slash symlink check
- **Citations:** `scripts/remove-scratch.sh:16-28,43`
- **Detail & Fix:** Passing `/path/to/symlink/` with a trailing slash causes `[ -L "$dir" ]` at line 17 to evaluate false on POSIX shells before `cd "$dir" && pwd -P` resolves `$real_dir` (`:28`). Containment checks at `:35-42` still strictly bound deletion to a direct child of real `DARWIN_USER_TEMP_DIR` or canonical `<checkout>/.scratch` with `<prefix>`, so arbitrary deletion is blocked, but stripping a trailing slash (`dir=${dir%/}`) before `[ -L "$dir" ]` enforces exact symlink refusal.

---

## Audit Matrix Evidence (8 Areas)

### Area 1 — Electron Renderer Sandbox & Window Construction
- **Verified Passing:**
  - All 4 `BrowserWindow` configurations (`main.ts:95-105`, `settings-window.ts:161-171`, `tray-composer.ts:212-222`, `diagnostics-window.ts:136-146`) enforce `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, `navigateOnDragDrop: false`, `devTools: !scratch`, `spellcheck: !scratch`, and `partition: "todo-window"`.
  - Stock mode enforces OS sandbox and refuses `--no-sandbox` (`main.ts:50-58`); `--scratch` requires `--no-sandbox`, `--disable-gpu`, and `--use-mock-keychain` under the headless test host.
  - `assetPolicy` (`asset-policy.ts:5-46`) locks main-frame navigation strictly to `entryPage` (entry HTML plus allowed `?window=diagnostics|settings|tray-quick-add` queries) and confines subresource loads (`allowRequest`) to realpath-contained files beneath the renderer directory or the current authenticated server `origin`, blocking `subFrame` and `webSocket`.
- **Open Issues:** `P1-2`, `P2-1`, `P3-1`, `P3-4`.

### Area 2 — Preload & IPC Validation + HTTP Bridge
- **Verified Passing:**
  - `preload.ts:80-135` exposes a strictly curated `contextBridge` surface with no raw `ipcRenderer` or Node globals.
  - `ipc.ts:39-53,425-438` validates `isTrustedAppFrame` (`sender === expected`, non-null `senderFrame === expected.mainFrame`, `entryPage(senderFrame.url)`) and `!frame.signal.aborted` on every IPC channel, catching all exceptions to static `"Todo bridge operation failed."` (zero token/passphrase/path leakage in error text).
  - `http-request.ts:4-105` enforces UUID `requestId`, exact endpoint `pin`, `GET/HEAD/POST/PUT/PATCH/DELETE` allowlist, `forwardedHeaders` allowlist via `Headers` (rejecting CRLF/request-smuggling header names or oversized headers `> 32 KiB`), strict path regex `/^[!-~]+$/u` with canonical URL origin + pathname/search equality (`:93-98`), `maxRequestBytes` (`29 MiB`, `bridge.ts:64`), and no body on `GET`/`HEAD`.
  - `http-pipe.ts:34-41,94-165` enforces max 32 concurrent exchanges, `redirect: "error"`, `upgrade` rejection (`http-send.ts:42-44`), `127.0.0.1`-only endpoint origin (`endpoint.ts:151`), reserved port refusal (`4310`/`14310` in `packages/client-core/src/discovery.ts:41`), and `64 KiB` inline JSON threshold (`maxChunkBytes` in `bridge.ts:65`).
- **Open Issues:** `P1-2`, `P2-5`, `P2-6`, `P3-2`.

### Area 3 — `safeStorage`, Credentials, & State Persistence
- **Verified Passing:**
  - `credentials.ts:31-94` guards all reads/writes with `storage.isEncryptionAvailable()`, writes encrypted ciphertext atomically via `openSync(temporary, "wx", 0o600)` + `renameSync`, removes corrupt or zero-length ciphertext and returns `null` safely (`:58-72`), and substitutes `memoryCredentials()` in `--scratch` (`main.ts:79-84`).
  - `desktop-state.ts:409,552-579` enforces `0o700` `userData` creation (`main.ts:75`), atomic `0o600` temp-rename state persistence, and `createMemoryDesktopStateStore()` in `--scratch`.
- **Open Issues:** `P1-1`, `P1-3`, `P2-7`, `P3-2`, `P3-3`.

### Area 4 — Navigation Guard, Attachments, Clipboard, & External Apps
- **Verified Passing:**
  - `browser-policy.ts:30-53` blocks unexpected `will-frame-navigate` and `will-redirect`, denies `will-attach-webview`, denies popups (`setWindowOpenHandler`), denies `will-download`, and rejects all permission checks/requests.
  - `desktop-shell-paths.ts:25-26,102-115,208-290,356-413` enforces `MAX_DESKTOP_PATH_BYTES`/`MAX_EXTERNAL_URL_BYTES` (`4096`), strict Attachment/Snapshot root containment, segment-by-segment `lstatSync` symlink refusal plus `realpathSync`, dangerous-extension refusal, executable bit (`0o111`) refusal, and `validateExternalLinkUrl` (`http:`/`https:` with non-empty host and no embedded credentials).
  - `desktop-shell-opener.ts:73-120` opens Markdown Attachments in Obsidian via validated bundle ID and `/usr/bin/open -b` lookup without shell interpolation or `osascript`, falling back cleanly on `-10814`.
- **Open Issues:** `P1-3`, `P2-6`, `P3-1`.

### Area 5 — CLI & Headless Gateway Boundaries
- **Verified Passing:**
  - `bun --no-install scripts/check-structure.ts` confirms zero direct imports of `@todo/store`, `@todo/sync`, or `bun:sqlite` in `packages/client-core`, `apps/cli`, or `apps/electron`.
  - `packages/client-core/src/managed-server/guards.ts:10,76,88` pins `managedServerCutover = false`; `managed-server-ports.ts:147` looks up real account home via `/usr/bin/dscacheutil` on macOS (avoiding Bun's `os.homedir()` `HOME` pitfalls); `.todo`/`.todo-cli`/Application Support DB paths and ports `4310`/`14310` are refused.
  - `apps/cli/src/session-files.ts:32-75` and `session-file-lock.ts:19` enforce `0700` dirs, `0600` files, `O_NOFOLLOW`, and atomic writes under `flock`.
  - `apps/cli/src/passphrase.ts:4-15` and `reset-passphrase.ts:19-26` zero raw stdin `Buffer` bytes in `finally`, and `login`/`reset-passphrase` accept secrets strictly via stdin/TTY (with `init --password` kept explicitly for candidate 15 parity with stderr notice).
- **Open Issues:** `P2-8`, `P3-5`.

### Area 6 — "Writes Carry the View's Version" CAS Invariant
- **Verified Passing:**
  - Every interactive edit surface carries the `Version` drawn when the user opened/viewed the form or dialog rather than reading live background Versions at click time:
    - Task editor (`use-task-editor-actions.ts`, `task-editor-state.ts`: `fields.base.version`, with `ParkedRule.base` preserved independently of field saves)
    - Conflict resolution (`conflict-guard.ts:56`, `conflict-merge.ts`: advances to `latest.version` only on explicit Save resolution)
    - Series dialog (`series-controller.ts:33,146,162,178,192`: `dialogVersion(openedAt, draft?.base.version)`)
    - Delete & Purge (`delete-task-dialog.tsx:82,269,329`, `delete-dialog-state.ts:65-101`: `subject.version` -> `confirmFromVersion` -> `deletedVersion`)
    - Transfer (`transfer-dialog.tsx:90,268,328`, `transfer-dialog-state.ts:65-68`: `drawnTask.version` with drift warning)
    - History revert (`use-history-revert.ts:145-237`: `drawnVersion`)
    - Dependency dialog & drag (`dependency-dialog.tsx:196-265`, `dependency-choices.ts:50-80`, `dependency-dialog-state.ts:197-226`, `dependency-drag.ts:108-113`: frozen `drawnSnapshot`, `drawnVersions`, and `dependencyDropCall`)
    - Attachments (`attachment-state.ts:394-414,493`: frozen `drawn` snapshot with drift banner)
    - Batch edit (`batch-edit-state.ts:457,498`), Batch depend (`batch-depend-state.ts:228`), and Import (`import-tasks-state.ts:373-409`)
    - Task row completion/reopen (`task-row.tsx:126`: permitted no-open-draft transition using rendered row `task.version`)
- **Open Issues:** `P2-3`, `P2-4`.

### Area 7 — Domain/Search Alignment (Read-Only)
- **Verified Passing:**
  - `packages/domain/src/task-query/search/work.ts:1-36` (`budget: 5_000_000`, `evaluationWeight: 1/10`), `match-task.ts:74-381`, `damerau-prefix.ts:3-85`, `prepare-field.ts:285-500`, `parse-search.ts:12-50`, and `packages/domain/src/task-query/filter/parse.ts:255-309` share unified work-budget accounting, `SearchTooBroad` refusal, and `invalid_filter` behavior across server (`search-task-rows.ts:9-19`) and `client-core` (`task-query.ts:111-212`, `search-rows.ts:11-52`, `prepared-fields.ts:18-66`, `query-input.ts:24-49`).
  - `retainRows` (`apps/electron/src/search/use-search-results.ts:45-58`) prevents stale cross-Profile or cross-generation row retention; `TaskSearch` (`apps/electron/src/search/task-search.tsx:157`) remounts on `project ?? snapshot.profile_id`.
- **Open Issues:** `P2-2`, `P2-3`.

### Area 8 — Harness Isolation Hygiene
- **Verified Passing:**
  - `harness/src/isolation.ts:60-68` and `scripts/packaged/isolation.sb:1-9` match `STANDING-ORDERS.md` §5: deny real-home `.todo` and `.todo-cli`, deny outbound network except `localhost:*` and `unix-socket`, omit `(local ip "localhost:*")`, and deny TCP/UDP outbound and bind/inbound on `4310` and `14310`; `scripts/packaged/isolation.ts:7-44` verifies exact `PROFILE_SHA256`.
  - `harness/test/support/port-trap.ts:15-171` traps port `4310`/`14310` binds and propagates `TODO_PORT_TRAP=1` so port-free runs fail closed (`harness/src/isolation.ts:42-45`, `harness/scripts/isolation-controls.mjs:11-16`).
  - `harness/src/scratch.ts:46-156` binds cleanup identity (`dev`, `ino`, `birthtimeNs`, `realpathSync`) under `DARWIN_USER_TEMP_DIR`; `harness/scripts/electron/{control-lease,keychain-watch,keychain-attribution,rewrite-watch,host-io,prepare-host}.*` and `scripts/packaged/{controls.mjs,suite.ts,companion.ts,process.ts,env.ts}` isolate `HOME`, strip `TODO_*` env vars, refuse `4310`/`14310`, and audit surviving process groups/listeners and Keychain activity.
- **Open Issues:** `P1-3`, `P3-6`.

---

## L2 Remediation Checklist

1. **P1 Blockers (Fix First):**
   - Fix `P1-1` in `apps/electron/src/session/session.ts` and the four window mounts -> **trigger `UI REVIEWER`**.
   - Fix `P1-2` in `apps/electron/desktop/main.ts` and `apps/electron/desktop/ipc.ts` (Notifications tab in standalone Settings).
   - Fix `P1-3` in `apps/electron/desktop/main.ts` (`--scratch` clipboard/dialog stubs).
2. **P2 Fixes (Fix Before Cutover):**
   - Fix `P2-1` (CSP), `P2-2` (caller-scoped query cancellation + `useDependencySearch` error/abort handling; **touches `apps/electron/src/` -> `UI REVIEWER`**), `P2-3` (`projectDrawnCandidates` + `MatchText`; **touches `apps/electron/src/` -> `UI REVIEWER`**), `P2-4` (multi-step Form Batch Edit preview/apply reporting; **touches `apps/electron/src/` -> `UI REVIEWER`**), `P2-5` (`ownedExchanges` lifecycle & Main reload isolation), `P2-6` (`validateClipboardCopyText` + `DiscoveryDialog` Task ID copy; **touches `apps/electron/src/` -> `UI REVIEWER`**), `P2-7` (`stateStore.clearAll()` on sign-out/reset), and `P2-8` (CLI `stdout` `EPIPE` handling).
3. **P3 Hardening (Low-Risk Cleanups):**
   - Batch `P3-1` through `P3-6` (`will-download` dedupe, cross-window broadcast dedupe, atomic bounds persistence, explicit `webviewTag: false` / `allowRunningInsecureContent: false`, CLI `siblingServer` `HOME` propagation, `remove-scratch.sh` trailing-slash guard).

---

## Remediation Applied (Batch 1 — Lease-Free, `surfaces/m8-staging`)

- **Closed in Batch 1 (`P1-1`, `P1-2`, `P1-3`, `P2-1`, `P2-4`, `P2-5`, `P2-6`, `P2-7`, `P2-8`, `P3-1`, `P3-3`, `P3-4`, `P3-5`, `P3-6`):**
  - `P1-1`: Added `handleExternalSignOut()` to `apps/electron/src/session/session.ts` and wired `onAuthCleared` in `App.tsx`, `settings-window-app.tsx`, `diagnostics-window-app.tsx`, and `tray-composer-app.tsx`.
  - `P1-2`: Passed `notifications` into `installChildBridge` (`apps/electron/desktop/main.ts`) while gating `notifications?.clear()` and `subscribeOpened` on `ownsTransport` (`apps/electron/desktop/ipc.ts`).
  - `P1-3`: Substituted scratch-safe `clipboard` and `dialog` stubs in `apps/electron/desktop/main.ts` and `native-runtime.ts`.
  - `P2-1` & `P3-1`: Added `DESKTOP_CONTENT_SECURITY_POLICY` header injection on `mainFrame` + `<meta http-equiv="Content-Security-Policy">` in `apps/electron/index.html`, and deduplicated shared `Session` policy registration via `WeakSet` (`apps/electron/desktop/browser-policy.ts`).
  - `P2-4`: Kept dry-run per-Task rejections sticky across multi-step Form previews and annotated partial multi-step apply failures (`apps/electron/src/tasks/batch-edit-format.ts`).
  - `P2-5`: Tracked per-window `ownedExchanges` in `apps/electron/desktop/ipc.ts`, pruned non-streaming/completed/failed exchanges, and restricted `pipe.close()` to Main `destroyed`.
  - `P2-6`: Applied `validateClipboardCopyText` inside `channels.copyText` (`ipc.ts`) and updated `apps/electron/src/shell/discovery-dialog.tsx` to prefer `bridge.clipboard.copyTaskId`.
  - `P2-7`: Cleared `native?.stateStore?.clearAll()` on `clearCredential` and successful `resetPassphrase` (`ipc.ts`).
  - `P2-8` & `P3-5`: Added `EPIPE` handling in `apps/cli/src/main.ts` and `program.ts`, and propagated injected `home` into `serverSpawnEnv` (`apps/cli/src/server-host.ts`, `command-context.ts`).
  - `P3-3` & `P3-4`: Converted Settings & Diagnostics bounds writes to atomic `0600` temp-file renames and added explicit `webviewTag: false, allowRunningInsecureContent: false` across all four window configs.
  - `P3-6`: Stripped trailing slashes safely before `[ -L "$dir" ]` in `scripts/remove-scratch.sh`.
- **Tests Added/Updated:** `apps/electron/test/m8-4-remediation.test.ts`, `apps/electron/src/tasks/batch-edit-state.test.ts`, `apps/cli/test/m8-4-cli-remediation.test.ts`, `harness/test/remove-scratch.test.ts`.
- **Queued for Batch 2 (Post W1+W2 Formal Merge so `formal/*/MAPPING.md` Hashes Stay Clean):** `P2-2` (`task-query.ts` + `dependency-search.ts`), `P2-3` (`dependency-dialog-state.ts` + `match-text.tsx`), and `P3-2` (cross-window notification dedupe), followed by focused `UI REVIEWER` verification under the serialized `PORT 14310` lease.

---

## Remediation Applied (Batch 2 — Lease-Free, `surfaces/m8-staging`)

- **Closed in Batch 2 (`P2-2`, `P2-3`, `P3-2` — `17 / 17` Total `M8-4` Findings Remediated):**
  - `P2-2`: Scoped `createTaskQueries` cancellation lifetimes per caller `lane` (`packages/client-core/src/query/types.ts`, `packages/client-core/src/query/task-query.ts`, defaulting to `"default"` while `suspend()` closes all lanes cleanly), wired `AbortController` + `{ lane: "dependency-search" }` + rejection handling into `apps/electron/src/tasks/dependency-search.ts`, and forwarded `{ lane: "dependency-search" }` from `searchDrawnCandidates` (`apps/electron/src/tasks/dependency-dialog-state.ts`).
  - `P2-3`: Updated `projectDrawnCandidates` (`apps/electron/src/tasks/dependency-dialog-state.ts`) to omit field `search_matches` whenever the live `title` or `description` drifted from `drawnTask`, and clamped `MatchText` slices monotonically inside `[0, text.length]` (`apps/electron/src/search/match-text.tsx`).
  - `P3-2`: Set `syncActiveWindow: false` on `createSettingsWindowController` and `createTrayComposerController` inside `apps/electron/desktop/native-runtime.ts` so `ipc-native.ts` is the sole cross-window IPC broadcaster (preventing duplicate `appearanceChanged` and `authCleared` pushes).
- **Tests & Formal Mapping Hashes Refreshed:** Added `packages/client-core/test/m8-4-query-lanes.test.ts` and new tests in `apps/electron/src/tasks/dependency-dialog-state.test.ts`, `apps/electron/test/fixtures/search/search-match.test.tsx`, and `apps/electron/test/m8-4-remediation.test.ts`; updated `packages/client-core/src/query/task-query.ts` SHA-256 digests and line references in `formal/client-sync/MAPPING.md` and `formal/search-order/MAPPING.md`.
- **Remaining Pre-Merge Gate (Under Exclusive `PORT 14310` Lease):** `UI REVIEWER` visual regression pass covering `apps/electron/src/` `M8-4` edits alongside live `verify-cli` and `verify-electron`.
