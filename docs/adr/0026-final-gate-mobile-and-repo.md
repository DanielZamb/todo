# 0026. The final gate's formal models, mobile, and where the repo lives

Status: accepted, 2026-11-21 (owner batch 2, Q7 to Q9)

## Context

Formal work ran on every head before. Now it runs once, at the end.

## Decision

- At the final gate (M8), five formal models, each with a reviewed mapping to the code: append CAS and atomic commit; Dependency DAG safety; Patch replay equals a full read; the client-core sync state machine; search response order.
- Mobile is React Native on client-core, after cutover. Nothing mobile is built before.
- The repo gets a private GitHub remote named `todo` after M0, for backup. Gates run locally; there is no hosted CI.

## Rejected

- Formal pins per head: measured cost.

## Consequences

Until M8, proof is tests, mutants and the Oracle.
