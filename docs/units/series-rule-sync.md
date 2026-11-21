# Series rule sync

Producer unit for the sanctioned Series rule sync, CLI and Electron parity extension. Branch `platform/series-rule-sync` started at `c5fe8dc5c207f1cb6785a0972c6a61f6b59a7f4c` and fast-forwarded to main `21ad5d5c90a8a597099b2a543971b79d21849d5d`, tree `d8903ed1551d18c739375dc879333d91a12cfe2c`. M5-4 has its own acceptance and report. [M5-4](M5-4.md)

The implementation commit is `28ebf47438b884de23b69630a968171c45f052d5`, tree `c611a30f9758f567d93ef4d89ef5d2cb6cb32480`.

## Public wire

New Bootstraps include `series`, an array of `{ id, recurrence }` sorted by Series id. An empty scope sends `[]`. A Patch includes `series` only when a visible definition changes. `series.upserted` replaces the full rule for an id. `series.removed` lists the ids to erase. Omission or an explicit empty delta leaves the map intact. Rollover omits the delta. The major-1 decoder accepts both fields as optional. The old decoder drops the additions, and the new decoder accepts the exact old envelopes. [Series schemas](../../packages/contract/src/sync/series.ts) · [Decoder tests](../../packages/contract/test/sync/series-envelopes.test.ts)

The signed Cursor now uses `view_schema: 2`. After checking credentials, MAC, Generation and scope, a schema mismatch produces a data-free `cursor_invalid` Reset and EOF. The next request without a Cursor obtains the authorized Bootstrap. Revocation closes the open stream and returns 401 on a new request. [Cursor decision](../../apps/server/src/feed/cursor.ts) · [Patch feed](../../apps/server/src/feed/patches.ts)

The served OpenAPI document is 1,547,049 bytes. Its SHA-256 is `47c9ac662d657dfc201fb610bb8ecc7bdbcafbccbb98d83141a15fbe2d354259`. The contract ID is `b07d2671685c591a39de1eb5a3a5a6570202e371f0431fdccb2c901c55ddfa17`. Under `/profiles/{profile}/patches` → `get.responses.200.content["text/event-stream"].schema.anyOf`, the only changes are these optional properties.

| Branch | Schema path | Added value |
| --- | --- | --- |
| Bootstrap, index 0 | `properties.data.contentSchema.properties.series` | Array of `{ id, recurrence }` |
| Patch, index 1 | `properties.data.contentSchema.properties.series` | Object requiring `upserted` of that array type and `removed` of Series ids |

Removing the two leaves reproduces all 29 previous operation definitions and shared schemas, with inventory hash `e91db69b758f2020b07dd73693c06e876719c595c6368b592457febe925c5e98`. Major 1, the three Patch event kinds, the Reset schema and legacy `/events` retain their definitions. [Served document test](../../packages/contract/test/openapi.test.ts)

## Read cut and replay

The authorized Store lease selects the rule and id of each live Series in the exact Profile alongside Tasks and the existing Catalog facts. The private cut keeps a live definition during a period with zero visible links so that a later link alone can publish it again. The projection sends a definition only when a visible Task links to it. An explicit `occurrence.series_id` takes precedence. Otherwise, an attached legacy origin can link to `legacy-series:<Task id>`. Duplicate links contribute one rule. [Store cut](../../packages/store/src/feed/cut.ts) · [Visibility projection](../../packages/sync/src/projection/visible-series.ts)

Replay imports the same committed `seriesChanges` function as Append and the v8 migration. Comparing the old and new file tails after the import line exited 0. The moved declarations are `SeriesChange`, `SeriesEvent` and `seriesChanges`. Replay validates Profile and id before folding live definitions. Public output exposes the id and current recurrence. The final grant fence and the Purge and Restore barriers remain in the feed. The 32 MiB coverage measurement counts the UTF-8 bytes of all private cut facts, including rules with zero visible links. Coverage still evicts beyond 64 cuts. [History function](../../packages/domain/src/history/series-facts.ts) · [Replay](../../packages/sync/src/replay/series.ts) · [Coverage](../../apps/server/src/feed/coverage.ts)

