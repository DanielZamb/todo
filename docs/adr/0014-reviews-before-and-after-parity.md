# 0014. Post-implementation review per unit; seats, verifiers and formal work only at the final gate

Status: accepted, 2026-11-21 (owner batch 1, Q7)

## Context

Review seats on every head and formal pins on every function cost hours per unit and made even pure moves expensive.

## Decision

- After every feature unit, the L2 applies server-core-structure and post-implementation-review and writes the verdicts to `docs/units/<unit>.md`. The L3 spot-reads one unit in three.
- No review seats, no verifiers and no formal verification until the unit tests and the Oracle show full Parity (M7). "Verifiers" includes the per-subsystem verification skills (`verify-*`); the owner ruled on 2026-11-21 that none is written before the last milestone (Task M8-7). Then: correctness and security seats on the whole tree, the verification skills, and the formal models of ADR-0026.

## Rejected

- Seats per head: measured cost.

## Consequences

Proof rules (mutant-red tests, gates on a clean clone, verdicts after every run) still apply to every unit.
