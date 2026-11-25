# Formal SURFACES verification map

This directory is the maintained source for verifying SURFACES formal models (`ADR-0026`) via TLC. Read the index before running a model check, then follow the corresponding model specification below.

## Baseline preconditions

- Export `TLA2TOOLS_JAR` (or pass `--tla-jar <path>`) pointing to `tla2tools-1.7.4.jar` (`SHA-256: 936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`).
- Ensure `/usr/bin/java` (`>= 11`) and `bun` are available.
- Run `bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts --tla-jar "$TLA2TOOLS_JAR"` and require exit `0`.
- Runs are offline and lease-free: never bind ports or launch `todo-server` or `Electron`.

## Driving conventions

- Run checks exclusively through `scripts/verify.ts` or the exact agreed `bun --no-install formal/<model>/check.ts --tla-jar <jar> --evidence-dir <dir>` contract.
- Keep `TMPDIR` pointed at an owned temporary folder inside `$(getconf DARWIN_USER_TEMP_DIR)` so TLC scratch state directories stay out of the repository.
- Assert both exit code `0` and `"status":"pass"` JSON output for every checked model.

## Proof and skip reporting

- Retain `doctor.json`, per-model `.stdout.log`/`.stderr.log`, model evidence directories (`<evidenceDir>/<model>/`), and `summary.json`.
- If either model script fails or emits `"status":"fail"`, preserve its counterexample trace and logs inside `--evidence-dir` while cleaning up temporary TLC directories.
- Never claim formal coverage for source changes in `profile-sync.ts`, `profile-store.ts`, `intents.ts`, `task-query.ts`, or `use-search-results.ts` without re-running the corresponding model check.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the formal model's scope. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each invariant or liveness property.
2. `How to get to it (user POV)` lists user/developer entry points and mapped code paths.
3. `Driving it with verify-formal-surfaces` starts with `Preconditions:` and pairs each run with its exact command and observable outcome.
4. `Gotchas` lists traps that can waste or invalidate a TLC run.

## Features

- [Client sync state machine model](./client-sync-model.md) covers `formal/client-sync/check.ts` and `packages/client-core/src/{profile-sync,profile-store,intents}.ts`.
- [Search response order model](./search-order-model.md) covers `formal/search-order/check.ts`, `packages/client-core/src/query/task-query.ts`, and `apps/electron/src/search/use-search-results.ts`.
