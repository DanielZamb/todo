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

## Amendment, 2026-11-21: candidate 15's routing flags

Candidate 15's `--direct`, `--require-server` and `config write-mode` are kept as approved differences, not removed:
- Both flags are still accepted. Passing both is still `invalid_args`, exit 2.
- Every command runs through client-core and the server either way. `--require-server` no longer refuses writes.
- Either flag prints one notice line on stderr; stdout and exit codes are the command's own.
- `config set write-mode automatic|direct|server` is validated as before, then stored and shown by `config get`, but has no effect.
- Error codes: `server_required` (exit 1) now means the CLI could not start or reach the server. `write_outcome_unknown` (exit 1) means a response was lost after the request was sent (ADR-0019). `server_command_unsupported` and `server_command_not_run` no longer exist.

## Amendment, 2026-11-21: local provisioning

Candidate 15's `todo init` and `reset-passphrase` wrote the database directly, on the authority of access to the file. In the rewrite the server process also listens on a 0600 Unix socket inside the private app home. That socket accepts only typed provisioning requests: `init` now, and `reset-passphrase` with the macOS presence check later.
- The request and reply Schemas live in `@todo/contract`, separate from the HttpApi, and client-core holds the client.
- Secrets never appear in argv, logs or the environment.
- The CLI still never opens the database.
