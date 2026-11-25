---
name: verify-formal-surfaces
description: "Run offline TLA+/TLC formal verification for the SURFACES client-sync and search-order models (ADR-0026). Use after changing packages/client-core sync, cursor, intent, or search/filter publication ordering."
---

# Verify Formal Surfaces

Run offline TLA+/TLC model checking for SURFACES under `ADR-0026`: the `client-sync` state machine (`formal/client-sync/`) and the `search-order` response-order model (`formal/search-order/`). Read [the feature map](features/README.md) before selecting coverage.

## Launch

This verification skill is **100% offline and lease-free**: it binds zero TCP ports, spawns zero `todo-server` or `Electron` processes, and never touches port `14310`, port `4310`, or real-home Todo directories.

1. Set `TLA2TOOLS_JAR` (or pass `--tla-jar <path>`) to the pinned `tla2tools-1.7.4.jar` artifact (`SHA-256: 936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`).
2. From the checkout returned by `git rev-parse --show-toplevel`, run both formal model checks via `scripts/verify.ts`:
   ```sh
   bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts \
     --tla-jar "${TLA2TOOLS_JAR:?Set TLA2TOOLS_JAR to tla2tools-1.7.4.jar}" \
     --evidence-dir "$(git rev-parse --show-toplevel)/.scratch/evidence/verify-formal-surfaces-$(date -u +%Y%m%dT%H%M%SZ)"
   ```
   To run a single model, pass `--model client-sync` or `--model search-order`.

## Doctor

Run the read-only, offline prerequisite check before running TLC:

```sh
TLA2TOOLS_JAR="<path-to-tla2tools-1.7.4.jar>" bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts
```

During offline authoring before `formal/` is merged onto `line/surfaces`, pass `--offline-authoring` to verify Java, `tla2tools-1.7.4.jar` SHA-256, and SURFACES source mappings while reporting `formal/*/check.ts` as pending merge. `doctor.ts` checks:
- Repo root (`git rev-parse --show-toplevel`) and `bun --version`
- `/usr/bin/java -version` (Java 11+ required; tested on OpenJDK 21)
- `--tla-jar` / `process.env.TLA2TOOLS_JAR` existence and exact SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`
- Presence of `formal/client-sync/check.ts` and `formal/search-order/check.ts`
- Presence of mapped SURFACES modules (`packages/client-core/src/{profile-sync,profile-store,intents}.ts`, `packages/client-core/src/query/task-query.ts`, `apps/electron/src/search/use-search-results.ts`)

## Drive

`scripts/verify.ts` delegates sequentially to the agreed formal check entry points:

1. **Client sync model (`client-sync`):**
   ```sh
   bun --no-install formal/client-sync/check.ts --tla-jar "$TLA2TOOLS_JAR" --evidence-dir "<evidenceDir>/client-sync"
   ```
   Verifies Bootstrap, Patch predecessor Cursor continuity, Gap recovery, Reset / Generation switches, `scope_changed` Profile rebinding, Pending Intent settlement & `stale_scope` clearing, and persisted `initialSnapshot` hydration.

2. **Search response order model (`search-order`):**
   ```sh
   bun --no-install formal/search-order/check.ts --tla-jar "$TLA2TOOLS_JAR" --evidence-dir "<evidenceDir>/search-order"
   ```
   Verifies latest-query-wins cancellation, stale-cut refusal, monotonic publication (no obsolete search overwrite), `retainRows` profile/generation/view invariants, deterministic sort orders (`planning`, `id`, `topo`, `lightest`), and `too_broad` / `invalid_filter` refusal paths.

Both sub-checks must exit `0` and emit structured JSON containing `"status": "pass"` plus durable artifacts under `<evidenceDir>/<model>/`.

## Evidence

`scripts/verify.ts` writes durable evidence under `.scratch/evidence/verify-formal-surfaces-<timestamp>/`:
- `doctor.json` — Java version, `tla2tools-1.7.4.jar` SHA-256 verification, and model check availability
- `client-sync/` & `client-sync.stdout.log`, `client-sync.stderr.log` — TLC evidence, trace/state metrics, and check output
- `search-order/` & `search-order.stdout.log`, `search-order.stderr.log` — TLC evidence, trace/state metrics, and check output
- `summary.json` — combined pass/fail verdict, per-model statuses, temp cleanup receipt, and durable evidence verification

## Cleanup

`scripts/verify.ts` allocates one private temp folder `todo-verify-formal-surfaces-*` inside `$(getconf DARWIN_USER_TEMP_DIR)` as `TMPDIR` for TLC state/meta scratch files (`states/`). In `finally` (and on `SIGINT`/`SIGTERM`, killing only the owned child PGID), it deletes only that temp folder after validating canonical parent + prefix, asserts the temp folder is gone, and confirms `doctor.json`, `summary.json`, and all `<evidenceDir>/<model>` artifacts survived before printing `PASS; evidence survived cleanup`.

## Helpers

| Helper | Purpose | Invocation |
| --- | --- | --- |
| `scripts/doctor.ts` | Offline Java + `tla2tools-1.7.4.jar` SHA-256 + `formal/` check | `bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts --tla-jar "$TLA2TOOLS_JAR" [--offline-authoring] [--json]` |
| `scripts/verify.ts` | Offline model checker runner for `client-sync` + `search-order` | `bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" [--model all\|client-sync\|search-order] [--evidence-dir <dir>]` |

Claude discovery link lives at `.claude/skills/verify-formal-surfaces` (`../../.agents/skills/verify-formal-surfaces`). Verify symlink resolution with `readlink .claude/skills/verify-formal-surfaces && realpath .claude/skills/verify-formal-surfaces`, and confirm registration in a fresh Claude session. Use `/maintain-verification-skill` when `formal/` specs or mapped `client-core` files change.
