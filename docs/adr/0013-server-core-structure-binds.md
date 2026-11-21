# 0013. The server-core structure rules bind every package

Status: accepted, 2026-11-21 (owner)

## Context

Candidate 15 grew files that mixed jobs: `renderer.tsx` 5,529 lines, `shell.css` 5,514, `commands.ts` 2,004, `auth.ts` 1,886, `store.ts` 1,666, CLI `main.ts` 2,598.

## Decision

- One coherent job per file: a write command, a read query, or a shared invariant, named for that job. No `helpers.ts` or `utils.ts`.
- Commands are separate from queries. Every write that touches the same invariant goes through one shared path (ADR-0004).
- Routes, CLI commands and UI components are thin: parse, call one command or query, map the result.
- 600 lines prompts an inspection, not a split; a file that stays longer for one concern says why on its first line.
- The L2 applies these rules after every feature unit (ADR-0014).

## Rejected

- A line limit enforced by a tool: it splits by size instead of by concern.

## Consequences

Unit reports in `docs/units/` record each structure verdict.
