# Search response order model

The `search-order` TLA+/TLC model formally verifies latest-query-wins cancellation, cut staleness checks, monotonic UI publication, `retainRows` isolation, and deterministic ordering across `client-core` and the Electron search hook.

## Sub-features

- `search-latest-wins` aborts superseded `queryTasks` executions via `operationLifetime` so older queries cannot overwrite newer queries (`active !== lifetime`).
- `search-stale-cut` throws `stale_scope` whenever the `ProfileSnapshot` cut advances mid-evaluation (`cut !== current`).
- `search-publication-guard` guarantees `useSearchResults` ignores aborted publications and scopes `retainRows` strictly by `profile_id`, `through.generation`, and `view.name`.
- `search-deterministic-order` maintains stable `planning`, binary `id`, `topo`, and `lightest` ordering across filtered subsets and groups.
- `search-refusal-paths` models `too_broad` and `invalid_filter` refusals leaving retained view consistency intact.

## How to get to it (user POV)

- Run `bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model search-order`.
- Or invoke `bun --no-install formal/search-order/check.ts --tla-jar "$TLA2TOOLS_JAR" --evidence-dir <evidenceDir>/search-order` directly.
- Mapped source modules: `packages/client-core/src/query/task-query.ts` and `apps/electron/src/search/use-search-results.ts`.

## Driving it with verify-formal-surfaces

Preconditions:

- `doctor.ts` passes (`java >= 11`, `tla2tools-1.7.4.jar` SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`, and `formal/search-order/check.ts` exists).

- **Run preflight doctor.** Execute `bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts --tla-jar "$TLA2TOOLS_JAR" --json`. Exit code is `0` with `"ok": true`.
- **Verify search-order model.** Execute `bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model search-order --evidence-dir "$PWD/.scratch/evidence/formal-search-order"`. Exit code is `0`, `search-order.stdout.log` contains `"status":"pass"`, and `PASS; evidence survived cleanup` prints.
- **Run combined formal gate.** Execute `verify.ts` with `--model all` (default) to confirm both `client-sync` and `search-order` pass sequentially into one durable evidence directory.

## Gotchas

- `formal/search-order/check.ts` lands onto `line/surfaces` when W2 merges with W4; use `doctor.ts --offline-authoring` before that merge.
- Changing `retainRows`, `nextQueryTurn`, or `operationLifetime` cancellation semantics in `task-query.ts` or `use-search-results.ts` requires re-checking both `search-order` and the `M8-4` review mapping.
- Remember that `verify-formal-surfaces` uses `/usr/bin/java` directly and never needs a `PORT 14310` lease; do not gate it behind Electron/server locks.
