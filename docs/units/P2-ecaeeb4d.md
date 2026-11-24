# P2 ecaeeb4d: Electron Attachments authoring, image upload/preview, and batch attach

P2 Task `ecaeeb4d`, branch `surfaces/p2-ecaeeb4d-electron-attachments` cleanly off `main` `01af4f8e`.

**Status:** complete in code, schema/intent wiring, `I18` census update, isolated Vitest tests, and 16/16 isolated Vitest mutants under §10 strictly lease-free & zero-compile hold; awaiting §9 review and post-hold clean-clone gate + packaged visual check.
**Proof levels (§8):** **logic passes** (unit tests across `@todo/client-core`, `@todo/electron`, `interaction-producers.test.ts`, `pnpm test:port-free`, and 16/16 isolated Vitest mutants killed with byte-for-byte restore). **"Used for real"** and **"Looks right in a capture"** are deferred until the §10 hold lifts (`pnpm check`, clean-clone gate, packaged Electron launch, and `design/README.md` capture comparison).

---

## What it does

- **Client-core batch report settlement (`packages/client-core/src/intents.ts`):**
  - Recognizes `AttachManyReport` replies with `isAttachManyReply = Schema.is(AttachManyReport)` without overloading `AddedDependency`/`RemovedDependency`.
  - Settles `dry_run` or zero-mutation `AttachManyReport` replies (no `operation_position`) immediately as `{ kind: "unchanged", attachMany }`, holds committed mutations with `operation_position` until `advance(through, ...)` covers them (`{ kind: "settled", operation_position, attachMany }`), and preserves `attachMany` across `transfer(true)` reconnect carry-over.
- **Fenced image reads (`apps/electron/src/session/session-view.ts`, `apps/electron/src/session/session.ts`):**
  - Moves view helpers (`readHistory`, `visibleRecoveryFor`, view/history types) and adds `loadFencedAttachmentImage` in `session-view.ts` so `session.ts` stays at `597` lines (`< 600`) with all `17/17` `auth-rule-removals.ts` + `task-rule-removals.ts` markers intact.
  - Exposes `session.readAttachmentImage(profile, task, attachment, options)` fenced pre- and post-request by active profile view, `reconnecting`/`signingOut`, scope identity, Task membership, and `AbortSignal`.
- **Attachment commands & pure state (`apps/electron/src/tasks/attachment-commands.ts`, `attachment-state.ts`, `attachment-interactions.ts`):**
  - Wires all 5 mutating Attachment operations (`attachToTask`, `detachFromTask`, `labelTaskAttachment`, `uploadTaskImage` with `UploadAttachment.data`, and `attachManyTasks`) alongside `session.readAttachmentImage`.
  - Validates link URIs, absolute file/image paths, names/labels (`<= 200`), image MIME types (`png`/`jpeg`/`gif`/`webp`), and `20 MiB` ceiling; provides chunked browser-safe `bytesToBase64` and `imageDataUrl`.
  - Snapshots the drawn View-Version (`captureAttachmentDrawn`, `captureAttachManyDrawn`), detects background drift (`hasAttachmentSnapshotDrifted`, `hasAttachManyDrifted`), and guarantees every single-Task write and `buildAttachManyRequest` item carries drawn `from_version`, never silently advancing to a drifted live Version.
- **Interactive Attachments UI (`apps/electron/src/tasks/attachments-panel.tsx`, `attachment-row.tsx`, `attachment-compose.tsx`, `attach-many-dialog.tsx`, `attachments.css`):**
  - Preserves `<dl><div data-attachment-id=...><dt>...</dt><dd>...</dd></div></dl>` and `<HiddenValue>` reveal switches in `<AttachmentRow>` while adding inline label editing, **Detach**, and on-demand **Preview image** (`<img>` via fenced `session.readAttachmentImage` + `AbortController` cleanup on unmount/Task change).
  - `<AttachmentCompose>` adds kind-switched (`link`/`file`/`image`) target + optional name/label authoring and an upload dropzone supporting file picker, drag-drop, and paste (`attachLink`, `attachFile`, `dropImage`, `pasteImage`).
  - `<AttachManyDialog>` / `<AttachManyDialogBody>` supports queued attachments, Task selection, **Preview** (`dry_run: true`) & **Apply** (`dry_run: false`) with per-row outcome badges (`attached`, `unchanged`, `rejected` with version/conflict message) and explicit Reload recovery on drift or `unknown`/`stale_scope`.
  - Uses existing theme CSS variables only in `attachments.css` (zero `--warning` / `--tint-warning`).
