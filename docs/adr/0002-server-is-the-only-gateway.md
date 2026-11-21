# 0002. The server is the only gateway and the only process that opens SQLite

Status: accepted, 2026-11-21 (owner batch 1 and the 2026-11-21 directive)

## Context

In candidate 15 the Mac app made its own domain decisions (open counts, Project and Tag sorts, its own Tag-name rule) against its ADR-0002, and the CLI opened SQLite directly as a second writer, with caches that missed outside writes.

## Decision

- `apps/server` is the only process that opens the database. Electron, the CLI and mobile reach data only through HTTP and SSE, via `client-core` (ADR-0008, ADR-0017).
- Clients make no domain decisions. Counts, sorts, name rules, Ready and Blocked come from the server or from the shared pure domain code that client-core runs on synced data (graph, search, filter).
- Supersedes candidate 15's ADR-0002 and ADR-0023's direct-access modes.

## Rejected

- A direct read path for speed: it is how the old clients drifted, and the Patch protocol removes the need.

## Consequences

The server is on the path of every CLI command, so the CLI starts it on demand (ADR-0017), and its startup time is a budgeted Span.
