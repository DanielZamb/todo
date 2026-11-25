---
name: verify-store-server
description: Verify the compiled Todo store, HTTP API, SSE feed (patches and legacy events), Snapshot restore, and one-way legacy migrator under the Section-5 sandbox-exec isolation profile on an ephemeral port and scratch HOME. Use whenever verifying server persistence, OCC conflicts, dependency DAG rules, SSE sync/resumption, snapshots, or migration end-to-end.
---

# Verify Todo Store & Server

This skill launches the compiled `todo-server` binary (with its vendored `libtodo-sqlite3.dylib` SQLite `3.54.1` Engine sidecar) inside macOS `sandbox-exec` using the repo's Section-5 isolation profile (`scripts/packaged/isolation.ts` and `scripts/packaged/isolation.sb`), binds an ephemeral loopback port (`TODO_PORT=0`), provisions a scratch Profile and Owner passphrase over the `.sock` framing protocol, verifies process and database health, drives HTTP/SSE/snapshot/migrator behavior on synthetic scratch data, captures durable proof artifacts, and cleans up only run-owned processes and temp directories.

## Launch

### 1. Build or reuse the compiled server and SQLite sidecar

Compiled artifacts live in `.scratch/bin/` (`libtodo-sqlite3.dylib` beside `todo-server`). If absent, build offline (only when no peer holds a `14310` bench/compile lock):

```sh
pnpm --filter @todo/server build
```

Or pass an already-built binary path with `--bin <path-to-todo-server>` (its resolved directory must contain `libtodo-sqlite3.dylib`).

### 2. Start the sandboxed ephemeral server

```sh
bun --no-install .agents/skills/verify-store-server/scripts/verify.ts launch --json
```

