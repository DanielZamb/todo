# 0003. One versioned contract: Effect HttpApi with generated OpenAPI

Status: accepted, 2026-11-21 (carried from candidate 15 ADR-0003, amended)

## Context

Candidate 15 generated a Swift client and merged parts of it by hand. The Swift client is gone (ADR-0006). The primitives review asked for a written versioning rule and for wire schemas that do not mirror rows.

## Decision

- `packages/contract` holds the HttpApi groups, the OpenAPI document generated from them, the SSE event and Patch schemas, and field descriptors (ADR-0016). TypeScript clients import it; `pnpm check` fails if the committed OpenAPI document differs from a fresh generation.
- Wire schemas describe what a caller needs, not table rows. A storage rename never changes the wire.
- Versioning: the contract carries a major version, reported by `/health` and on every response. Within a major only additive changes are allowed (new optional fields, new routes, new event kinds that old clients may ignore). Removing or changing the meaning of anything bumps the major. client-core refuses a server whose major differs, with an error naming both versions.
- Every candidate 15 endpoint keeps its observable behaviour for the Oracle (ADR-0010), whatever the internal shape.

## Rejected

- Hand-written TypeScript clients: drift.
- GraphQL: no second schema language for one owner's data.

## Consequences

The mobile client later generates or imports from the same document.

## Amendment, 2026-11-21: candidate 15's local routes and the served document

- `local.databaseProof`, `local.nudge` and `local.runCommand` (`/local/database-proof`, `/local/nudge`, `/local/commands`) are not carried. They existed only to coordinate candidate 15's direct-writing CLI with its server, and the rewrite has no second writer (ADR-0002, ADR-0017). They are absent from the OpenAPI document and answer 404. 51 of candidate 15's 54 operations are carried.
- `GET /openapi.json` stays. It serves the server's own generated document, which lists exactly the operations the server serves.

## Amendment, 2026-11-21: the Patch stream's event set is closed

On `GET /profiles/{profile}/patches` the event set (`bootstrap`, `patch`, `reset`) is closed within a contract major. A client treats any other data-bearing event as a contract error, and adding a kind bumps the major. Comments and heartbeats stay ignorable. A skipped event in a stateful stream could hide a state transition. The legacy `/events` stream keeps the additive rule.
