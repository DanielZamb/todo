# P2 1ba7ce3b — M6-1 CLI: attachment image upload and download

**Branch:** `surfaces/p2-1ba7ce3b-cli-attachment-images` (off `main` at `01af4f8e87deeb450ff4223ffe2ebff5ddbdcdd4`)  
**Proof level:** `logic passes` (§10 batch hold: strictly lease-free and zero-compile checks only; compiled `todo` binary, `pnpm compile`, `gate-clean-clone.sh`, and port-`14310` live runs held until after batch hold).

## Scope

Implemented the two HTTP image attachment CLI commands aligned with `tasks.uploadAttachment` and `tasks.attachmentImage`:

- `todo upload-attachment <task-id> <file> [--mime <mime>] [--name <text>] [--label <text>] [--expected-version <N>]`
  - Infers MIME type from `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` or validates explicit `--mime image/png|image/jpeg|image/gif|image/webp`.
  - Validates local readability, non-empty size, `<= 20 MiB` (`ATTACHMENT_IMAGE_LIMIT`), optional `--name` / `--label` bounds (`1..200`), and positive integer `--expected-version` before opening a server connection.
  - Resolves `--expected-version` automatically via `tasks.show` when omitted, calls `tasks.uploadAttachment`, translates 422 `InvalidTask` `"validation"` / `InvalidTaskInput` to exit `2`, 409 Conflict to exit `4` with latest Task receipt, and 404/403 refusals cleanly.
  - Prints JSON through frozen `UploadAttachmentResponse15` (`generated_at`, `task: { id, version, attachments }`, optional `operation_position`; Ledger single `version`, no `row_version` or `entity_version`) and human formats (`md`, `table`) via `receiptView(..., "inspect")`.
- `todo attachment-image <task-id> <attachment-id> [--output <path>]`
  - Fetches `tasks.attachmentImage` (`AttachmentImage`), verifies non-empty canonical base64 (`decodeImageBytes`, exit `1` `invalid_response` on empty or malformed data before touching disk), and either writes raw binary bytes to `--output <path>` or renders stdout (`json` via frozen `AttachmentImageResponse15`, `md`, or `table`).
  - Disambiguates 404 `"Managed image not found"` / `"Attachment not found"` (with `details: undefined`) to exit `3` `"Managed image not found; read todo show <id>"` / `"Attachment not found; read todo show <id>"`, while preserving Task-with-details 404 -> `taskNotFound` and bare `"Task not found"` (`profile_absent`) -> `profileNotFound`.

## Files

- `packages/contract/src/index.ts` — pre-approved by L2 PLATFORM (`2026-11-24 08:10:22 -0500`): added ONLY `UploadAttachment` to the `@todo/domain` re-export block (no changes to `packages/contract/src/http/**`, `openapi.json`, `CONTRACT_ID`, `packages/profiler`, `apps/cli/src/command-names.ts`, or `harness/`).
- `apps/cli/src/attachment-image-shape.ts` (`312` lines) — `UploadAttachmentResponse15`, `uploadAttachmentResponse15`, `AttachmentImageResponse15`, `attachmentImageResponse15`, `ATTACHMENT_IMAGE_LIMIT`, `AttachmentIdSchema`, `prepareUploadInput`, `decodeImageBytes`, `renderAttachmentImage`, `attachmentImageGuides`.
- `apps/cli/src/attachment-image-commands.ts` (`239` lines) — `attachmentImageCommands(host, io?)`.
- `apps/cli/src/argv.ts` (`264` lines) — added `--mime` and `--name` to `valueFlags`.
- `apps/cli/src/task-commands.ts` (`19` lines) — mounted `attachmentImageCommands`.
- `apps/cli/src/reference.ts` (`497` lines) — manual entries, response schemas, `upload-attachment-input` schema, credential and concurrency rules.
- Tests:
  - `apps/cli/test/attachment-image-commands.test.ts`
  - `apps/cli/test/projection-attachment-images.test.ts`
  - `apps/cli/test/command-categories.test.ts` (`outsideVocabulary` accounting for `upload-attachment` and `attachment-image`)
  - `apps/cli/test/profile-scope.test.ts` (`attachment-image` on `tasks.attachmentImage`)
  - `apps/cli/test/read-only.test.ts`
  - `apps/cli/test/frame.test.ts`
  - `apps/cli/test/schema-golden.test.ts`

## Pinned Schema Digests

- `attachment-image`: `3f436ebd35022194bee17f5f82d2b1222bab3e46b413975a575d09714d1c0fb5`
- `upload-attachment`: `0474657a53b5557b67b007cccc29c46b28f10dc8ee3f677250e7b7e6ff395755`
- `upload-attachment-input`: `b73cdcf5c215cf91a9bc234e66807e05ca11f5e6336a5357b5681502885087cf`

## Verification & Mutation Checks (Strictly Lease-Free / Zero-Compile)

- `pnpm exec biome check .`: passed (`1412` files checked, `0` errors)
- `bun scripts/check-structure.ts`: passed (`9` workspaces, `harness`, `2425` tracked files)
- `pnpm --filter @todo/contract test`: passed (`10/10` files, `56 passed | 1 skipped (57)`)
- `pnpm typecheck`: passed (`10` workspace projects + `tsconfig.scripts.json`)
- `pnpm --filter @todo/cli test`: passed (`24 passed | 1 skipped (25)` files, `451 passed | 25 skipped (476)`; binary `read-only-home.test.ts` intentionally skipped under zero-compile hold)
- `pnpm test:port-free`: passed (`97/97` files, `1344/1344` tests)
- Isolated Vitest mutants on `attachment-image-shape.ts` and `attachment-image-commands.ts`: **8/8 killed** (clean restore verified):
  - `M1`: empty file check bypassed (`attachment-image-shape.ts`) -> killed
  - `M2`: 20 MiB limit raised (`attachment-image-shape.ts`) -> killed
  - `M3`: canonical base64 round-trip check omitted (`attachment-image-shape.ts`) -> killed
  - `M4`: `operation_position` dropped from `uploadAttachmentResponse` (`attachment-image-shape.ts`) -> killed
  - `M5`: `"Managed image not found"` 404 branch disabled (`attachment-image-commands.ts`) -> killed
  - `M6`: 422 `InvalidTask` `"validation"` branch bypassed (`attachment-image-commands.ts`) -> killed
  - `M7`: `--expected-version` `>= 1` check relaxed (`attachment-image-commands.ts`) -> killed
  - `M8`: `--output` `io.writeBytes` skipped (`attachment-image-commands.ts`) -> killed
