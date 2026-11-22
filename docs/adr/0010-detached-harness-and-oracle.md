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

## Addendum, 2026-11-22: parity of outcome, not of method

Status: amends, does not replace. The Decision above stands; this says what "compares the observable results" binds.

**The owner's decision** (2026-11-22 12:30, STANDING-ORDERS section 3): parity matches candidate 15's **outcome**, not its method, wherever that does not contradict our primitives.

**What stays binding.** A difference in any of these is `unexpected`, and the result is `different`:

- CLI output and exit codes; HTTP statuses and bodies; the resulting data, every Version included;
- the History of accepted changes, in order; client events and their order;
- the equality and the order of Operation-log positions: the same position on one build is the same on the other, and the order of two positions is the same.

**What is not binding,** recorded as a `method` difference of one of three classes. A `method` difference is counted and shown, and never makes a result `different`:

- `position-order`: absolute Operation-log positions and `seq` values differ while their equality and order hold. Live since unit A (P1 255a9195).
- `refusal-row`: the label, dedup and count of the audit rows of refused requests differ. A refusal must still be recorded: the rewrite records at least one row for every request that reached the server, and a candidate with none is only a note. Reserved; unit B.
- `clock-tie`: two instants of one response that one build stamps from one clock read and the other from two differ by at most a small bound, the later one never earlier. Reserved; unit C.

**How it is applied.** A Scenario opts in with `"parity": "outcome"` in its header; every other Scenario keeps exact comparison until it is migrated. Under it the Oracle ranks the position leaves both builds show, per build and per generation, and compares ranks (`harness/src/oracle-method.ts`); a literal absolute position in the Scenario describes the candidate and is not held against the rewrite (`defersPosition`). Every result carries `methodCounts` by class, and the position batch prints them per unit.

**No Ledger row stands behind a `method` difference:** this decision is the standing rule. The case-by-case witnesses it makes redundant (the `cli.audit.*` rows, the upload-tie registry, the `auth-window` and `audit-span` steps) are retired by unit, each list through the L2 and the L3 before any Ledger edit.
