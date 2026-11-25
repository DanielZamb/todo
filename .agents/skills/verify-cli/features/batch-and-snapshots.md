# Batch operations, attachments, snapshots, and diagnostics

Batch, attachment, snapshot, and diagnostics commands execute bulk mutations (`batch-edit`, `import`), attach/label/detach Task files/links/images, create/restore/prune database Snapshots, and inspect server health, traces, and CLI schemas.

## Sub-features

- `bulk-edit-import` previews and applies `batch-edit <file>` and `import <file>` with `--dry-run` and `--close-missing`.
- `attachments-cli` runs `attach`, `detach`, `label-attachment`, and `attach-many` for files, URIs, and images.
- `snapshots-cli` runs `snapshot create`, `list`, `show`, `restore [--dry-run]`, and `prune [--dry-run]`.
- `diagnostics-profiler` queries server diagnostics (`diagnostics [--follow]`, `top`) and profiler runs (`profiler ...`).
- `schema-man` prints frozen CLI JSON schemas (`schema --list`, `schema <cmd>`) and manual pages (`man <cmd>`).

## How to get to it (user POV)

- Run `todo batch-edit <file-or-dash> [--dry-run] --format json` or `todo import <file-or-dash> [--dry-run] [--close-missing] --format json`.
- Run `todo attach <task-id> --expected-version <N> --file <path>|--link <url> [--label <text>] --format json`, `todo detach ...`, `todo label-attachment ...`, or `todo attach-many --file <json>`.
- Run `todo snapshot create --reason <text> --format json`, `todo snapshot list --format json`, `todo snapshot restore <uuid> [--dry-run] --format json`, `todo snapshot prune [--dry-run] --format json`.
- Run `todo diagnostics --format json`, `todo schema --list`, or `todo man index`.

## Driving it with todo

Preconditions:

- Scratch server is running and authenticated with an Owner Session (`todo login`), since `snapshot` and `diagnostics` require Owner credentials.

- **Batch edit and Import.** Create a JSON batch payload targeting an existing Task (`version: 1`) and run `todo batch-edit - --dry-run --format json` then apply; run `todo import - --dry-run --format json` then apply with `[{"external_id":"ext-1","title":"Imported item","priority":"P2"}]`. Both exit `0` and `totals.rejected` is `0`.
- **Attachments lifecycle.** Run `todo attach <id> --expected-version <N> --link https://example.com/spec --label Spec --format json` (exit `0`), verify `todo show <id> --format json` lists the attachment, then detach it at the updated Version.
- **Snapshot create, preview restore, and restore.** Run `todo snapshot create --reason verify-cli --format json` (capture UUID), add a throwaway Task, run `todo snapshot restore <uuid> --dry-run --format json` (exit `0`), then `todo snapshot restore <uuid> --format json` (exit `0`) and confirm `todo list --format json` no longer shows the post-snapshot Task.
- **Diagnostics and schema registry.** Run `todo diagnostics --format json` (exit `0`) and `todo schema --list` (exit `0`, listing every registered CLI response schema).

## Gotchas

- `snapshot` and `diagnostics` commands require an Owner Session; scoped Access Tokens are refused with exit `3` (`forbidden`).
- `detach` rejects `--label` (use `label-attachment` to update labels); supplying unsupported flags fails early before store access with exit `2`.
- After `snapshot restore`, the database Generation changes: previously saved Task Versions or cursors must be refreshed before further writes.
- Passing `--file -` reads stdin once; do not combine `--file -` with `--password-stdin`.
