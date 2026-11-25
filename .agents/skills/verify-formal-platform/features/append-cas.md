# Append CAS and atomic commit

Append CAS verification proves with TLC that every write through `store/append` (`ADR-0004`, `ADR-0019`) enforces per-Task Version compare-and-swap, Generation matching, single-writer serialization, and atomic commit/refusal logging in `op_log`.

## Sub-features

- `cas-version-match` rejects stale `expectedVersion` writes with a `Conflict` refusal and leaves task state unchanged.
- `cas-generation-fence` rejects writes carrying an outdated `generation` after a Snapshot restore or Purge.
- `cas-atomic-projection` keeps `op_log` committed entries, `tasks`, and `task_versions` mutually consistent after every transition.
- `cas-refusal-log` records rejected attempts in `op_log` without mutating task projections or advancing task `version`.
- `cas-mutants` injects broken CAS or missing generation checks and confirms TLC detects counterexamples.

## How to get to it (user POV)

- Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model append-cas --mode all --workers 2 --json`.
- Invoke the underlying runner directly with `TLA2TOOLS_JAR="$TLA2TOOLS_JAR" bun --no-install formal/append-cas/run.ts --tla-jar "$TLA2TOOLS_JAR" --mode all --evidence-dir <dir> --workers 2 --json`.
- Cross-check mapped TypeScript implementation in `packages/store/src/append/append.ts`, `packages/store/src/append/resolve.ts`, and `packages/store/src/sqlite/transactions.ts`.

## Driving it with verify-formal-platform

Preconditions:

- `verify-formal-platform` `--mode doctor --json` exits `0`.
- `TLA2TOOLS_JAR` points to the verified `tla2tools.jar` (`936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`).
- `formal/append-cas/run.ts` exists in the checkout.

- **Doctor check.** Confirm Java `>= 21`, JAR SHA-256, and runner presence. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model append-cas --mode doctor --json`. Exit code is `0` and `doctor.ok` is `true`.
- **Clean invariant proof.** Explore the full finite state space of the clean spec. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model append-cas --mode clean --workers 2 --evidence-dir .scratch/verify-formal-platform/append-cas-clean --json`. Exit code is `0` with zero invariant or deadlock violations.
- **Mutant falsification.** Run broken variants to prove invariants actually discriminate faults. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model append-cas --mode mutants --workers 2 --evidence-dir .scratch/verify-formal-platform/append-cas-mutants --json`. Exit code is `0` because every mutant triggers an expected TLC counterexample.
- **Combined proof and evidence inspection.** Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model append-cas --mode all --workers 2 --json`. Exit code is `0`, `.scratch/verify-formal-platform/<run-id>/summary.json` records `ok: true`, and `TMPDIR` `vtlc-*` folders are deleted.

## Gotchas

- Never hardcode a user-directory path to `tla2tools.jar`; always use `$TLA2TOOLS_JAR` or `--tla-jar`.
- Running clean mode alone without `--mode mutants` does not prove invariants are non-vacuous; always run `--mode all` before signing off.
- Stale TLC `-metadir` directories can exhaust temp disk if a run is killed abruptly; use `--cleanup-scratch` if an external SIGKILL interrupted TLC.
