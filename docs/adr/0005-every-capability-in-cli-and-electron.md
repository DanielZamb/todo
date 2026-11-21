# 0005. Every capability ships a CLI JSON primitive and Electron UI

Status: accepted, 2026-11-21 (carried from candidate 15 ADR-0009, amended by ADR-0006)

## Context

Candidate 15 offered 432 things through the server that the reworked Electron window had to show; 280 were not drawn. The owner's rule is agent and human parity.

## Decision

- A capability is done when it has a CLI command (JSON on stdout, documented schema, `todo schema <command>`, dry run for destructive work, the shared error envelope and exit codes) and an Electron UI, both through client-core. A terminal view is added where the work is live or for monitoring.
- SwiftUI is no longer a surface. Mobile is added after cutover.
- The Ledger (ADR-0010) lists every candidate 15 capability; Parity is reached only when each is reachable in Electron and green in the Oracle.

## Rejected

- Shipping a CLI-only or UI-only capability first and the other "later": that is how 280 rows were left open.

## Consequences

Field descriptors (ADR-0016) make the UI half of a new field one annotation.
