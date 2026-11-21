# 0020. The Patch builder is a derivation DAG

Status: accepted, 2026-11-21 (owner idea; research recommendation)

## Context

A fixed Patch function per operation kind would repeat, for each kind, which outputs it can change. Completing one Task can change Ready downstream and Remaining energy far away.

## Decision

- `store/replay.ts` turns resolved events into fact changes. `projection/derive.ts` recomputes derived values (Ready, Blocked, Remaining energy, Catalog counts and order) in dependency order. `patch/build.ts` diffs before and after and emits the Patch. `store/patch-source.ts` tails `op_log`.
- First version: recompute the whole affected Profile at every operation and diff. A measured hot node may later take narrower dirty keys, with the full evaluator kept as its oracle in tests.
- Each Patch names its predecessor Cursor (ADR-0007).

## Rejected

- Per-operation Patch code: duplicated knowledge, easy to miss a dependent.

## Consequences

The derivation DAG reuses the graph primitive (ADR-0021).
