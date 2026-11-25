# Dependency DAG safety

Dependency DAG verification proves with TLC that the shared graph model (`ADR-0021`) prevents cycles, enforces same-profile edge scoping and the 13-dependency limit, preserves completion/done-dependent invariants, and computes Ready, Blocked, and Remaining energy consistently.

## Sub-features

- `dag-acyclic` rejects any edge addition creating a cycle (including self-loops and multi-hop loops).
- `dag-profile-scoped` rejects cross-profile dependency edges (`dependency_profile_mismatch`).
- `dag-blocker-limit` enforces the maximum 13 direct dependencies per Task (`too_many_dependencies`).
- `dag-completion-fence` forbids completing a blocked Task (`blocked`) or adding an open blocker under a done Task (`blocks_done_task`).
- `dag-derived-metrics` keeps `Ready`, `Blocked`, topological order, and `Remaining energy` exact across edge/status transitions and mutant checks.

## How to get to it (user POV)

- Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model dependency-dag --mode all --workers 2 --json`.
- Invoke the underlying runner directly with `TLA2TOOLS_JAR="$TLA2TOOLS_JAR" bun --no-install formal/dependency-dag/run.ts --tla-jar "$TLA2TOOLS_JAR" --mode all --evidence-dir <dir> --workers 2 --json`.
- Cross-check mapped TypeScript implementation in `packages/domain/src/graph/dependency.ts`, `packages/domain/src/graph/dependency-policy.ts`, `packages/domain/src/graph/task-graph.ts`, and `packages/store/src/append/resolve-dependency.ts`.

## Driving it with verify-formal-platform

Preconditions:

- `verify-formal-platform` `--mode doctor --json` exits `0`.
- `TLA2TOOLS_JAR` points to the verified `tla2tools.jar` (`936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`).
- `formal/dependency-dag/run.ts` exists in the checkout.

- **Doctor check.** Confirm Java `>= 21`, JAR SHA-256, and runner presence. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model dependency-dag --mode doctor --json`. Exit code is `0` and `doctor.ok` is `true`.
- **Clean invariant proof.** Run TLC across all bounded DAG operations. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model dependency-dag --mode clean --workers 2 --evidence-dir .scratch/verify-formal-platform/dag-clean --json`. Exit code is `0` with zero invariant or deadlock violations.
- **Mutant falsification.** Run broken cycle/limit/completion mutants. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model dependency-dag --mode mutants --workers 2 --evidence-dir .scratch/verify-formal-platform/dag-mutants --json`. Exit code is `0` and all mutants produce expected TLC counterexamples.
- **Combined proof and evidence inspection.** Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model dependency-dag --mode all --workers 2 --json`. Exit code is `0` and `.scratch/verify-formal-platform/<run-id>/summary.json` records `ok: true`.

## Gotchas

- Note the direction of edges in `CONTEXT.md`: if B depends on A, A is the blocker and B is blocked (`dependent_id: B`, `blocker_id: A`).
- Remaining energy sums each unresolved ancestor once, stopping at `done` or `cancelled` Tasks; diamond graphs must not double-count shared ancestors.
- Always inspect `summary.json` after `--mode all`; a runner that passes clean checks while skipping mutants is incomplete.
