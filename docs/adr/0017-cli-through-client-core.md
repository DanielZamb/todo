# 0017. The CLI goes through client-core and starts the server on demand

Status: accepted, 2026-11-21 (owner directive, batch 2 Q1)

## Context

The owner: if the CLI skips a layer, "we fall into the same pitfall of some earlier candidates". Candidate 15's CLI had a second command path and opened SQLite directly; its ADR-0023 routing never finished.

## Decision

- `apps/cli` is a client of client-core like Electron. It never imports `packages/store` and never opens SQLite.
- If no server is running for the home, the CLI starts the same compiled server binary for that home, waits for `/health`, then runs the command. If it cannot, it fails with a clear error and its exit code.
- The CLI keeps candidate 15's JSON contract, flags, error envelope and exit codes byte for byte where the Oracle checks them.
- Supersedes candidate 15's ADR-0023 and its `--direct` and `--require-server` modes.

## Rejected

- A direct mode for speed: two writers again.

## Consequences

CLI cold start includes server start; it gets its own Span and budget row.