- **Task editor wiring (`task-details-values.tsx`, `task-detail-tabs.tsx`, `task-editor.tsx`):**
  - Passes `attachments={dependencyEditing}` in both Wide (`TaskDetailTabs`) and Compact (`TaskDetails`) views while keeping read-only `<AttachmentsValue>` fallback whenever `attachments` is omitted. `WriteAlerts` in `task-editor.tsx` delegates to `writeErrorText(state)`, keeping `task-editor.tsx` at `868` lines (`<= 881` baseline).
- **`I18` interaction census (`harness/fixtures/interaction-producers/census.tsv`, `harness/test/interaction-producers.test.ts`):**
  - Claims all 9 genuinely emitted `I18` subtypes (`attachFile`, `attachLink`, `pasteImage`, `dropImage`, `labelAttachment`, `detach`, `previewAttachments`, `applyAttachments`, `previewImage`), lowering `pinnedGaps` from `178` to `169` while leaving unbuilt `openAttachment` and `revealAttachment` honestly marked `gap`.

---

## Production line counts

| File | Lines | Budget |
| --- | ---: | --- |
| `packages/client-core/src/intents.ts` | 375 | `< 600` |
| `apps/electron/src/session/session.ts` | 597 | `< 600` |
| `apps/electron/src/session/session-view.ts` | 141 | `< 600` |
| `apps/electron/src/tasks/attachment-commands.ts` | 83 | `< 600` |
| `apps/electron/src/tasks/attachment-interactions.ts` | 11 | `< 600` |
| `apps/electron/src/tasks/attachment-state.ts` | 375 | `< 600` |
| `apps/electron/src/tasks/attachment-row.tsx` | 142 | `< 600` |
| `apps/electron/src/tasks/attachment-compose.tsx` | 188 | `< 600` |
| `apps/electron/src/tasks/attachments-panel.tsx` | 551 | `< 600` |
| `apps/electron/src/tasks/attach-many-dialog.tsx` | 459 | `< 600` |
| `apps/electron/src/tasks/attachments.css` | 182 | `< 600` |
| `apps/electron/src/tasks/task-details-values.tsx` | 305 | `< 600` |
| `apps/electron/src/tasks/task-detail-tabs.tsx` | 170 | `< 600` |
| `apps/electron/src/tasks/task-editor.tsx` | 868 | `<= 881` baseline |

---

## Isolated Vitest mutants (16/16 killed, 0 survivors)

Verified via `.scratch/p2-ecaeeb4d/run-mutants.ts` with byte-for-byte file restoration:

| # | Target module & mutation | Killing suite | Outcome |
| ---: | --- | --- | --- |
| 1 | `intents.ts`: skip `dry_run` `AttachManyReport` unchanged shortcut | `packages/client-core/test/intent-attach-many.test.ts` | KILLED |
| 2 | `intents.ts`: drop `attachMany` on settled reply | `packages/client-core/test/intent-attach-many.test.ts` | KILLED |
| 3 | `intents.ts`: drop `attachMany` during `transfer(true)` carry-over | `packages/client-core/test/intent-attach-many.test.ts` | KILLED |
| 4 | `session-view.ts`: drop pre-request profile fence in `loadFencedAttachmentImage` | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |
| 5 | `session-view.ts`: drop pre-request task existence check | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |
| 6 | `session-view.ts`: drop post-request abort signal fence | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |
| 7 | `session-view.ts`: drop post-request scope identity check | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |
| 8 | `attachment-state.ts`: allow control characters in link URL | `apps/electron/src/tasks/attachment-state.test.ts` | KILLED |
| 9 | `attachment-state.ts`: bypass `>20 MiB` upload ceiling | `apps/electron/src/tasks/attachment-state.test.ts` | KILLED |
| 10 | `attachment-state.ts`: ignore task version change in `hasAttachmentSnapshotDrifted` | `apps/electron/src/tasks/attachment-state.test.ts` | KILLED |
| 11 | `attachment-state.ts`: corrupt `from_version` in `buildAttachManyRequest` | `apps/electron/src/tasks/attachment-state.test.ts` | KILLED |
| 12 | `attachment-commands.ts`: wrong `from_version` in `attachToTask` | `apps/electron/src/tasks/attachment-commands.test.ts` | KILLED |
| 13 | `attachment-commands.ts`: omit `null` label in `labelTaskAttachment` | `apps/electron/src/tasks/attachment-commands.test.ts` | KILLED |
| 14 | `attachment-row.tsx`: suppress image Preview button on image rows | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |
| 15 | `attachments-panel.tsx`: drop Reload button on `unknown` outcome | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |
| 16 | `attach-many-dialog.tsx`: hide rejected row `data-state` attribute | `apps/electron/src/tasks/attachments-panel.test.tsx` | KILLED |

