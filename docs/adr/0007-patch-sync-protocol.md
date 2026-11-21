# 0007. Clients sync by Patches from a Cursor

Status: accepted, 2026-11-21 (owner batch 1, Q4; detail from docs/research/occ-wal-convex.md)

## Context

Candidate 15 clients refetched after each event: 8 to 10 requests per event, and 573 requests a second after a batch edit.

## Decision

- A client Bootstraps a scope with an authorized full read and its Cursor, then applies one Patch per committed operation. Each Patch names its predecessor Cursor; a mismatch is a Gap and the client catches up from its last Cursor.
- A Cursor is opaque and binds the Generation, the authorized scope, the view schema version and the position.
- One canonical Patch per logical operation, with removals and every changed output in one envelope. An in-scope operation with no visible change advances the Cursor with an empty Patch. A rejected attempt has no state Patch.
- Restore and Purge start a new Generation with a Reset Patch; a revoked reader gets no replacement data.
- The invariant: for any issued Cursor c and later cut t, applying the Patches after c through t to the Bootstrap at c equals a full authorized read at t. It is a property test from M3 and a formal model at the final gate.

## Rejected

- Refetch on event (candidate 15): measured cost above.
- Convex-style per-query subscriptions: Todo's observable unit is the operation, and a Profile is small enough to sync whole.

## Consequences

Server-computed values that change with the clock are passed as explicit view-clock inputs.

## Amendment, 2026-11-21: candidate 15's raw event stream stays

- `GET /profiles/{profile}/events` (`changes.stream`) is carried with candidate 15's observable behaviour: framing, Profile scope, authorization, decimal `Last-Event-ID` resume, the reload on a generation change, and its event shapes. It is a thin adapter over the same committed `op_log` tail that Patches are built from.
- The Patch stream has its own route, `GET /profiles/{profile}/patches` (`patches.stream`), with the opaque Cursor, predecessor, Bootstrap and Reset described above. client-core uses only this route.

## Amendment, 2026-11-21: internal Generation versus the public generation

The Generation in this record is the server's internal count. It changes on a Restore and on a Purge, and the private Cursor binds it, so a Purge invalidates every older Cursor. The public `generation` value (write responses' `operation_position`, `through`, and the legacy stream's `reload`) keeps candidate 15's meaning: `initial` on a fresh store, then the identity recorded by the latest Restore. A Purge does not change it.
