# Store & server verification map

This directory is the maintained source for verifying the Todo store, HTTP API, SSE feed, Snapshot restore, and one-way migrator through the compiled `todo-server` binary. Read this index before driving a feature, then follow the matching recipe.

## Baseline preconditions

- Compiled `.scratch/bin/todo-server` and sibling `.scratch/bin/libtodo-sqlite3.dylib` exist (or `--bin` points to a compiled `todo-server` beside `libtodo-sqlite3.dylib`).
- Server runs inside `/usr/bin/sandbox-exec` with the Section-5 isolation profile (`scripts/packaged/isolation.ts` + `scripts/packaged/isolation.sb`).
- `HOME`, `TMPDIR`, and `TODO_DB` sit inside a disposable `vsrv-*` directory under `$(getconf DARWIN_USER_TEMP_DIR)`, never inside the repo or any user Todo directory.
- `TODO_PORT=0` binds an ephemeral loopback port (never `4310` or `14310`).
- `verify-store-server doctor --state <state.json>` passes (`exit 0`) before driving features.

## Driving conventions

- Never drive an instance not launched by your current verification run.
- Always pair write verification with an independent readback (`GET`, `history/with-actors`, SSE frame, or read-only `bun:sqlite` query).
- Redact every ephemeral passphrase, `ses_*`, and `tok_*` secret before persisting `http-transcript.json` or any evidence artifact.
- Always run `cleanup` (or use `verify.ts all`) even after a failed drive so no process group or `vsrv-*` temp folder is stranded.
- Never remove `.scratch/verify-store-server/<run-id>/` during cleanup.

## Proof and skip reporting

- A feature passes only when HTTP statuses, JSON payload fields, SSE frames, SQLite readback, and clean shutdown all match expected values without skipping assertions.
- Record `state.json`, `doctor.json`, `http-transcript.json`, `sse-trace.json`, `migrator-receipt.json`, `sqlite-readback.json`, and `shutdown.json` in the evidence directory.
- If a compiled binary or prerequisite is absent, stop cleanly with `doctor` / `launch` diagnostics rather than skipping checks or targeting another running server.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible store/server behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists how clients or operators reach the endpoints or subcommands.
3. `Driving it with verify-store-server` starts with `Preconditions:` and uses labeled bullets pairing each action with an exact command and observable result.
4. `Gotchas` lists traps that can invalidate or contaminate a verification run.

## Features

- [Health and Auth](./health-and-auth.md) covers `/health`, `/openapi.json`, Origin admission rejection, Session sign-in, scoped Access Tokens, Diagnostics access, and revocation.
- [Tasks and OCC](./tasks-and-occ.md) covers Task creation, readback, Versioned edits, `409` OCC conflicts, History actor attribution, status transitions, and delete.
- [Dependencies and SSE](./dependencies-and-sse.md) covers DAG edge addition, cycle and blocked-task `422` refusals, `/graph`, live `/patches` Bootstrap/Patch/Resume/Reset, and `/events`.
- [Snapshots and Migrator](./snapshots-and-migrator.md) covers Snapshot creation/listing/show, dry-run vs real restore with `generation_changed` Reset, prune dry-run, and one-way legacy v7 migration.