---

## Deferred post-hold verification

- Full `pnpm check` and `scripts/gate-clean-clone.sh <sha>` once the §10 disk/lease hold lifts.
- Packaged Electron end-to-end journey for `I18` single-task attach/detach/label/upload/image-preview and `AttachManyDialog` preview/apply, plus light/dark visual audit against `design/README.md`.

## L2 SURFACES integration review (§9)

- **Reviewed timestamp:** `2026-11-24 07:54:37 -0500`
- **Reviewed commit / tree:** `42bd3a31f2344a252138e7dbb0759c391bf626f4` (tree `1dbf1527aa565d69a7666d7c195629d837fb013e`) merged `--no-ff` onto `surfaces/offer-p2-ecaeeb4d` off `line/surfaces` (`2089c32146ad7eac38a1614ab38cbf0eb447133f`).
- **Proof level:** `logic passes` (strictly lease-free & zero-compile under active §10 batch hold; packaged gate & `design/README.md` capture audit deferred until hold lift).
- **§9 checks passed:**
  - **`@todo/client-core` (`packages/client-core/src/intents.ts`):** `isAttachManyReply = Schema.is(AttachManyReport)` settles dry-run and zero-mutation replies without `operation_position` immediately as `unchanged` carrying `attachMany`, holds committed replies until `advance(through)` covers `operation_position`, and preserves `attachMany` across `transfer(true)`.
  - **Fenced image reads (`apps/electron/src/session/session-view.ts`, `session.ts`):** `loadFencedAttachmentImage` checks active profile view, `reconnecting`/`signingOut`, scope identity, Task membership, and `AbortSignal` both pre- and post-request; `imageDataUrl` restricts previews to the 4 allowed `ImageMime` types; `session.ts` stays at `597` lines (`< 600`) with all `17/17` removal markers intact.
  - **Version-seen invariant & UI (`attachment-commands.ts`, `attachment-state.ts`, `attachment-row.tsx`, `attachment-compose.tsx`, `attachments-panel.tsx`, `attach-many-dialog.tsx`, `attachments.css`):** Single-Task and batch Attachment writes carry the drawn `from_version` (never the live Version after background drift), render explicit drift banners + `Reload`, validate `> 20 MiB` image uploads and invalid link URLs, preserve `<dl>` + `<HiddenValue>` structure, keep `task-editor.tsx` at `868` lines (`<= 881` baseline), use theme tokens only (zero `--warning`/`--tint-warning`), and claim all 9 genuinely emitted `I18` rows (`pinnedGaps 178 -> 169`) while keeping unbuilt `openAttachment` and `revealAttachment` as honest `gap`s.
  - **Hygiene & testing:** All new/touched production files `< 600` lines (`task-editor.tsx` `868 <= 881`), zero absolute machine paths, `16/16` isolated Vitest mutants killed.
- **Minor non-blocking cleanup for post-hold stack integration:** In `apps/electron/src/tasks/attachments-panel.tsx`, validate/clamp the fallback `file.name.trim()` against `MAX_NAME` (`200`) before `uploadTaskImage` (currently only explicit `nameText` is pre-checked client-side; an oversized filename safely hits server `400`).
- **Stack-assembly overlap note:** `packages/client-core/src/intents.ts` overlaps with `surfaces/offer-p2-d4d14492` (`bulkReport`) and `surfaces/offer-p2-8264c2a6` (`batchEdges`); `apps/electron/src/session/{session.ts,session-view.ts}` overlaps with `surfaces/offer-p2-fd2230fc` and `surfaces/offer-p2-ca7156d3`; `apps/electron/src/tasks/task-editor.tsx` overlaps with `surfaces/offer-p2-ca7156d3` and `surfaces/offer-p2-8264c2a6`; plus `harness/fixtures/interaction-producers/census.tsv` and `harness/test/interaction-producers.test.ts`.
