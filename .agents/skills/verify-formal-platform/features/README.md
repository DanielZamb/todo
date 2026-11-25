# PLATFORM formal verification map

This directory is the maintained source for verifying PLATFORM's three TLA+ formal models (`ADR-0026`). Read the index before running TLC checks, then follow the matching model file.

## Baseline preconditions

- `/usr/bin/java` reports Java `21` or newer.
- `TLA2TOOLS_JAR` or `--tla-jar` points to `tla2tools-1.7.4.jar` whose SHA-256 equals `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`.
- `formal/append-cas/run.ts`, `formal/dependency-dag/run.ts`, and `formal/patch-replay/run.ts` are present in the checkout.
- `verify-formal-platform` doctor exits `0` before running clean or mutant TLC checks.
- Every model run places TLC `-metadir` scratch files inside a fresh `vtlc-*` folder under `$(getconf DARWIN_USER_TEMP_DIR)`.

## Driving conventions

- Invoke checks through `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts` or directly via the uniform `formal/<model>/run.ts` contract.
- Keep TLC `--workers` explicit (`2` by default) for reproducible timing and bounded CPU usage.
- Run both clean invariant verification (`--mode clean`) and mutant falsification (`--mode mutants`) via `--mode all` before claiming a model holds.
- Keep temporary TLC scratch cleanup strictly scoped to `vtlc-*` via `scripts/remove-scratch.sh`, never touching `.scratch/verify-formal-platform/<run-id>/`.

## Proof and skip reporting

- A model is verified only when its clean spec finishes with zero invariant/deadlock violations AND every mutant fails with its expected invariant or property violation.
- Retain `doctor.json`, `summary.json`, and per-model `runner.stdout.log` / `runner.stderr.log` plus model receipts in `--evidence-dir`.
- If `formal/<model>/run.ts` or `TLA2TOOLS_JAR` is absent, report the exact unmet precondition from `doctor` rather than claiming a pass or skipping silently.

## Feature entry contract

Each model feature file starts with an H1 title and one paragraph describing the verified invariant domain. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each invariant or mutant check.
2. `How to get to it (user POV)` lists how an engineer or verifier invokes the model check and inspects the mapped code.
3. `Driving it with verify-formal-platform` starts with `Preconditions:` and uses labeled bullets pairing each action with its exact command and observable result.
4. `Gotchas` lists traps that can invalidate or stall a formal run.

## Features

- [Append CAS and atomic commit](./append-cas.md) verifies per-Task Version CAS, generation gating, atomic `op_log` + projection commits, and refusal recording.
- [Dependency DAG safety](./dependency-dag.md) verifies cycle prevention, 13-blocker cap, cross-profile rejection, and completion blocking invariants.
- [Patch replay equivalence](./patch-replay.md) verifies `Bootstrap + Patches == full authorized read` across cuts, Generations, Purges, and Reset boundaries.
