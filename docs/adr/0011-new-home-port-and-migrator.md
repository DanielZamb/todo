# 0011. A new home and port, and a one-way migrator at cutover

Status: accepted, 2026-11-21 (owner batch 1, Q2)

## Context

The owner uses candidate 15 every day. The rewrite must never put that data at risk.

## Decision

- The new app's home is `~/.todo` and it listens on its own port, fixed in unit M2-7 and recorded here by amendment; it is never 4310 or 14310.
- Nothing in the rewrite reads or writes `~/.todo-cli` or contacts port 4310 before cutover. Tests use scratch homes and ephemeral ports.
- At cutover a one-way migrator reads candidate 15's `op_log` and writes the new store with all History, redacted events included, rehearsed first on a private copy. The owner runs it.

## Rejected

- Sharing candidate 15's database: two schemas on one file, and risk to live data.

## Consequences

The migrator is tested by rebuilding every projection from the migrated log and comparing.

## Amendment, 2026-11-21: port and path

The default port is loopback 4311, with a validated `TODO_PORT` override. The database defaults to `~/.todo/todo.db`, with an absolute `TODO_DB` override. Every test uses port 0 and a scratch path.
