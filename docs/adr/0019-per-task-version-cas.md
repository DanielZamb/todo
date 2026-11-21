# 0019. Optimistic concurrency stays a per-Task Version compare-and-swap

Status: accepted, 2026-11-21 (owner: best OCC, inspired by Convex; research recommendation)

## Context

Convex records each transaction's read set and validates it at commit. Todo has one owner and one server Writer, and its predicates are few and checkable under the lock.

## Decision

- A command carries the expected Version of each Task it edits, and the database Generation, so a Restore cannot make an old edit valid again.
- Under `BEGIN IMMEDIATE`, `append` reads current Tasks and graph facts, checks Versions, rechecks graph rules (two edges proposed in opposite directions: the second sees the first and refuses the cycle), resolves the event, writes `op_log` and the projection, and commits. The Patch reader is woken after commit.
- A Conflict returns the current Version and the readable current fields. The client decides; there is no automatic rerun of an owner's edit.
- Commands that depend on an earlier review check a domain precondition (the reviewed incident-edge fingerprint, a set of Versions).
- A lost HTTP response is an unknown outcome; the caller inspects History. Automatic resubmission waits for a durable request receipt.
- Convex's read-set idea is used for Patch invalidation (ADR-0020), not for commits.

## Rejected

- Convex-style commit read sets and MVCC revisions: cost without new safety for one writer.

## Consequences

Append CAS and atomic commit is a formal model at the final gate.
