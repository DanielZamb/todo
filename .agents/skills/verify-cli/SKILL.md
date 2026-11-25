---
name: verify-cli
description: "Verify the rewrite Todo CLI (todo) and on-demand todo-server in an isolated scratch HOME under §5 sandbox-exec. Use after changing apps/cli, packages/client-core, CLI flags, JSON schemas, or command contracts."
---

# Verify CLI

Verify the compiled rewrite Todo CLI (`todo`) and on-demand `todo-server` in a private scratch `HOME` inside `$(getconf DARWIN_USER_TEMP_DIR)` under the §5 `sandbox-exec` isolation profile. Read [the feature map](features/README.md) before selecting coverage.

## Launch

**Port `14310` Lease Warning:** `scripts/verify.ts` runs the five §5 isolation controls via `openControlLease` (`harness/scripts/electron/control-lease.ts`), which briefly binds loopback port `14310` to prove `EPERM` inside `sandbox-exec`. Hold an exclusive `PORT 14310` lease before running `scripts/verify.ts`. Never run `scripts/verify.ts` without the lease, and never target port `4310` or the owner's real-home directories.

1. Build compiled binaries from the checkout returned by `git rev-parse --show-toplevel` (requires an offline-installed workspace and disk guard):
   ```sh
   sh scripts/disk-guard.sh && pnpm compile
   ```
   This emits `todo`, `todo-server`, and `libtodo-sqlite3.dylib` into `.scratch/bin/` (or pass an explicit prebuilt directory via `--bin-dir <dir>` or `$TODO_BIN_DIR`).

2. Run the end-to-end scratch verification driver (under the `PORT 14310` lease):
   ```sh
   bun --no-install .agents/skills/verify-cli/scripts/verify.ts \
     --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" \
     --evidence-dir "$(git rev-parse --show-toplevel)/.scratch/evidence/verify-cli-$(date -u +%Y%m%dT%H%M%SZ)"
   ```
   - `HOME` and `TMPDIR` are isolated inside `$(getconf DARWIN_USER_TEMP_DIR)/todo-verify-cli-*`.
   - `TODO_DB` is pinned to `"$SCRATCH/t.db"` (socket path `< 104` bytes) and `TODO_PORT=0` forces an ephemeral loopback listener.
   - All `todo` invocations pass `--password-stdin` and `--format json` under `sandbox-exec`.
   - Teardown happens automatically on completion or signal, stopping only owned process groups and deleting only the scratch directory while leaving `--evidence-dir` intact.

## Doctor

`scripts/doctor.ts` is strictly read-only and lease-free (it passively checks whether port `14310` is free via `lsof`, never binds a socket, and never touches port `4310`):

```sh
bun --no-install .agents/skills/verify-cli/scripts/doctor.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin"
```

Pass `--offline-authoring` when checking prerequisites before `pnpm compile` has emitted `.scratch/bin/`, or `--json` for structured machine output. `doctor.ts` checks:
- Repo root (`git rev-parse --show-toplevel`), `package.json`, and `apps/cli/src/main.ts`
- `bun` (`>= 1.4.4`), `node` (`>= 22.12.0`), `/usr/bin/sandbox-exec`, `/usr/sbin/lsof`, `/bin/ps`
- §5 isolation assets (`harness/src/isolation.ts`, `harness/scripts/isolation-controls.mjs`, `scripts/packaged/isolation.sb`)
- Compiled `todo`, `todo-server`, `libtodo-sqlite3.dylib` (SHA-256 digests + `todo --version` contract match)
- Passive `lsof` status of port `14310` and `TODO_PORT` / `TODO_PORT_TRAP` / `TODO_DB` hygiene

## Drive

Drive the compiled `todo` binary with stable `--format json` envelopes, explicit Profile selectors (`--profile`), `--expected-version`, and stdin passphrases (`--password-stdin`). The built-in `scripts/verify.ts` drive exercises a full user journey across these commands:

