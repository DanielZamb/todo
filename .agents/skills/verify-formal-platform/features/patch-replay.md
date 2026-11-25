# Patch replay equivalence

Patch replay verification proves with TLC the core sync invariant (`ADR-0007`, `ADR-0020`): for any authorized Bootstrap at Cursor `c` and subsequent committed operations through cut `t`, applying the ordered Patch sequence on top of Bootstrap produces the exact same visible Tasks, graph edges, derived values, and Catalog as a fresh full authorized read at `t`, with Reset emitted on Generation changes.

## Sub-features

- `replay-equivalence` proves `apply(Bootstrap(c), Patches(c..t)) == FullRead(t)` across single and multi-op histories.
- `replay-cursor-chain` ensures every Patch names its exact predecessor Cursor and advances strictly forward (`cursor !== predecessor`).
- `replay-generation-reset` ensures Purge and Snapshot restore increment the internal Generation and emit `Reset` rather than serving stale incremental Patches.
- `replay-scope-isolation` keeps Profile deletions and cross-profile writes out of unauthorized streams.
- `replay-mutants` checks broken predecessor links, missed derived updates, and skipped generation resets against TLC.

## How to get to it (user POV)

- Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model patch-replay --mode all --workers 2 --json`.
- Invoke the underlying runner directly with `TLA2TOOLS_JAR="$TLA2TOOLS_JAR" bun --no-install formal/patch-replay/run.ts --tla-jar "$TLA2TOOLS_JAR" --mode all --evidence-dir <dir> --workers 2 --json`.
- Cross-check mapped TypeScript implementation in `packages/sync/src/patch/advance.ts`, `packages/sync/src/patch/build.ts`, `packages/sync/src/replay/replay.ts`, `packages/sync/src/projection/derive.ts`, and `apps/server/src/feed/patches.ts`.

## Driving it with verify-formal-platform

Preconditions:

- `verify-formal-platform` `--mode doctor --json` exits `0`.
- `TLA2TOOLS_JAR` points to the verified `tla2tools.jar` (`936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`).
- `formal/patch-replay/run.ts` exists in the checkout.

- **Doctor check.** Confirm Java `>= 21`, JAR SHA-256, and runner presence. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model patch-replay --mode doctor --json`. Exit code is `0` and `doctor.ok` is `true`.
- **Clean invariant proof.** Run TLC across bounded Bootstrap, Patch, Purge, and Restore schedules. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model patch-replay --mode clean --workers 2 --evidence-dir .scratch/verify-formal-platform/patch-clean --json`. Exit code is `0` with zero invariant or deadlock violations.
- **Mutant falsification.** Run broken Patch equivalence and Generation reset mutants. Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model patch-replay --mode mutants --workers 2 --evidence-dir .scratch/verify-formal-platform/patch-mutants --json`. Exit code is `0` and all mutants produce expected TLC counterexamples.
- **Combined proof and evidence inspection.** Run `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model patch-replay --mode all --workers 2 --json`. Exit code is `0` and `.scratch/verify-formal-platform/<run-id>/summary.json` records `ok: true`.

## Gotchas

- Distinguish the private internal Generation bound in the opaque Cursor (which changes on BOTH Purge and Restore) from the public `generation` string (`"initial"` or restore ID, unchanged by Purge).
- Do not confuse `event: patch` replay equivalence with the legacy raw `GET /profiles/:profile/events` stream; `patch-replay` models the `GET /profiles/:profile/patches` derivation DAG (`ADR-0020`).
- Larger worker counts than available cores can increase TLC memory pressure; stick to `--workers 2` unless benchmarking intentionally.
