# 0030. Cross-platform SQLite Engine sidecar and Windows runtime support

Status: accepted, 2026-12-03

## Context

[ADR-0027](0027-vendored-sqlite-engine.md) pinned the vendored SQLite amalgamation (`vendor/sqlite/sqlite-amalgamation-3540100.zip`, `3.54.1`) but hardcoded macOS tooling (`/usr/bin/unzip`, `/usr/bin/clang -dynamiclib`, and `libtodo-sqlite3.dylib`). Running the server and CLI natively on Windows and inside Linux containers (for ECS Fargate) requires OS-aware Engine build artifacts and runtime loading.

An early smoke test on Windows Bun `1.4.5` established two runtime facts:
- `Database.setCustomSQLite(...)` is a no-op returning `false` on Windows (Bun statically links SQLite on Windows rather than dynamically loading a system library as on macOS).
- Bun `1.4.5`'s bundled SQLite on Windows is `3.54.1` with the exact pinned `sourceId` in `vendor/sqlite/manifest.json` (`2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`).

## Decision

- Extend [ADR-0027](0027-vendored-sqlite-engine.md) to OS-aware sidecar artifacts compiled from the pinned amalgamation:
  - `darwin`: `libtodo-sqlite3.dylib`
  - `linux`: `libtodo-sqlite3.so`
  - `win32`: `libtodo-sqlite3.dll`
- Make `scripts/build-sqlite.ts` cross-platform using built-in `node:zlib` ZIP entry extraction (still verifying both `archiveSha3` and `amalgamationSha3`) and platform-specific compiler flags.
- Update `packages/store/src/sqlite/engine.ts` (`engineSidecarNameFor`, `loadPackagedEngine`) to resolve the platform sidecar name and require `Database.setCustomSQLite(path)` to succeed on `darwin`, while still unconditionally enforcing `sqlite_version()` and `sqlite_source_id()` against `vendor/sqlite/manifest.json` on every platform (`darwin`, `linux`, `win32`).
- Support native Windows CLI and server execution: `.exe` sibling resolution in `apps/cli/src/server-host.ts`, Windows named pipes for the length-prefixed provisioning protocol (`apps/server/src/provisioning/*` and `apps/cli/src/unix-exchange.ts`), lockfile serialization for CLI session files on Windows, and POSIX mode/uid guards scoped to POSIX platforms.

## Rejected

- WSL2-only development on Windows: blocks native Windows CLI and desktop workflows.
- Relaxing `sqlite_version()` / `sqlite_source_id()` verification on Windows or Linux: would re-introduce silent SQLite version drift and WAL-reset risk.

## Consequences

- `pnpm compile` produces working `todo`, `todo-server`, and the OS-appropriate SQLite Engine sidecar on macOS, Linux, and Windows.
- The server refuses to start on any platform whose active SQLite `version` or `sourceId` does not match `vendor/sqlite/manifest.json`.
