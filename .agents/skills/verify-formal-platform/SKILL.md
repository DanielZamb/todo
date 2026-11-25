---
name: verify-formal-platform
description: Verify PLATFORM's three TLA+ formal models (Append CAS, Dependency DAG, Patch Replay) using TLC via formal/*/run.ts. Use whenever checking formal safety invariants, running clean/mutant TLC proofs, or capturing M8 formal verification receipts.
---

# Verify PLATFORM Formal Models

This skill drives the three PLATFORM TLA+ model runners (`formal/append-cas/run.ts`, `formal/dependency-dag/run.ts`, `formal/patch-replay/run.ts`) against TLC (`tla2tools.jar`), runs clean invariant checks and mutant bug-catch checks, and preserves durable receipts under `.scratch/verify-formal-platform/<run-id>/`.

## Launch

Formal model verification runs offline through `/usr/bin/java` and `bun --no-install` without starting a Todo server or binding any TCP port.

Set `TLA2TOOLS_JAR` in your environment or pass `--tla-jar <path-to-tla2tools.jar>` on every invocation:

```sh
export TLA2TOOLS_JAR="<absolute-path-to-tla2tools-1.7.4.jar>"
```

Expected JAR SHA-256: `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`. Never hardcode user-specific machine paths in tracked files; pass the JAR location dynamically via environment variable or `--tla-jar`.

Each model invocation uses an isolated temporary directory (`TMPDIR`) created via `createScratchDirectory("vtlc-")` inside `$(getconf DARWIN_USER_TEMP_DIR)` so TLC `-metadir` state files never pollute the checkout or collide across models.

## Doctor

Run the read-only prerequisite check before executing TLC:

```sh
bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts \
  --tla-jar "$TLA2TOOLS_JAR" \
  --mode doctor \
  --json
```

Doctor checks:
1. `/usr/bin/java -version` reports Java major version `>= 21`.
2. `bun --version` succeeds.
3. `--tla-jar` or `TLA2TOOLS_JAR` is set, points to a readable regular file, and matches SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`.
4. `sh scripts/disk-guard.sh` confirms healthy disk headroom.
5. `formal/append-cas/run.ts`, `formal/dependency-dag/run.ts`, and `formal/patch-replay/run.ts` exist in the current checkout.

If any prerequisite fails, doctor exits `2` with actionable error messages and makes zero writes.

## Drive

Run all three models (both clean model checks and intentional mutant checks) with 2 TLC workers:

```sh
TLA2TOOLS_JAR="$TLA2TOOLS_JAR" bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts \
  --tla-jar "$TLA2TOOLS_JAR" \
  --model all \
  --mode all \
  --workers 2 \
  --json
```

Under the hood, for each selected model `<model>`, `verify.ts` invokes the uniform runner CLI contract:

```sh
TLA2TOOLS_JAR="$TLA2TOOLS_JAR" bun --no-install "formal/${model}/run.ts" \
  --tla-jar "$TLA2TOOLS_JAR" \
  --mode <all|clean|mutants> \
  --evidence-dir "<evidence-dir>/${model}" \
  --workers 2 \
  --json
```

See [features/README.md](./features/README.md) for per-model sub-features, invariants, mutant expectations, and gotchas:
- [Append CAS](./features/append-cas.md) (`formal/append-cas/run.ts`)
- [Dependency DAG](./features/dependency-dag.md) (`formal/dependency-dag/run.ts`)
- [Patch Replay](./features/patch-replay.md) (`formal/patch-replay/run.ts`)

## Evidence

Every non-doctor run retains durable proof artifacts under `.scratch/verify-formal-platform/<run-id>/` (or the directory passed via `--evidence-dir`):

- `doctor.json`: Java version, Bun version, verified JAR SHA-256, disk guard output, and runner presence check.
- `<model>/runner.stdout.log` & `<model>/runner.stderr.log`: raw stdout/stderr from `formal/<model>/run.ts`.
- `<model>/*`: model-specific TLC clean and mutant logs/receipts written by `formal/<model>/run.ts` into `--evidence-dir <evidence-dir>/<model>`.
- `summary.json`: consolidated run verdict (`ok: true|false`), timing, exit codes, and parsed JSON receipts across all selected models.

Cleanup never deletes `.scratch/verify-formal-platform/<run-id>/`.

## Cleanup

Each model run isolates TLC temporary `-metadir` artifacts inside a `vtlc-*` directory under `$(getconf DARWIN_USER_TEMP_DIR)` (`TMPDIR`). After `formal/<model>/run.ts` exits (including on timeout or `SIGINT`/`SIGTERM`), `verify.ts` kills only the spawned process group (`-pgid`) and deletes only the `vtlc-*` temp directory using `sh scripts/remove-scratch.sh <dir> vtlc-`.

If a previous interrupted run left a `vtlc-*` temp folder behind, clean it safely without touching evidence:

```sh
bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts \
  --cleanup-scratch "$(getconf DARWIN_USER_TEMP_DIR)vtlc-<id>"
```

Never run `pkill` on `java` or recursive `rm` on shell variables.

## Helpers

### `.agents/skills/verify-formal-platform/scripts/verify.ts`

Single executable coordinator for doctor checks, uniform model execution, timeout/signal cleanup, and JSON/human reporting.

- `--tla-jar <path>`: Path to `tla2tools.jar` (falls back to `TLA2TOOLS_JAR` env var).
- `--model all|append-cas|dependency-dag|patch-replay`: Select one model or all three (default `all`).
- `--mode doctor|all|clean|mutants`: Check prerequisites only (`doctor`), clean TLC invariants (`clean`), mutant failure detection (`mutants`), or clean + mutants (`all`, default).
- `--workers <n>`: TLC `-workers` thread count (`1..64`, default `2`).
- `--evidence-dir <dir>`: Durable receipt root (default `.scratch/verify-formal-platform/<run-id>`).
- `--timeout-ms <ms>`: Per-model execution timeout in milliseconds (default `300000`).
- `--cleanup-scratch <dir>`: Remove a specific `vtlc-*` temp folder via `scripts/remove-scratch.sh`.
- `--json`: Print machine-readable JSON output.
- `--help`: Print usage and exit `0`.
