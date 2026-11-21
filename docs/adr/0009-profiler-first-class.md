# 0009. The profiler is a first-class primitive

Status: accepted, 2026-11-21 (owner batch 1, Q5; carries candidate 15 ADR-0020's vocabulary and join)

## Context

Speed was measured after the fact, by hand, one symptom at a time.

## Decision

- `packages/profiler` exists from the first unit: one Span vocabulary for the server, client-core, the renderer and the CLI; a bounded recorder that stores only metadata, owner-only, in its own SQLite file; Traces joined by `X-Todo-Trace`; Server-Timing on responses.
- Every feature unit ships its Spans and a budget row for each Interaction it adds. The Budget is 20 ms median and 300 ms p99 from input to rendered result.
- WAL signals are Spans too (ADR-0018). An unobserved phase stays a gap, never an estimate (candidate 15 ADR-0020).
- The harness Bench compares two builds paired and alternating, with the load recorded. Performance work is ranked from real sessions.

## Rejected

- Ad-hoc timing per investigation: not comparable across builds.

## Consequences

Optimizations are P1 Tasks, parked until structure is in place.