1. `todo --version` — verifies `todo 0.1.0 build=... contract=<64-hex>` with exit `0`
2. `todo init --profile default --password-stdin --format json` — initializes scratch DB and auto-starts sibling `todo-server` on an ephemeral loopback port (verified non-`4310`, non-`14310`)
3. `todo login --profile default --password-stdin --format json` & `todo whoami --profile default --format json` — creates and verifies Owner Session
4. `todo add "Verify CLI anchor task" --priority P2 --energy 2 --project VerifyAlpha --tag smoke --format json` — creates Task at `version: 1`
5. `todo list --profile default --project VerifyAlpha --tag smoke --text anchor --format json` — verifies query/filter match
6. `todo edit <id> --title "Verify CLI edited task" --expected-version 1 --format json` — updates Task to `version: 2`
7. `todo edit <id> --title "Stale edit" --expected-version 1 --format json` — verifies OCC refusal (`exitCode: 4`, `code: "occ_conflict"`, `details.current_version: 2`)
8. `todo done <id> --expected-version 2 --format json` — completes Task (`version: 3`, `status: "done"`)
9. `todo show <id> --format json` & `todo history <id> --format json` — readback confirms durable `version: 3`, `status: "done"`, `TaskCreated` -> `TaskEdited` -> `TaskCompleted`, and the rejected conflict entry in History

For broader parity/contract coverage across the 5 feature areas in [features/README.md](features/README.md), drive the same compiled `--bin-dir` under `harness/` suites (under the `PORT 14310` lease).

## Evidence

`scripts/verify.ts` writes durable evidence under `.scratch/evidence/verify-cli-<timestamp>/` (outside the scratch directory):
- `doctor.json` — preflight environment and binary digest report
- `transcript.jsonl` — redacted per-command stdout, stderr, exit code, and duration (passphrases and `ses_`/`tok_` credentials masked and verified absent)
- `receipts.json` — parsed JSON receipts for Task creation, list readback, OCC conflict, completion, and History verification
- `summary.json` — overall pass/fail verdict, ephemeral port used, owned PGID list, leak scan verdict, and post-cleanup survival check

Proof standards:
- Exercise the real compiled `todo` and auto-started `todo-server` path; never write to SQLite directly from tests or clients.
- Capture both mutation receipts and independent readback (`show` and `history`).
- Verify zero passphrases or `ses_`/`tok_` tokens appear in any captured stdout, stderr, or JSON evidence.

## Cleanup

Teardown runs in `withCleanup` / `withScratch` finalizers on both success and failure:
- Closes the §5 control lease (`lease.close()`), asserting future real home remains untouched and port `14310` is released.
- Stops only owned process groups tracked via `launchIdentity` file-descriptor ownership (`stopDetachedGroups`) and scratch DB holder ownership (`stopSessionServers` for `$SCRATCH/t.db`), never by process name.
- Verifies `requireEmptyGroup` for every tracked PGID and `requireReleasedListener` for the ephemeral server port, plus passive `lsof` confirming `14310` is empty.
- Removes only `$(getconf DARWIN_USER_TEMP_DIR)/todo-verify-cli-*` and asserts `!existsSync(scratchRoot)`.
- Verifies all 4 evidence files in `--evidence-dir` survived cleanup with non-zero byte counts before printing `PASS; evidence survived cleanup`.

## Helpers

| Helper | Purpose | Invocation |
| --- | --- | --- |
| `scripts/doctor.ts` | Lease-free read-only prerequisite & binary check | `bun --no-install .agents/skills/verify-cli/scripts/doctor.ts --bin-dir .scratch/bin [--offline-authoring] [--json]` |
| `scripts/verify.ts` | Full sandboxed CLI + server verification drive (needs `PORT 14310` lease) | `bun --no-install .agents/skills/verify-cli/scripts/verify.ts [--bin-dir <dir>] [--evidence-dir <dir>]` |

Claude discovery link lives at `.claude/skills/verify-cli` (`../../.agents/skills/verify-cli`). Verify symlink resolution with `readlink .claude/skills/verify-cli && realpath .claude/skills/verify-cli`, and confirm registration in a fresh Claude session before claiming discovery. Use `/maintain-verification-skill` to keep the feature map current as commands evolve.