`launch` does the following automatically:
- Creates an isolated runtime directory `vsrv-*` under `$(getconf DARWIN_USER_TEMP_DIR)` containing `h/` (`HOME`), `t/` (`TMPDIR`), and `d/t.db` (`TODO_DB`, kept short so `<db>.sock` stays well below macOS's 104-byte Unix socket path limit).
- Renders the Section-5 `sandbox-exec` profile via `scripts/packaged/isolation.ts` (`PROFILE_SHA256 = 7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7`).
- Spawns `/usr/bin/sandbox-exec -f <profile.sb> <todo-server>` in its own detached process group (`PGID === PID`) with `TODO_PORT=0` and `TODO_DIAGNOSTICS_RECORDING=0`.
- Reads the stdout ready JSON line (`name`, `build`, `state: "ready"`, `engine.version`, `port`), rejects `4310` or `14310`, provisions a scratch profile (`work`) with an ephemeral 32-byte passphrase over `<db>.sock`, signs in via `POST /auth/sessions`, checks `GET /health`, and writes `<evidenceDir>/state.json` (zero secrets) plus `<runtimeDir>/auth.json` (`0600`).

To run the full lifecycle (`launch` -> `doctor` -> `drive` -> `cleanup`) in one guarded command that always tears down the server on error:

```sh
bun --no-install .agents/skills/verify-store-server/scripts/verify.ts all --json
```

## Doctor

Run the read-only health check against a launched instance before driving features:

```sh
bun --no-install .agents/skills/verify-store-server/scripts/verify.ts doctor \
  --state .scratch/verify-store-server/<run-id>/state.json \
  --json
```

Doctor verifies:
- Recorded `port` is non-reserved (never `4310` or `14310`).
- `/bin/ps` confirms `pid` and `pgid` are alive.
- `/usr/sbin/lsof` confirms `state.pid` owns the `TCP:LISTEN` socket on `state.port`.
- `GET /health` returns HTTP `200`, `X-Todo-Contract-Major: 1`, `service: "todo-server"`, and matching `build`.
- Startup Engine version equals `3.54.1`.
- `state.dbPath` resolves inside `DARWIN_USER_TEMP_DIR` and outside the repository checkout.
- Direct read-only SQLite inspection (`new Database(dbPath, { readonly: true })`, plain path with `SQLITE_USE_URI=0` safety) confirms `PRAGMA user_version = 10`, `PRAGMA application_id = 1414480975` (`0x544f444f`), and `PRAGMA journal_mode = wal`.
- `GET /auth/session` with the ephemeral Owner Session returns `200`, `cache-control: no-store`, `kind: "session"`, and no leaked secret fields.

Doctor writes `<evidenceDir>/doctor.json` and exits `0` only if every check passes.

## Drive

Drive all four feature suites or a single feature against a healthy instance:

```sh
bun --no-install .agents/skills/verify-store-server/scripts/verify.ts drive \
  --state .scratch/verify-store-server/<run-id>/state.json \
  --feature all \
  --json
```

Supported `--feature` values:
- `all`: runs all four recipes sequentially.
- `health-and-auth`: `/health`, `/openapi.json`, Origin/CORS refusal (`403`), session sign-in + `/auth/session`, read-only token scoping + `/diagnostics` session-only guard, token revocation + `401`.
- `tasks-and-occ`: create/show/edit with Version increment, stale OCC CAS conflict (`409` returning `latest`), History actor attribution of both committed and rejected writes, `complete`/`reopen` transitions, and `delete` with `from_version`.
- `dependencies-and-sse`: DAG edge creation (`depend`), live `GET /profiles/:profile/patches` Bootstrap + Patch stream with predecessor Cursor chain, cycle refusal (`422 dependency_cycle`), blocked-task completion refusal (`422 blocked`), `/graph` remaining energy & ancestors, `Last-Event-ID` Cursor resume without duplicate Bootstrap, invalid Cursor `reset` (`cursor_invalid`), and legacy `GET /profiles/:profile/events` stream.
- `snapshots-and-migrator`: Snapshot create/list/show, dry-run vs real restore with `generation_changed` Reset on SSE stream, prune dry-run, and one-way `todo-server migrate` (`--dry-run`, real migration with `VACUUM INTO`, `--verify-only`, and fail-closed exit `2` repeat refusal) on a synthetic v7 legacy fixture inside `DARWIN_USER_TEMP_DIR`.

See [features/README.md](./features/README.md) for the user-POV recipe map.

## Evidence

Every run writes durable, secret-redacted proof artifacts under `.scratch/verify-store-server/<run-id>/` (or `--evidence-dir <dir>`):

- `state.json`: run metadata, PID/PGID, ephemeral port, Section-5 profile SHA-256, Engine version, log paths (no secrets).
- `server.stdout.log` & `server.stderr.log`: raw server process output.
- `doctor.json`: read-only health, SQLite pragma, and listener ownership report.
- `http-transcript.json`: ordered HTTP method/path/status/headers/body log with every passphrase, session, and token redacted to `"[REDACTED]"`.
- `sse-trace.json`: captured Bootstrap, Patch, Resume, Reset, and Legacy Change frames.
- `migrator-receipt.json`: dry-run stdout, full migration JSON receipt, verify-only JSON receipt, and repeat-refusal exit code from the synthetic v7 fixture (zero PII).
- `sqlite-readback.json`: post-drive read-only SQLite table counts (`profiles`, `op_log`, `tasks`, `task_dependencies`, `snapshots`) and pragmas.
- `drive-summary.json`: per-feature pass/fail results.
- `shutdown.json`: signal sent, clean exit status, post-stop `ps`/`lsof` zero-orphan confirmation.

Cleanup **never** deletes `.scratch/verify-store-server/<run-id>/`.

## Cleanup

Tear down only the run's recorded PGID and runtime temp directory while keeping all evidence:

```sh
bun --no-install .agents/skills/verify-store-server/scripts/verify.ts cleanup \
  --state .scratch/verify-store-server/<run-id>/state.json \
  --json
```

Cleanup sends `SIGTERM` to `-state.pgid` (escalating to `SIGKILL` after 5s only if needed), confirms zero processes in `state.pgid` via `/bin/ps` and zero listeners on `state.port` via `/usr/sbin/lsof`, writes `shutdown.json`, and deletes ONLY `state.runtimeDir` via `sh scripts/remove-scratch.sh <runtimeDir> vsrv-`. It then asserts `state.evidenceDir` and `shutdown.json` still exist.

## Helpers

- `.agents/skills/verify-store-server/scripts/verify.ts`: main CLI entrypoint.
  - `launch [--bin <path>] [--profile <name>] [--evidence-dir <dir>] [--run-id <id>] [--json]`
  - `doctor --state <state.json> [--json]`
  - `drive --state <state.json> [--feature all|health-and-auth|tasks-and-occ|dependencies-and-sse|snapshots-and-migrator] [--json]`
  - `cleanup --state <state.json> [--json]`
  - `all [--bin <path>] [--profile <name>] [--feature all|...] [--evidence-dir <dir>] [--run-id <id>] [--json]`
  - `--help`: prints CLI help and exits `0` without spawning processes or binding ports.
- `.agents/skills/verify-store-server/scripts/runtime.ts`: Section-5 sandbox launch, `.sock` provisioning, `doctor`, and PGID-scoped `cleanup`.
- `.agents/skills/verify-store-server/scripts/recipes.ts`: executable HTTP, OCC, DAG/SSE, Snapshot, and Migrator feature drivers + secret redaction.
- `.agents/skills/verify-store-server/scripts/migrator-fixture.ts`: self-contained synthetic candidate-15 v7 SQLite fixture generator inside `DARWIN_USER_TEMP_DIR` (`vsrv-mig-*`).
