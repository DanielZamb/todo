# 0021. Graph is a primitive

Status: accepted, 2026-11-21 (owner directive, batch 2 Q4)

## Context

Graph logic was spread over candidate 15's `graph-model.ts`, `graph-energy.ts` and both clients.

## Decision

- `packages/domain/graph`: a generic DAG with cycle-checked edge insert (shortest loop reported), topological order with candidate 15's tie-breaks, reachability, Ready and Blocked, Remaining energy (each unresolved ancestor once, stopping at closed Tasks), critical path, and incremental update.
- Used unchanged by `append`'s graph rules, the derivation DAG, client-core selectors and the plan and graph views. Pele renders it (candidate 15 ADR-0017).
- Dependencies keep candidate 15's limits and wording (ADR-0016 of c15) under the hierarchy ruling of ADR-0015.

## Rejected

- A graph database or library: the graphs are small and the rules are domain rules.

## Consequences

DAG safety is a formal model at the final gate.
