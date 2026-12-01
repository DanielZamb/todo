# M8-5 Fix Wave — Bugs #1–#5 + UX #1–#6 (`decision:L3-2026-11-30-m85-fix-wave`)

**Base Commit (`origin/main` / `line/surfaces`):** `79c757451b7f03676b8f23ec72869015e5b4f93a`  
**Decision Record:** `decision:L3-2026-11-30-m85-fix-wave`  
**Owner Approval:** Option `1.A` (in-place regular local attachments outside `<dbDir>/attachments`), Election of Electron-only unsafe-attachment blocking (`UX #3`), purple `Todo.icon` compilation (`UX #4`), monochrome template menu bar icon (`UX #5`), and CLI `todo profile use` + stderr-only cross-profile draft hints (`UX #6`).  
**Updated Owner Walkthrough:** `docs/units/M8-5-checklist.md` (with Option `1.A`, monochrome Tray icon, and Section `3.3` M8-5 Fix Wave hands-on items left `[ ]` for the owner's verification pass).

---

## 1. File-Disjoint Worker Integration Lineage

Four file-disjoint worktree workers (`W1`–`W4`) implemented the 11 fix-wave items from `79c757451b7f03676b8f23ec72869015e5b4f93a` and were merged (`--no-ff`) into `surfaces/m85-staging`, followed by integration wiring (`<DueReminderBanner />` mount in `apps/electron/src/App.tsx`, test & harness alignment, and checklist/unit docs):

| Stream | Scope | Branch | Commit SHA | Tree SHA |
| --- | --- | --- | --- | --- |
| **W1** | Bug #2, Bug #3 (`Option 1.A` desktop), Bug #4 Plist, Bug #5, UX #4, UX #5 | `t3/electron-wave-worker-fixes` | `50a9ddf17c07409f6efce34b6d10546c6798f8c8` | `1ef230924b8cf26ed0925e7004f0311435fb0043` |
| **W2** | Bug #1, Bug #3 (`Option 1.A` hook), UX #2, UX #3 | `t3/fix-attachment-ux-validation` | `a9a9b85e4e53fc325b35b5ef05ac7df70340f17a` | `756ee16f5eaf41330bcb5a0763ad1ad579e61c01` |
| **W3** | Bug #4 (runtime scan, Settings feedback, `DueReminderBanner`), UX #1 | `t3/fix-worker-w3-feedback-graph` | `2f578e9d011dc02ef3ed22e15c93d9be9048c2e1` | `8f213d4454a24d87521ee4330cdbe5451bced792` |
| **W4** | UX #6 (`lastProfileId`, cross-profile drafts, `todo profile use`, draft hint) | `t3/m85-profile-draft-awareness` | `8f005bcee45f61a99204306226432ef5c9456059` | `0c73838b54d014bf7a47746ad28c36823ca01705` |
| **Integration** | Merge `110a11993892813eb074ebda4cdf5d6f4e333979`, `<DueReminderBanner />` in `App.tsx`, test/harness alignment, docs | `surfaces/m85-staging` | `HEAD` on `surfaces/m85-staging` | Frozen on `surfaces/m85-staging` |

Pairwise file diff overlap across `W1`–`W4`: **0 files** (empty intersection).  
Cross-line fence (`packages/{domain,contract,store,sync,profiler}/**`, `apps/server/**`, `harness/ledger/**`): **0 files modified** (`CONTRACT_ID` `1dd4e89fdbdf48d63c326a53595c33335cf73fe63d5ef036244b21f479c2dd3c` bit-identical, `openapi.json` unchanged, all `46` baseline `schema-golden.test.ts` command hashes unchanged, `1,710/1,710` Ledger intact).

---

## 2. Delivered Fixes & UX Enhancements (`11 / 11`)

### Bugs (`Bug #1` – `Bug #5`)

1. **Bug #1 — False `"Offline (read only)"` & Tab-Specific Draft Copy:**
   - Decoupled `!canWrite` (offline) from unsaved draft (`dirty`), conflict (`hasConflict`), and `unknown` state via `resolveWriteBlock` / `sectionWriteBlockReason` / `buildDependencyEditing` / `buildAttachmentEditing` in `apps/electron/src/tasks/task-editor-sections.tsx` and callers in `apps/electron/src/tasks/task-editor.tsx` and `apps/electron/src/tasks/task-editor-tabs.tsx`.
   - Updated `apps/electron/src/tasks/attach-many-dialog.tsx` to distinguish offline read-only from connected unsaved drafts / conflicts.
   - Covered by unit/mutant tests in `apps/electron/src/tasks/task-editor.test.tsx`.

2. **Bug #2 — DevTools Unblocked by Browser & Asset Policy:**
   - Updated `apps/electron/desktop/browser-policy.ts` and `apps/electron/desktop/asset-policy.ts` to allow `devtools://` requests in `onBeforeRequest` and preserve DevTools CSP headers in `onHeadersReceived` while keeping the strict `file://` renderer allowlist, external `http(s)` refusal, and all `apps/electron/test/mutants.ts` path/origin markers intact.
   - Covered by tests in `apps/electron/test/desktop.test.ts`.

3. **Bug #3 — In-Place OS-Picked Attachments (`Option 1.A` Approved Difference):**
   - Updated `apps/electron/desktop/desktop-shell-paths.ts` and `apps/electron/src/tasks/attachment-native-hooks.ts` so regular existing local files **outside** `<dbDir>/attachments` can be opened (`md.obsidian` for `.md`/`.MD` with OS default fallback, OS default otherwise) and revealed in Finder (`shell.showItemInFolder`) **in-place**.
   - Preserved all security refusals: relative paths, `..` traversals, NUL bytes, symlinks (`lstat().isSymbolicLink()`), non-regular files, macOS bundle segments (`REFUSED_BUNDLE_SEGMENTS`), executable extensions (`REFUSED_EXECUTABLE_EXTENSIONS`), POSIX executable mode bits (`mode & 0o111`) on Open, and strict `<snapshotsRoot>/<uuid>.sqlite` containment in `resolveContainedSnapshotPath`.
   - Updated `apps/electron/test/desktop-shell-paths.test.ts` intentionally for Option `1.A` while keeping all security refusal assertions strict.

4. **Bug #4 — Reminder Delivery Scan, Alert Style, Settings Feedback, & Main-Window Banner:**
   - Fixed `detectReminderScanWindow` in `apps/electron/src/session/session-reminders.ts` so view-unchanged patches (`tasks`/`dependencies`/`graph`/`series` preserved) still trigger `pollRemindersForRange` even when `prev.catalog !== next.catalog` (e.g., overdue ticks carrying `ReminderFired`); tested in `apps/electron/src/session/session-reminders.test.ts`.
   - Added `NSUserNotificationAlertStyle = "alert"` in `scripts/package-electron-lib.ts` (`buildInfoPlistUpdates`).
   - Added inline delivery confirmation + macOS Notification Center / Focus guidance on **Send test notification** in `apps/electron/src/shell/notification-state.ts`, `use-notifications.ts`, and `notification-settings.tsx` (`notification-settings.test.tsx`).
   - Added `DueReminderBanner` (`apps/electron/src/shell/due-reminder-banner.tsx` + `notification-settings.css` + `due-reminder-banner.test.tsx`) and mounted `<DueReminderBanner controller={notifications} />` inside `DesktopApp` (`apps/electron/src/App.tsx`).

5. **Bug #5 — Non-Scratch `Todo-Next` `userData` Directory:**
   - Extracted `resolveDesktopUserDataPath` and invoked `app.setPath("userData", ...)` in `apps/electron/desktop/main.ts` before `app.whenReady()` so stock launches resolve `appData/Todo-Next` whenever not running under `--scratch` or explicit userData overrides; verified by `apps/electron/test/desktop-userdata.test.ts`.

### UX Improvements (`UX #1` – `UX #6`)

6. **UX #1 — Promoted `Copy as Mermaid` & Graph Sidebar Storytelling:**
   - Promoted `Copy as Mermaid` (`data-testid="dependency-graph-copy-mermaid"`) out of `<Collapsible>` into `apps/electron/src/graph/graph-story.tsx` (`GraphFlowStoryCard`) rendered prominently in `apps/electron/src/graph/graph-rail.tsx`, paired with blocker -> current task -> unlocks visual flow cues (`graph-presentation.ts`, `graph-story.css`, `graph-stage.css`).
   - Verified with `apps/electron/src/graph/graph-presentation.test.ts`, `graph-stage-view.test.tsx`, `graph-hygiene.test.ts`, and `harness/scripts/electron/m7-1-track3/live-scenarios.ts` (`m71-t3-dependencies-graph-drag` updated for `graph/graph-story.tsx`).

7. **UX #2 — Attachment Right-Click Context Menu (`@ui-sdk/react/menu`):**
   - Replaced inline `<HiddenValue>` path toggles on attachment rows (`apps/electron/src/tasks/attachment-row.tsx`) with `@ui-sdk/react/menu` (`Menu`, `MenuContextTrigger`, `MenuContent`, `MenuGroup`, `MenuGroupLabel`, `MenuItem`, `MenuSeparator`), exposing the full target path/URL plus `Copy path` / `Copy URL`, `Open`, `Reveal in Finder`, `Rename label`, and `Detach` with keyboard/Shift+F10 access and zero hand-rolled `role="menu"` attributes.

8. **UX #3 — Unsafe Attachment Validation & Blocked Rendering (Electron-Only):**
   - Extracted `apps/electron/src/tasks/attachment-validation.ts` (`304` lines) to keep `attachment-state.ts`, `attachments-panel.tsx`, `attachment-row.tsx`, and `attach-many-dialog.tsx` under `600` lines.
   - Rejects `file://`, non-`http(s)`, embedded `user:pass` credentials, relative/`..` traversal, NUL bytes, executable extensions, and macOS bundle segments cleanly across `attachment-compose.tsx`, `use-attachment-desktop.ts`, `attachment-state.ts`, and `attach-many-dialog.tsx`, and renders any pre-existing unsafe attachment row as blocked/non-clickable with visible reason (while allowing `Detach` and `Copy`) in `attachment-row.tsx`.
   - Zero changes to `packages/domain` (`validAttachmentLocation`) or `apps/server`. Tested by `apps/electron/src/tasks/attachment-validation.test.tsx`, `attachment-state.test.ts`, and `attachments-panel.test.tsx`.

9. **UX #4 — Purple `Todo.icon` Compilation in Packaging:**
   - Added `design/icon/Todo.icon/{icon.json,Assets/{1-back-card.svg,2-front-card.svg,3-check 2.svg}}` (verified clean of machine paths/emails).
   - Updated `scripts/package-electron.ts` and `scripts/package-electron-lib.ts` to compile `design/icon/Todo.icon` via `xcrun actool` into `Assets.car` + `Todo.icns`, remove stock `electron.icns`, set `CFBundleIconFile = "Todo"` and `CFBundleIconName = "Todo"` in `Info.plist`, and keep `--allow-dirty` offline packaging green (`apps/electron/test/package-electron.test.ts`).

10. **UX #5 — Monochrome Todo Menu Bar Template Tray Icon:**
    - Added `apps/electron/desktop/tray-icon.ts` rasterizing the Todo rounded-card + knockout checkmark silhouette into crisp 18×18 `@1x` and 36×36 `@2x` template PNG representations (`setTemplateImage(true)`) without external dependencies.
    - Updated `apps/electron/desktop/main.ts` and `apps/electron/desktop/tray-composer.ts` (`TRAY_TITLE = ""`, `TRAY_TOOLTIP = "Todo — Quick Add"`), updating `apps/electron/test/tray-composer.test.ts` within the `< 600`-line check (`595` lines) and adding `apps/electron/test/tray-icon.test.ts`.

11. **UX #6 — Last-Active Profile & Cross-Profile Draft Awareness (Electron + CLI):**
    - **Electron:** Persisted `lastProfileId` and `editorDrafts` (`{ taskId, title, updatedAt }`) backward-compatibly in `state.json` via `apps/electron/desktop/desktop-state-drafts.ts` + `desktop-state.ts`, exposed over `bridge.ts`/`preload.ts`/`ipc-native.ts`, auto-selected on relaunch in `apps/electron/src/session/session-profile-selection.ts` + `session-state-persistence.ts` + `session.ts`, and rendered `OtherProfileDraftBanner` (`apps/electron/src/shell/other-profile-draft-banner.tsx`) plus switcher/chooser draft badges (`navigation.tsx`, `App.tsx`, `use-cross-profile-drafts.ts`, `workspace-profile.ts`, `workspace.tsx`). Tested by `apps/electron/test/m85-ux6-profile-drafts.test.ts`, `desktop-native-wave7.test.ts`, and `desktop-wave7-glue.test.ts`.
    - **CLI:** Added `todo profile use [<name>] [--clear]` persisting `active_profile` in `0600` `<configDir>/cli-state.json` (`apps/cli/src/cli-state.ts`) and falling back to `"default"` when unset (`--profile` always takes precedence; `"profile use"` registered additively in `reference.ts`, `schema-golden.test.ts`, and `apps/cli/test/frame.test.ts`). Added read-only `apps/cli/src/desktop-draft-hint.ts` emitting a concise single-line **stderr** note in `--format md|table` when another Profile has unsaved desktop drafts in `Todo-Next/state.json` (never emitted on `--format json` stdout, zero filesystem writes on read-only paths). Tested by `apps/cli/test/m85-profile-use-and-draft-hint.test.ts`.

---

## 3. §9 Self-Review Summary

- **`server-core-structure`:** **N/A (Cross-Line Fence Verified Clean).** Zero files changed in `packages/{domain,contract,store,sync,profiler}`, `apps/server`, or `harness/ledger`. `CONTRACT_ID` (`1dd4e89fdbdf48d63c326a53595c33335cf73fe63d5ef036244b21f479c2dd3c`), `packages/contract/openapi.json`, `ConfigResponse`, and all `46` existing CLI schema golden hashes remain bit-identical.
- **`post-implementation-review`:**
  - **File-size & boundary discipline (`ADR-0013` / `ADR-0017`):** Every modified/new `.ts`/`.tsx` module respects the `< 600` line guideline (`session.ts` `585`, `workspace.tsx` `586`, `desktop-state.ts` `581`, `attachments-panel.tsx` `568`, `task-editor.tsx` `594`, `attachment-row.tsx` `549`, `attachment-state.ts` `570`, `attach-many-dialog.tsx` `569`, `graph-rail.tsx` `554`, `tray-composer.test.ts` `595`). `scripts/check-structure.ts` confirms zero headless-boundary or acyclic-import violations.
  - **ui-sdk & styling hygiene:** Attachment context menu uses `@ui-sdk/react/menu` (`MenuContextTrigger`, `MenuContent`, `MenuItem`, etc.); zero hand-rolled ARIA roles and zero forbidden CSS tokens (`--warning`/`--tint-warning`/`--popover`).
  - **Security & isolation:** All desktop path/link/symlink/bundle/executable guards remain intact under Option `1.A`; CLI draft-hint reads are strictly read-only with injected `{ home }`; packaged binaries/plist contain zero machine paths, personal emails, or hardcoded signing identities.

---

## 4. Verification Evidence

- **Full Repo Gate (`pnpm check`):** `biome check .`, `bun scripts/check-structure.ts`, `pnpm --filter @todo/contract openapi:check`, `pnpm typecheck`, and `pnpm test` **exited `0`** across all 9 workspaces (including `@todo/electron` `161/161` files / `1,149` tests, `@todo/cli` `68` passed | `1` skipped / `832` passed | `32` skipped, `@todo/harness` `124/124` files / `1,525` tests, `@todo/server` `30` passed | `56` skipped [packaged subset outside clean-clone], and all `packages/*`).
- **Packaged Suite Preflight:** `bun --no-install scripts/packaged/suite.ts check` -> `packaged: manifest ok: 76 files, 66 variables, 47 builds` (`exit 0`).
- **Live `verify-cli` (`.scratch/evidence/verify-cli-m85`):** `doctor.ts` (`ok: true`) + `verify.ts` -> `status: "pass"`, `stepsExecuted: 11`, `scratchCleaned: true`, `port14310Free: true`.
- **Live `verify-electron`:**
  - `light` / `wide` (`.scratch/evidence/verify-electron-m85-light-wide`): `status: "pass"`, `scrollWidth === clientWidth` (`1100 === 1100`), `devicePixelRatio: 2`, `theme: "light"`, `keychain` `verdict: "clean"`, `scratchCleaned: true`, `port14310Free: true`.
  - `dark` / `compact` (`.scratch/evidence/verify-electron-m85-dark-compact`): `status: "pass"`, `scrollWidth === clientWidth` (`393 === 393`), `devicePixelRatio: 2`, `theme: "dark"`, `keychain` `verdict: "clean"`, `scratchCleaned: true`, `port14310Free: true`.
- **Packaged `Todo.app` Bundle Verification (`.scratch/pkg-m85`):**
  - Compiled `design/icon/Todo.icon` via `xcrun actool`: `Contents/Resources/Assets.car` (`BOMStore`) and `Contents/Resources/Todo.icns` (`icns`) verified present; stock `electron.icns` verified removed.
  - `Contents/Info.plist`: `CFBundleIconFile = "Todo"`, `CFBundleIconName = "Todo"`, `NSUserNotificationAlertStyle = "alert"`, zero machine paths.

---

## 5. Handoff Summary (§13)

- **Verification:** Full `pnpm check` (`exit 0`), `scripts/packaged/suite.ts check` (`exit 0`), live `verify-cli` (`pass`), live `verify-electron` `light/wide` & `dark/compact` (`pass`, `keychain` `clean`), and scratch packaged `.app` icon/plist verification (`Todo.icon` + `NSUserNotificationAlertStyle="alert"`) all passed before freezing `surfaces/m85-staging` for `UI REVIEWER` visual gate & non-author Clean-Clone Gate #1.
- **Files changed:** `87` tracked files across `apps/electron/{desktop,src,test}`, `apps/cli/{src,test}`, `design/icon/Todo.icon`, `scripts/package-electron*.ts`, `harness/scripts/electron/m7-1-track3/live-scenarios.ts`, and `docs/units/{M8-5-checklist.md,M8-5-fix-wave.md}` (zero changes to PLATFORM or `harness/ledger/**`).
- **Known gaps / follow-ups:**
  - Owner hands-on stock walkthrough in `docs/units/M8-5-checklist.md` (Sections `1`–`4`, incl. Option `1.A` and Section `3.3`) remains `[ ]` for the owner's verification run after merge.
  - Native `UI REVIEWER` visual gate on frozen `surfaces/m85-staging` `HEAD^{tree}` and non-author `scripts/gate-clean-clone.sh` execute prior to L3 merge offer.
