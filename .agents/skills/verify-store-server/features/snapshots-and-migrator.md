# Snapshots and Migrator

Snapshots and Migrator verifies whole-database Snapshot creation, inspection, dry-run vs real restore (including post-restore SSE `generation_changed` Reset and safety snapshot generation), prune dry-run, and the one-way `todo-server migrate` CLI workflow on a synthetic candidate-15 v7 store.

## Sub-features

- `snapshot-create-read` creates a named Snapshot (`POST /snapshots`), lists it (`GET /snapshots`), and reads its manifest (`GET /snapshots/:id`).
- `snapshot-restore-dry-run` previews restore (`dry_run: true`) without rolling back post-snapshot Tasks.
- `snapshot-restore-real` restores (`dry_run: false`), creates a `safety_snapshot`, removes post-snapshot Task `Z` (`404`), advances `generation`, and emits `event: reset` (`generation_changed`) on stale Cursor resume.
- `snapshot-prune-dry-run` previews pruning (`POST /snapshots/prune` with `dry_run: true`).
- `migrator-synthetic-v7` runs `todo-server migrate` inside `sandbox-exec` on a synthetic candidate-15 v7 SQLite store in `DARWIN_USER_TEMP_DIR`: `--dry-run`, real migration (`schema_version: 10`, `VACUUM INTO` baseline snapshot, `sessions_omitted: 1`, unchanged source), `--verify-only`, and fail-closed repeat exit `2`.

## How to get to it (user POV)

- Owners manage whole-database Snapshots via `/snapshots`, `/snapshots/:id/restore`, and `/snapshots/prune`.
- Cutover runs `todo-server migrate --source <abs-path> --target <abs-path>` in `--dry-run`, execute, and `--verify-only` modes.

## Driving it with verify-store-server

Preconditions:

- `verify-store-server launch --json` succeeded and `doctor` exited `0`.
- `sandbox-exec` profile path (`state.sandboxProfilePath`) and `state.binaryPath` exist.

- **Create and inspect Snapshot.** Run `bun --no-install .agents/skills/verify-store-server/scripts/verify.ts drive --state <state.json> --feature snapshots-and-migrator --json`. Driver posts `POST /snapshots` (`{"reason":"verify-checkpoint"}` -> `200`, captures `snapId`), verifies `GET /snapshots` and `GET /snapshots/<snapId>`, and records `preRestoreCursor` from `GET /profiles/<profile>/patches`.
- **Dry-run and real restore.** Driver creates Task `Z` (`"Post-snapshot ephemeral"`), runs `POST /snapshots/<snapId>/restore` with `{"dry_run":true}` (Task `Z` remains `200`), then runs `{"dry_run":false}` (`200`, `safety_snapshot !== null`, `generation !== "initial"`). Driver verifies `GET /profiles/<profile>/tasks/<Z>` returns `404` and resuming `GET /profiles/<profile>/patches` with `Last-Event-ID: <preRestoreCursor>` returns `event: reset` (`reason: "generation_changed"`).
- **Prune dry-run.** Driver calls `POST /snapshots/prune` with `{"dry_run":true}` (`200`, `dry_run: true`).
- **Synthetic v7 migration.** Driver builds an ephemeral candidate-15 v7 fixture inside `DARWIN_USER_TEMP_DIR` (`vsrv-mig-*`) and runs `<binary> migrate` under `sandbox-exec`: `--dry-run` (exit `0`, target absent), execute `--json` (exit `0`, `target.schema_version === 10`, `source.unchanged === true`, `baseline_snapshot.reason === "post-migration"`), `--verify-only --json` (exit `0`, `mode: "verify_only"`), and repeat migrate on populated target (exit `2`). Driver removes `vsrv-mig-*` immediately in `finally`.

## Gotchas

- Never point `todo-server migrate` at any user's real database directory; always generate a disposable synthetic v7 fixture inside `DARWIN_USER_TEMP_DIR`.
- `migrator-receipt.json` checks that zero raw passphrase/token/session secrets appear in the receipt JSON.
- `todo-server migrate` refuses to overwrite a non-empty target (`exit 2`); each repeat test expects that fail-closed refusal.
