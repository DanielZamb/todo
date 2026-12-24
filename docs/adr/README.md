# Decisions

These records are the rewrite's architecture. Agents and code treat them as binding. A change that would contradict one stops and writes a new record or an explicit supersession instead of drifting. Domain words come from [CONTEXT.md](../../CONTEXT.md).

Record N here is decision DN on the architecture pages the owner aligned on (2026-11-21). The owner's answers behind them are batches 1 to 3 of the alignment, cited in each record.

Candidate 15's records are copied unchanged into [c15/](c15/). [ADR-0015](0015-domain-rules-carried.md) says which of them still bind and which are superseded. Where a carried record and a rewrite record disagree, the rewrite record wins.

## Index

| ID | Title | Status |
| --- | --- | --- |
| [0001](0001-effect-typescript-monorepo.md) | Effect TypeScript monorepo on pnpm, with Bun as runtime and compiler | accepted, 2026-11-21 |
| [0002](0002-server-is-the-only-gateway.md) | The server is the only gateway and the only process that opens SQLite | accepted, 2026-11-21 |
| [0003](0003-httpapi-openapi-single-contract.md) | One versioned contract: Effect HttpApi with generated OpenAPI | accepted, 2026-11-21 |
| [0004](0004-operation-log-and-one-write-boundary.md) | The operation log is the source of truth and store/append is the one write boundary | accepted, 2026-11-21 |
| [0005](0005-every-capability-in-cli-and-electron.md) | Every capability ships a CLI JSON primitive and Electron UI | accepted, 2026-11-21 |
| [0006](0006-electron-only.md) | Electron is the only desktop client; SwiftUI is removed | accepted, 2026-11-21 |
| [0007](0007-patch-sync-protocol.md) | Clients sync by Patches from a Cursor | accepted, 2026-11-21 |
| [0008](0008-headless-client-core.md) | A headless client-core is shared by every client | accepted, 2026-11-21 |
| [0009](0009-profiler-first-class.md) | The profiler is a first-class primitive | accepted, 2026-11-21 |
| [0010](0010-detached-harness-and-oracle.md) | A detached harness with a differential Oracle against candidate 15 | accepted, 2026-11-21 |
| [0011](0011-new-home-port-and-migrator.md) | A new home and port, and a one-way migrator at cutover | accepted, 2026-11-21 |
| [0012](0012-ui-sdk-with-prototype-design.md) | The renderer builds on ui-sdk with the candidate 16 prototype's design | accepted, 2026-11-21 |
| [0013](0013-server-core-structure-binds.md) | The server-core structure rules bind every package | accepted, 2026-11-21 |
| [0014](0014-reviews-before-and-after-parity.md) | Post-implementation review per unit; seats, verifiers and formal work only at the final gate | accepted, 2026-11-21 |
| [0015](0015-domain-rules-carried.md) | Candidate 15's domain rules are carried as written | accepted, 2026-11-21 |
| [0016](0016-field-descriptors.md) | Details are drawn from field descriptors in the contract | accepted, 2026-11-21 |
| [0017](0017-cli-through-client-core.md) | The CLI goes through client-core and starts the server on demand | accepted, 2026-11-21 |
| [0018](0018-wal-primitive.md) | WAL is a primitive owned by store/sqlite | accepted, 2026-11-21 |
| [0019](0019-per-task-version-cas.md) | Optimistic concurrency stays a per-Task Version compare-and-swap | accepted, 2026-11-21 |
| [0020](0020-patcher-is-a-derivation-dag.md) | The Patch builder is a derivation DAG | accepted, 2026-11-21 |
| [0021](0021-graph-primitive.md) | Graph is a primitive | accepted, 2026-11-21 |
| [0022](0022-search-primitive-in-client-core.md) | Search is a primitive that runs in client-core | accepted, 2026-11-21 |
| [0023](0023-filter-primitive.md) | Filter is a primitive with one grammar | accepted, 2026-11-21 |
| [0024](0024-styling-tailwind-tokens.md) | Styling is Tailwind v4 with the prototype's tokens | accepted, 2026-11-21 |
| [0025](0025-auth-and-test-isolation.md) | Auth is carried from candidate 15; client-core holds the credential; tests are isolated | accepted, 2026-11-21 |
| [0026](0026-final-gate-mobile-and-repo.md) | The final gate's formal models, mobile, and where the repo lives | accepted, 2026-11-21 |
| [0027](0027-vendored-sqlite-engine.md) | The server ships a vendored SQLite Engine, 3.51.3 or newer | accepted, 2026-11-21 |
| [0030](0030-cross-platform-sqlite-sidecar.md) | Cross-platform SQLite Engine sidecar and Windows runtime support | accepted, 2026-12-03 |
| [0031](0031-private-files-on-windows.md) | What "private" means on Windows | proposed, 2026-12-24 |
| [0032](0032-remote-hosts-by-ordered-routes.md) | A Remote host is reached by an ordered list of Routes | proposed, 2026-12-24 |

To add a record, take the next number, link it here, state what was rejected, and mark any record it replaces as superseded.
