# 0001. Effect TypeScript monorepo on pnpm, with Bun as runtime and compiler

Status: accepted, 2026-11-21 (owner: same stack)

## Context

The owner asked for the same stack as candidate 15: Effect, SSE, React, SQLite in WAL mode. Candidate 15 proved it can carry the domain. Its problems were in how the code was split, not in the stack (docs/retrospective.md).

## Decision

- One pnpm workspace. Strict Effect TypeScript everywhere. TypeScript 7, Biome for formatting and lint, `@effect/vitest` for tests.
- Bun is the server and CLI runtime and compiles them with `bun build --compile`. It is never installed by an agent. The Electron main process runs on Electron's Node; the renderer is built with Vite.
- Layout:
  - `packages/domain`: entities, rules, commands, queries, and the pure primitives graph, search (`task-query/search`) and filter (`task-query/filter`). No IO.
  - `packages/store`: `sqlite/` (connections, transactions, WAL), `append`, projections, migrations, snapshots, `op_log`.
  - `packages/contract`: the HttpApi definition, OpenAPI, Patch and Cursor schemas.
  - `packages/sync`: patch-source, replay, `projection/derive`, `patch/build`.
  - `packages/client-core`: transport, sync, store, query, intents, selectors.
  - `packages/profiler`: Span vocabulary, recorder, budgets, compare.
  - `apps/server`, `apps/cli`, `apps/electron`; `apps/mobile` after cutover.
  - `harness/`: imports no app code (ADR-0010).
- Dependencies are at least 7 days old, except `@ui-sdk/*` (ADR-0012). Exact versions.

## Rejected

- Effect RPC: TypeScript-only wire format; a mobile or third-party client would have to reimplement it.
- A second language for the server: no measured need, and it would split the domain again.

## Consequences

Every package declares its own dependencies; `packages/domain` depends on nothing that does IO. Carries candidate 15's ADR-0001 in spirit; its Go history is not repeated.
