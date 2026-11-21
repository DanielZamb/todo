# 0010. A detached harness with a differential Oracle against candidate 15

Status: accepted, 2026-11-21 (owner batch 1, Q3)

## Context

Candidate 15's Electron checker was one file of about 6,200 lines whose cases shared server folders, so pass counts proved less than they seemed.

## Decision

- `harness/` imports no app code. It speaks only HTTP (checked against the OpenAPI document), SSE, the CLI as a process (argv, stdout JSON, exit code) and the Electron window by accessibility role and name.
- Scenarios are data files. Each starts from its own scratch HOME, database and server on an ephemeral port, under the isolation profile.
- The Oracle runs each Scenario on compiled candidate 15 (d9a9ef9a) and on the new build and compares the observable results. Each Scenario lists the exact JSON paths it may normalize (ids, times); nothing else is normalized.
- The Ledger lists every candidate 15 Capability and the Scenario that proves it. Parity is a Ledger with every row green.

## Rejected

- In-process tests as the parity proof: they cannot run against candidate 15 and they couple to the code.

## Consequences

The harness could test a rewrite in any language. Unit tests stay inside each package.
