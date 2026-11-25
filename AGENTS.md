# Agent instructions

This repository is a rewrite of the Todo app (candidate 15 of the old `todo-cli` repository, commit d9a9ef9a, is the parity target). Effect TypeScript, pnpm, Bun as runtime and compiler, SQLite in WAL mode, HttpApi + SSE, Electron with React and ui-sdk.

- Coordinators: the local, untracked `.orchestrator/` folder holds the state (`STATE.md`), every owner answer (`grill.md`), the plan generator and the architecture pages. Read `STATE.md` first.
- Every `todo` CLI error, or Python or Bash used to make up for a missing CLI capability, is logged in `possible-improvements.md`.
- Package manager is pnpm. Dependencies must be at least 7 days old, except `@ui-sdk/*`, which always installs its latest release. Tools never come from the network (no npx, pnpm dlx, bunx, npm exec).
- No absolute machine paths in tracked files.

## Read before changing code

- `CONTEXT.md` (use its terms exactly) and `docs/adr/README.md` with the records your change touches. Candidate 15's records are in `docs/adr/c15/`; ADR-0015 says which still bind.
- `docs/retrospective.md`: what slowed candidates 1 to 16, and what each rule here answers.
- Commit gate: `pnpm check` (Biome, `scripts/check-structure.ts`, typecheck, tests). A commit counts when `scripts/gate-clean-clone.sh <sha>` passes on it.
- Verifiers and formal gate (owner): M7 parity gate closed 2026-11-25; M8 formal models (ADR-0026), whole-tree correctness and security review seats (ADR-0014), and per-subsystem verify-* skills (M8-7) are now authorized (cutover M8-6 remains strictly owner-run).
- Writes carry the view's Version: every client write sends the Version the user's view was based on, never the live Version at the click (exceptions: new Tasks; a transition with no open draft). See `docs/units/P1-6886134b.md`, "Write Intents carry the Version the person saw".

## Runtime and test conventions (M7-7)

- Targeted Vitest under Bun: run `bun --no-install --bun <pkg>/node_modules/vitest/vitest.mjs run --root <pkg> --maxWorkers=1 <file>` (never `pnpm --filter <pkg> exec vitest`, which uses Node and breaks `bun:sqlite`, or `pnpm --filter <pkg> test -- <file>`, which runs the entire suite). Any Vitest test spawning `bun`/compiled child processes or packaged binaries must set an explicit `>= 30_000 ms` timeout.
- Vendored SQLite and Bun `homedir`: compiled `libtodo-sqlite3.dylib` builds with `SQLITE_USE_URI=0` (use plain paths or handle sidecars explicitly rather than `?mode=ro`/`?immutable=1` assumptions), and Bun's `os.userInfo().homedir` / `os.homedir()` do not reliably honor runtime `process.env.HOME` overrides — inject an explicit `home` path in in-process tests and use account lookup in packaged servers where needed.
- Pre-commit checks & cross-line tests: always run `bun --no-install scripts/check-structure.ts` and `pnpm exec biome check` before committing (including docs/unit commits); unit tests must assert owned partitions or monotonic bounds rather than hardcoded mutable cross-line global Ledger totals.
- Process lifecycle & desktop perf hygiene: register `SIGTERM`/`SIGINT` handlers before emitting ready/endpoint lines, prefer single-roundtrip inline IPC when proxying HTTP in Electron main, benchmark Wave 1 interaction budgets early alongside feature units, and keep custom React test helpers compatible with `React.memo` (or use the real reconciler).

## ui-sdk

The Electron renderer (`apps/electron`) builds on ui-sdk primitives. Before using ui-sdk, follow the ui-sdk skill if it is installed, and read `apps/electron/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `apps/electron/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

For Electron visual changes, compare the same fixture and appearance against the [candidate 16 audit boards and Locked designs table](design/README.md).
