# 0008. A headless client-core is shared by every client

Status: accepted, 2026-11-21 (owner batch 1, Q4)

## Context

Data work ran on the UI thread in both old clients, and each client reimplemented transport, cancellation and reconciliation (the Mac `ScopedTransport` went through several rounds of fixes).

## Decision

- `packages/client-core` holds the transport (HTTP and SSE, credential epoch), the synced Profile store, the ordered Patch reducer, Task query (ADR-0022, ADR-0023), Intents and view selectors. It has no DOM, Electron or Node-only dependency.
- The CLI, Electron's renderer and the later mobile app use it; they add only input and rendering.
- In Electron, preparation and query run off the renderer's input path.

## Rejected

- Logic in each app: the old cost.

## Consequences

Its sync state machine is one of the final gate's formal models (ADR-0026).
