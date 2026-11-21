# 0027. The server ships a vendored SQLite Engine, 3.51.3 or newer

Status: accepted, 2026-11-21 (owner batch 3, A)

## Context

Bun 1.4.4 on this Mac links SQLite 3.51.0. SQLite fixed a WAL-reset corruption bug in 3.51.3 (backported to 3.44.6 and 3.50.7); it needs write or checkpoint work on separate connections at the same time.

## Decision

- The repo vendors a pinned SQLite build from the official amalgamation, version 3.51.3 or newer, with its checksum recorded.
- The server loads it with Bun's `Database.setCustomSQLite` before the first open, then checks `sqlite_version()` and `sqlite_source_id()`; it refuses to start on anything older and says which Engine it found.
- Live writes and checkpoints stay serialized on the one Writer (ADR-0018). Tests run on the actual compiled runtime.

## Rejected

- Homebrew's library: ties the app to the machine. Accepting 3.51.0: relies on our own discipline alone.

## Consequences

The Engine version is recorded with every profiler run.