The narrow path handles a same-id, live-to-live rule change in a committed `TaskEdited`. It compares the actual Task facts and permits only Version and `updated_at` to differ. It also compares Profile, Dependency, Project and Tag facts. Catalog and Dependency ordering use priority, due date, creation time and id. Remaining energy and Ready/Blocked depend on the Dependencies, status and Energy. These inputs agree, and the Patch carries the real updated Task. Any other Task field or metadata change uses the full derivation. A compound Revert with a Dependency change also uses full derivation. Server search runs on the separate Catalog read path. [Eligibility](../../packages/sync/src/patch/rule-edit.ts) · [Advance](../../packages/sync/src/patch/advance.ts)

## Proof

The revised starting tree `9405a22b28513055ef35e99076939e04b077c6af` passed the frozen offline install and normal full compile with Engine 3.54.1. All five Node isolation controls passed before the first packaged run. The integrated locked workspace check exited 0. The protected stock and native batch exited 0 with 10 tests. Setup evidence contains inert labels and readiness metadata. [Stock Series test](../../apps/server/test/packaged-series-sync.test.ts) · [Packaged property](../../apps/server/test/patch-property.test.ts)

- The stock server published COUNT 3 and COUNT 5 under the same Series id. The successor kept its Task id, Version 1 and exact Occurrence. Detach removed the rule while the successor still linked to it. setRecurrence then reactivated the same id. Delete removed the last visible link. Scoped live and resumed streams agreed. A stale write and a foreign Profile's Series write sent no scoped data. Revocation closed the scoped stream.
- The packaged SQLite fixture read two local definitions and excluded a deliberately malformed foreign row before decoding. A legacy origin lost its public rule on Delete. A newly linked Task restored the rule on live and resumed delivery. The fixture also checked the signed schema-1 Cursor, the 65th cut's eviction, and the UTF-8 bytes of a large unlinked rule. Literal replay tests covered Revert and redacted Series History. [SQLite fixture](../../apps/server/test/fixtures/patch-property-series.ts) · [Sync tests](../../packages/sync/test/series.test.ts)
- M3-7 compared 924 start–target pairs across four seeds. The public client applied existing fields from server frames. A test observer applied only Series deltas and compared the map at every cut with an independently captured authorized Bootstrap. The suite also ran its clock, zone, crash, ordering, refusal and revocation tests, and the seeded Purge and Restore barriers. [Generated property](../../apps/server/test/fixtures/patch-property-generated.ts)
- The `TaskGraph.from` and `deriveCatalog` witnesses both recorded zero calls for the rule-only edit. Each recorded two for the text edit, Project and Tag metadata edit, and compound rule and Dependency Revert. The narrow Patch matched the full derivation. [Derivation tests](../../packages/sync/test/series.test.ts)
- PLATFORM reported exit 0 for an independent staged caller using the old client across 21 resume pairs. Its separate upgrade caller reopened an old scratch DB on the new server with the same Token and signing key. The old issued Cursor returned `cursor_invalid` before and after a fresh Bootstrap. The new Cursor resumed to the COUNT 5 Patch.
- The independent candidate 15 CLI evidence is the central `M5-4/c15-arbitrary-successor-read` archive, 28 members, with `SHA256SUMS` hash `631c5b76842093fa8bc2c82acb7228d16c68cc43d61317ff2c18e3976d748653`. CLI Show and List exposed COUNT 5 for the same successor at Version 1 and the same Occurrence and Series ids. After its sibling detached, they omitted top-level recurrence and Series id while the Occurrence remained intact. The candidate's HTTP Task stayed identical across those edits.

### Mutation results

Each compiled mutant built with exit 0 and failed its assertion with exit 1. The build and run groups emptied. Each binary and its scratch root were removed before the next mutation.

| Change | Failed assertion | Binary SHA-256 |
| --- | --- | --- |
| Suppress a changed definition | Seed 1 from seq 21 to 22 found COUNT 3 where the fresh Bootstrap had COUNT 5 | `2869db691164929f9e939152ac7ec0e51f0c5567c29024eff6b4373550af394c` |
| Drop the last removal | Seed 1 from seq 22 to 23 kept COUNT 5 where the fresh Bootstrap had an empty map | `680e891b040f881c65b7be144ae29e1dba360f6ae246aeee4fdb0174b1e4ad68` |
| Remove the Store Profile gate | With the malformed foreign row present, the scoped Bootstrap assertion got EOF | `3b42c13831f5a0e7eb31c8e34288c4cbe1d9ba70a1e7ca6d16ba96f05aae87ea` |
| Publish rules without a visible link | The exact Bootstrap included `legacy-series:detached` | `8fe09272e579cccacf1cb281446efa659c4bcc79275111a19ef04f0ae10ea83a` |
| Skip private rule bytes in coverage | The oversize cut was retained at seq 65 | `a0f05eebb3c8e149457ad6577593cfd7a850f43488d2d00e9baab0f70739820d` |
| Skip the Cursor schema fence | Schema 1 got `replay_expired` instead of `cursor_invalid` | `06330649371878a67c2f252b13655fb05b8e876ef56231566cdcd528c2b8027f` |

