# Agent instructions

This repository is a rewrite of the Todo app (candidate 15 of the old `todo-cli` repository, commit d9a9ef9a, is the parity target). Effect TypeScript, pnpm, Bun as runtime and compiler, SQLite in WAL mode, HttpApi + SSE, Electron with React and ui-sdk.

- Coordinators: the local, untracked `.orchestrator/` folder holds the state (`STATE.md`), every owner answer (`grill.md`), the plan generator and the architecture pages. Read `STATE.md` first.
- Every `todo` CLI error, or Python or Bash used to make up for a missing CLI capability, is logged in `possible-improvements.md`.
- Package manager is pnpm. Dependencies must be at least 7 days old, except `@ui-sdk/*`, which always installs its latest release. Tools never come from the network (no npx, pnpm dlx, bunx, npm exec).
- No absolute machine paths in tracked files.
- A client write sends the Version the user's view was based on: a dialog's opened Version, or a field draft's base. It never sends the live Version at the click, unless the action is impossible while a draft or dialog is open (as with transitions). New Tasks send none, and a conflict resolution sends the latest accepted Version.

## Read before changing code

- `CONTEXT.md` (use its terms exactly) and `docs/adr/README.md` with the records your change touches. Candidate 15's records are in `docs/adr/c15/`; ADR-0015 says which still bind.
- `docs/retrospective.md`: what slowed candidates 1 to 16, and what each rule here answers.
- Commit gate: `pnpm check` (Biome, `scripts/check-structure.ts`, typecheck, tests). A commit counts when `scripts/gate-clean-clone.sh <sha>` passes on it.
- No verifiers until the last milestone (owner): no `verify-*` skills, review seats or formal models before M8.

## ui-sdk

The Electron renderer (`apps/electron`) builds on ui-sdk primitives. Before using ui-sdk, follow the ui-sdk skill if it is installed, and read `apps/electron/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `apps/electron/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

For Electron visual changes, compare the same fixture and appearance against the [candidate 16 audit boards and Locked designs table](design/README.md).