Four focused unit mutants also exited 1. Disabling the narrow path gave `[2, 2]` derivation calls where the expected counts were `[0, 0]`. Requiring the new Bootstrap field rejected the pre-extension shape with a missing key. Ignoring explicit links returned null for a Task with an explicit Occurrence and a detached legacy origin. Skipping redacted Series facts omitted the COUNT 5 upsert.

Local receipts are under `.scratch/series-rule-sync/`, including `base-install.log`, `base-compile.log`, `isolation.log`, `check-integrated.log`, `packaged-integrated.log`, `census-stock.log` and `mutant-*.log`. The stock and check census found zero members in the recorded groups and zero listeners on the recorded ports.

The author clean-clone gate on `28ebf47438b884de23b69630a968171c45f052d5` exited 0 (`gate-implementation.log`). The normal build of that commit exited 0. The server SHA-256 is `43de5f50b348621a22c7f310984cb1b145230fca1392fa930427090ca8ae2bd3`. Its Engine SHA-256 is `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`.

## Review and handoff

**Structure.** The feed owns transport and authorization. Store owns the leased reads, History supplies the resolved facts, and sync owns visibility, replay and Patch construction. Append owns mutation rules. The only new Domain file is the mechanically moved History helper. `seriesIdForTask` exposes link identity to Store, sync and the later client selector.

**Post-implementation.** Producer completion, caller usability, form, simplicity, soundness, naming and composition pass the author review. A caller gets rules in its first scoped read and applies changes with the existing Cursor. The old client continues to apply existing fields and recovers from its old Cursor through Bootstrap. A later client can consume the same rules through client-core with no extra read. Independent gating of the final commit belongs to PLATFORM.

**Proof levels.** Logic passes for the producer. Renderer capture and Owner use remain open. SURFACES owns the real client-core Series map across Bootstrap, resume, Reset and credential changes, the live-rule selector, CLI Show and List, and Electron Details and the recurrence dialog.

The unit reuses the Store read, materialization and encoding Spans. It adds no Interaction or Budget row, dependencies or CLI friction. Two proof repair rounds corrected fixture types and the staged Build ID, then preserved the exact 11,838,284-byte legacy client fixture.

## Independent PLATFORM review (§9)

**Structure passes.** The Store reads live Series definitions on the same authorized lease as Tasks. Sync publishes the rules linked to visible Tasks and uses the same committed History facts as Append and migration. The rule-only edit preserves the sibling's Version and skips graph and Catalog derivation. SURFACES reviewed both client-core fixture changes. The completed cuts include `series: []`, and only the historical 1,200-Task fixture omits the field to preserve its exact bytes.

**Post-implementation review passes for the producer.** An independent public caller exercised the committed server on a fresh database. It compared all 21 resume pairs against seven fresh Bootstraps across Create, Complete, Reopen, sibling edit, detach and reactivation. The successor stayed at Version 1 through COUNT 3 → 5 and detach. Direct reactivation took it to Version 2 with the same Series id. A cross-Profile request returned 403, revocation ended the open stream at EOF, and the served OpenAPI matched the generated file byte for byte. The 57-file committed caller manifest is `df17cc1f0740aab6ff146df594ff578d13d4873cd7e964be638899c9adddc4b5`.

On a separate physical database upgrade, a genuine schema-1 Cursor returned `cursor_invalid` before and after the new server covered its cut. The schema-2 Cursor resumed from that same cut. The staged caller and upgrade manifest is `23f0d45dfd3223d162d84e51c5dd4278c7f980293bee1715444e7a11874cecf3`. PLATFORM independently clean-gated both `28ebf474` and report `630a3a96`. SURFACES owns the shipping client map, CLI Show and List, and Electron Details and dialog. Their parity and rendered Budget proofs remain open.
