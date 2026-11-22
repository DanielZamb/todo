# M5-4 CLI recurrence activation

The CLI starts from `c5fe8dc5c207f1cb6785a0972c6a61f6b59a7f4c`. The base includes ordinary Quick add, the three stock Series operations, and the `tasks.setRecurrence` extension at `507448791d52d11d64dbfc41b8b077ad84e4c75f`. The request-path commit is `89566d364e800f828dd2a13a160117078e6857f7`, tree `984045c680716760a03150a0764bac5c643bf9b7`. [Platform contract and proof](M5-4.md)

## Command routing

Literal and parsed Add with a nonempty recurrence rule use `tasks.createSeries`. An omitted or empty recurrence flag uses `tasks.create`. The CLI checks the title-or-parse rule and parse text first. The existing preflight retains explicit field, Dependency, and Attachment checks. Explicit flags override the Quick add draft, and explicit Tags append to draft Tags.

In independent review round 1, candidate 15 reported a missing title for `--parse p1` before checking the recurrence flag or duplicate Dependencies. The request-path proof build inherited the earlier deferral's preflight order and reported the recurrence or Dependency error first. Parsed Add now completes the Quick add read before it checks the write flags. The packaged test checks both mixed-invalid cases, plus valid parse text with duplicate Dependencies, and verifies that each has one Parse request and zero writes.

The corrected request commit is `21cabf47e8947cf0a51d82b6a1fe83d4235a8a04`. L2 reran the unchanged four-case caller against candidate 15 and the corrected CLI. The four outcomes matched and the Lists stayed empty. The red receipt SHA-256 is `cd2123fc39276d9b6e26db5d0d8d880c9317093d5e62f06f4e34808a1953c28e`. The corrected receipt SHA-256 is `d9a78b5fa45bb79f252796d865c02831a920fd5b65e60ea07c25145a9923a583`. The independent rerun cleared 25 groups, two ports, and both roots.

Edit with an omitted recurrence flag uses `tasks.edit`, including on an Occurrence. Any explicit recurrence flag uses `tasks.setRecurrence` with the expected Version and the full edit patch. An empty argv element sends null, even as a repeated detach. A nonempty flag must decode as a rule. The server resolves the Series associated with the selected Task, including an existing tombstoned Series. This matches candidate 15's ordinary Edit. History uses the existing raw History read. Purge remains deferred. [CLI dispatch](../../apps/cli/src/task-writes.ts)

A stale write returns the current Version. A lost response after dispatch returns `write_outcome_unknown`. A following authorized Show and History establish the outcome. The CLI dispatches the write once.

## Request-path proof

The worker's receipts and rerunnable probe source are under `.scratch/evidence/M5-4-CLI/`. Builds use Bun 1.4.4 and frozen, offline dependencies. Each live run verifies product identities and the §5 controls before running the compiled products in private homes. The rewrite uses SQLite Engine 3.54.1.

| Run | Exit | Receipt |
| --- | --- | --- |
| Baseline compile | 0 | `base-compile.log`, `base.json` |
| Pre-fix CLI and early typed caller | 0 | `prefixed.log`, `prefixed-public-caller.json`, `public-caller.ts` |
| Locked `pnpm check` on the committed request path | 0 | `write-check.log` |
| Locked `pnpm check` after the precedence fix | 0 | `precedence-check.log` |
| Stable packaged recurrence and preflight | 0 each | `write-stable.log`, `write-deferred.log` |
| Packaged detach-route mutant | Build 0, proof 1 | `detach-mutant-build.log`, `detach-mutant.log` |

At 17:32:50 -05 the baseline CLI returned exit 2 and `not_yet_available` for a Version 1 attach. Its History still contained one committed Create at sequence 3. An independent typed client on the same private server attached the rule, received a 409 on a stale write, and read the current Version 2 through Show. It discarded the reply to a subsequent committed PATCH. The client reported `write_outcome_unknown` after one dispatch. Authorized Show read Version 3 and the same Occurrence, and History showed three committed entries and one rejection. Nine groups, one listener on port 49652, and the scratch root cleared. The server exited 0.

The stable request test pins both Add routes and their payloads, field precedence on parsed Add, ordinary Edit on an Occurrence, and Set recurrence on both an ordinary Task and an existing Occurrence. It observes a stale Conflict, an interrupted committed PATCH, the authorized recovery read, and two literal empty-argument detaches. It asserts Version changes and raw History across the committed and rejected edits. An earlier proxy buffered SSE to the end of the stream. The proxy now passes Bootstrap chunks through before the CLI closes the stream. [Packaged proof](../../apps/cli/test/packaged/task-cli-recurrence.ts) · [Friction log](../../possible-improvements.md)

The mutant sends null through ordinary Edit. The test fails at the first detach because Version 5 still carries the Occurrence. The mutant binary SHA-256 was `eaff026456981966a3ccba350a46f12937c70766834a57eca2ce31da6c286e1d`. The last request-path run ended at 17:40:47 -05. Its batch census found 44 empty process groups, closed ports 51574, 51579, 51607, and 51611, and three absent scratch roots. The mutant and closed Bun temporaries were removed. See `write-stable-census.json`.

The fixed precedence run exited 0. The old-order mutant built with exit 0 and failed the packaged test with exit 1 at the first mixed-invalid input. Its SHA-256 was `9610094c5707cadd6961fa626e93fe90ef2ab52b7cde0253bb53562bf1cd032c`. This round ended at 17:49:59 -05. The outside census found 27 empty groups, closed ports 53516, 53519, 53549, and 53552, and two absent roots. See `precedence-stable.log`, `precedence-mutant.log`, and `precedence-census.json`.

| Stable request artifact | SHA-256 |
| --- | --- |
| CLI | `8cc5d60d65c05bf03aac98409fba2a8acb1df1558ddb7a1387a3bc42c055c801` |
| Server | `3a2e7d6705c3f4cbc7e14b2e8480f61dc1cb1958fabaf0ea5b1868dd26fa579b` |
| SQLite Engine | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |

The round 1 replacement CLI SHA-256 is `dc086a4aa5178f0b820d481c9cdab9d22137c3c73050bda28c26d8da5cf0cd50`. Its server SHA-256 is `364218edc5e4122ff32dbd53a5921199679e981df28e05a71b1b69ed796ba996`. The Engine bytes match the original request build.

## Stock comparison

The canonical `cli-m54-set-recurrence` Scenario and classifier are at `9a93be3af8d424f346cad92a2036dd0d60759e4c`. PLATFORM ran the exact clean-clone gate with exit 0. The Scenario has SHA-256 `e19bc9c83350ab3f30ce6aa13c191498681213dbf7b3fe307d9fd237be129711`. It captures all five raw History entries after seven stock CLI requests per build. The attach argument is 88 bytes and parses as the literal COUNT=2 rule. The detach steps each carry a literal empty argument.

The candidate recording in `M5-4/cli-set-recurrence-proposal` has 30 verified manifest members and manifest SHA-256 `34078be1512acab789af23ffc0ef448d04a92fc55b4118c43bae13777a782b1a`. The four-write typed client archive `M5-4/extension-client-50744879` has 21 verified members and manifest SHA-256 `f9251782a8765943e6cb85cf45d7574d3f2dc488e86dc079b013af5c92a33a71`. The live-rule successor proof uses the separate 28-member `M5-4/c15-arbitrary-successor-read` archive with manifest SHA-256 `631c5b76842093fa8bc2c82acb7228d16c68cc43d61317ff2c18e3976d748653`. [Canonical Scenario report](M5-4-scenarios.md)

## Authorized Series reads

Client-core indexes the live Series rules in the authorized Profile cut. Bootstrap replaces the map. Patch applies its Series upserts and removals with the same Profile, Generation, and predecessor checks as the rest of the cut. Reset and scope retirement clear the published snapshot. The selector uses the domain's `seriesIdForTask` to resolve explicit Occurrences and non-detached legacy Tasks. A missing live definition leaves recurrence and the top-level Series id absent.

CLI Show, List, mutation replies, and current-record errors use that selector. Show and single-Task receipts materialize an empty Attachment array. List preserves an absent Attachment property. JSON schema describes both forms. CLI Show and mutation receipts read an authorized Bootstrap for the Series rule alongside the ordinary Task response. List uses its existing synchronized cut. [Client-core selector](../../packages/client-core/src/profile-store.ts) · [CLI view](../../apps/cli/src/task-output.ts)

The map and its tests landed at `4ef94fe64d3137473fd897b273b7c1228110aae1`. The CLI consumer landed at `d8a788eb247d27af7ec61558f26677a2c147ec57`. Both packages typechecked, the three focused tests passed, and four mutations of the Series upsert, removal, legacy lookup, and Generation fence failed their intended tests. The full check and packaged lifecycle suite both exited 0 on the consumer commit. The recurrence-specific packaged proof also verified live rule output on literal and parsed Add, the stale Edit's current record, and the Show after one committed write lost its reply. [Profile sync tests](../../packages/client-core/test/series-rules.test.ts) · [Packaged recurrence proof](../../apps/cli/test/packaged/task-cli-recurrence.ts)

## Shipping comparisons

The frozen product source is the worker merge `f0df0f5d3ffdccecc930d9e8cef7c8fcadf4378d`, tree `5260494070028798604bb8a131bad688c8c6e8c0`. It merges main `dbbb736b6a62c2c499c95fa75656a20e17bd301d`, which contains the independently gated producer `28ebf47438b884de23b69630a968171c45f052d5`. The canonical Scenario and classifier match `9a93be3af8d424f346cad92a2036dd0d60759e4c` byte for byte.

| Frozen artifact | SHA-256 |
| --- | --- |
| Candidate 15 CLI | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` |
| Candidate 15 server | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Rewrite CLI | `ebca365ea5afb13c53a50e9ca54319951f2d19767bcefe88b65d685bb71813d3` |
| Rewrite server | `1e48002f91ed5e81926cff712ba7e847b14a50e573a51b72fc41577f89e2de85` |
| Rewrite SQLite Engine | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |

Each serial pair matched seven requests on both genuine stock CLIs. The audit verified 28 literal process observations across four independent Stores, with separate Task ids and authenticated actors. Each pair had 67 bindings, nine captures, 15 approved Version differences, seven receipt clock normalizations, and zero unexpected or unwitnessed differences. The actual argv preserves both empty detach arguments. All 28 requests exited 0 with null signal and empty stderr. Each final History contains all five raw entries at sequences 3 through 7. The CLI preserves the historical `entity_version` and `row_version` keys inside those entries.

The per-side receipts contain the full Oracle observations and raw stdout and stderr. The pair logs also hold actual argv, the setup commands, released private directories, and both served OpenAPI headers. The candidate served document SHA-256 is `7e7797d562a0278475a0ff97ac3e7ec3b368cd5c0203faedd8739bf2cac8b885`. The rewrite served document SHA-256 is `47c9ac662d657dfc201fb610bb8ecc7bdbcafbccbb98d83141a15fbe2d354259`. The rewrite response carries contract major 1.

| Raw receipt | SHA-256 |
| --- | --- |
| `pair-1-candidate-raw.json` | `5961680430a1c64a7ba8bb5123841542e7045a9948ca00bfea6adfb78d5e5e9d` |
| `pair-1-rewrite-raw.json` | `7edd85b9a8095929f79c7db0b232457027cc34a6ed14f43f7ab5c90f317dee80` |
| `pair-2-candidate-raw.json` | `6fd17c8a4eea2d2c983bacfa0e9e89b66029c6cc4779ecffec7583e2052c6437` |
| `pair-2-rewrite-raw.json` | `16f10015b687ab223d0ddac3c38b195995780af23135fe1271b02f04461c09cf` |
| `shipping-successor.json` | `6cffb45ddc1418d5417bd7964b3ecb4981d484e1c083ffcdb8ab63c54f745910` |
| `shipping-sensitivity.json` | `c760754aefa37e4410c80725d029f812f82edc382beecef7d7ece860f18c8c43` |

In the separate successor run, the rewrite created COUNT=3 using stock CLI Add and completed the first Occurrence. The successor remained Version 1 with the same id, Occurrence, and timestamps. Whole Show records and matching List rows agreed with the candidate archive across COUNT=3, the sibling Edit to COUNT=5, and the sibling detach. The comparison binds allocated ids, the two stable timestamps, and the Version representation. Show includes `attachments: []`, and List omits the Attachment property on the successor. The final successor History contains only the completing operation that created it. L2 independently repeated the comparison, including the unchanged HTTP Task, on the frozen product. Its receipt SHA-256 is `ac350acee9091df4118c14db99d4e861a228d13724bd9f9ddd0df9211d71ee45`.

The sensitivity build routes null through ordinary Edit. Its CLI SHA-256 was `6147c5da1a40e9009551c28ac181c4e12dacd36ec3c5f6a8372f5e4f76c069eb`. Both sides ran all seven commands. The rewrite retained the Occurrence on the first detach, omitted the Series tombstone from that History entry, and produced an extra successor on completion. The Oracle rejected the full final History. An initial wrapper expected the earlier detach step to fail first. The corrected check asserts the final History difference and exited 0 on a fresh pair. The compiled mutant and Bun temporaries were removed.

The last shipping run ended at 18:10:34 -05. The outside census found 130 empty groups, nine closed listeners, and 13 absent private roots, including both sensitivity runs. The 33-member proof manifest is `b93740f8dc3b27c7c757b35c133ea21570b0dddd36773ebda2a02eebb2f38a0a`. The receipts and runner source stay in `.scratch/evidence/M5-4-CLI/`. The frozen shipping product remains available for L2's independent audit and gate.

## Review round 2 and replacement product

L2 found that a 503 on the next Bootstrap could hide a confirmed write or Conflict. The worker reproduced it on the same stock server with L2's unchanged protected caller before editing. The request-only CLI retained Add exit 0 and stale Edit exit 4. The first shipping CLI returned exit 1 and `invalid_response` for both commands after receiving write responses of 200 and 409. Both writes were dispatched once. History recorded the same Create, Edit, and rejected attempt at sequences 3, 4, and 5. The red logs are `postwrite-precedence-red.log` and `postwrite-shipping-red.log`. Their outside census cleared 19 groups, four ports, and two roots.

L3 approved best-effort recurrence enrichment after a confirmed write response. The replacement uses one 1,000 ms deadline for at most two read attempts. It keeps the authoritative Task and operation position from a 200 or the authorized current record and `occ_conflict` exit 4 from a 409. If enrichment fails, the receipt omits unverified metadata and keeps the actual Occurrence and its identifiers. The CLI writes one `enrichment_unavailable: recurrence and graph facts omitted (server <status>)` line to stderr. The numeric status comes from client-core. Without received headers the spelling is `server unavailable`. Standalone Show and List still report their read failures. [Receipt enrichment](../../apps/cli/src/task-scope.ts) · [Patch status handling](../../packages/client-core/src/patch-feed.ts) · [Friction log](../../possible-improvements.md)

The packaged test observed one 200 write and one 409 write in the 503 cases. Each made two enrichment requests and returned its authoritative result with the exact stderr line. It also verifies a successful retry with a live rule, an interrupted read before headers, a delayed 503 followed by a stalled retry under the shared deadline, and an empty stream after HTTP 200 headers. Both standalone reads returned their errors. The local locked `pnpm check` and the packaged test exited 0. [Packaged regression](../../apps/cli/test/packaged/task-cli-write-enrichment.ts)

| Mutation | CLI SHA-256 | Compiled proof |
| --- | --- | --- |
| Replace the receipt with the enrichment failure | `9423458e6c6944751d448d9266383a8e7a51a0abea5466bf6db2785af0747fe2` | Exited 1 after Add returned exit 1 instead of the acknowledged result and warning |
| Allow a third attempt | `39de6ddaabc02fff9c076396575615c81d79257a9824e09b3be9ba6b5c232a08` | Exited 1 at the third recorded 503 |
| Start a fresh deadline on each attempt | `47f45b2f82f04df450e6a37600fb4f12f5b30e07ba085b6b26f9856db2ead6d9` | Exited 1 when the delayed 503 and stalled retry exceeded the test's deadline bound |

The replacement product source is `5e5bfe27464349309217bb5c4f5d7a35486e5172`, tree `5f0ec99eb13c7c8a92988629e4c095a1051b9330`. Its CLI SHA-256 is `a15bc5f2eec5c339d1d0324f6fb6fb010b70877644861810908c5398d95a836b`, and its server SHA-256 is `c1bbad16e7c66caf3443396b3c922091f6e3c559292406b9b87cbcaded9c9fe6`. The Engine and contract identities match the previous shipping product.

Both replacement serial pairs matched all seven commands per build with zero unexpected or unwitnessed differences. The replacement audit verified all 28 actual argv and process receipts, the four independent Stores, and all five raw History entries per side. The independently stored successor fixture again matched its six Show and List observations. Original receipts stay in place. The replacement per-side files are `ack-pair-{1,2}-{candidate,rewrite}-raw.json`, with combined observations and raw argv and setup in `ack-pair-{1,2}.{json,log}`. The successor is `ack-successor.json`.

The last replacement run ended at 18:26:08 -05. The outside census found 184 empty groups, 13 closed listeners, and 11 absent roots across the replacement tests, stock runs, and mutants. The mutant binaries and Bun temporaries were removed. The replacement 30-member manifest `ack-SHA256SUMS` has SHA-256 `b6ed80acfbff299927f53322c5a557e6c45ab9eeeb75b1f9f797063d6f2581b8`.

## Review round 3 after P1

The worker merged main `6dbc7b5da78d0f622fcb31e7ddbb4804f3790bf6` into frozen round 2 head `1eda9d06187d77f6ed65296fa2801556b9b031b8`. The CLI now passes P1's `freshConnection: true` on each post-write enrichment read. Both attempts still share one 1,000 ms deadline. Standalone reads retain their original request options. The round 3 change is confined to the CLI and its test fixtures. [CLI enrichment](../../apps/cli/src/task-scope.ts) · [P1 transport proof](p1-write-transport.md)

The retained pre-header trace `m54-ack-read-requests-attribution.log`, SHA-256 `2ebe7d51dffb01ba0e9ff020b7a2609cabd1f295086877c69702c7cd1e196a60`, records three peer GETs after one confirmed write. Bun replayed the first interrupted GET with its original Request ID. The unchanged L2 caller ran on the fixed product and exited 0. The same interruption produced two peer GETs with distinct Request IDs. The tracked fixture records one write and the two GETs within one Trace. The Task and operation position agree with the single committed Edit in History. The CLI exits 0 and prints one `enrichment_unavailable: recurrence omitted (server unavailable)` line. The saved trace supplies the negative observation. [Packaged regression](../../apps/cli/test/packaged/task-cli-write-enrichment.ts)

Since 2026-11-21 (L3, M5-6) the text is `enrichment_unavailable: recurrence and graph facts omitted (server <status>)`; the runs above predate it.

The existing and tracked packaged callers exited 0. They cover the 200 and 409 responses followed by two 503s, one stalled read before headers, a delayed 503 followed by a stalled read within the shared deadline, successful enrichment on the second read, the empty HTTP 200 stream, and visible standalone Show and List failures. The locked local `pnpm check` exited 0 at 19:17:13 -05.

The frozen round 3 product is `ca7ec8cbf4b11a44dbf8936f232770e6a6a71571`, tree `bd2f8039b7064f43a781c2a773cb5416ce5c252b`. Its CLI SHA-256 is `6b0a8b36627109ba968f6a866e6815eae6bc8e493bd3099d1641694c05954bc2`, and its server SHA-256 is `67fc0503df78889c310575559468f41eb5b64f89011debd91a3cfcc0e60d879e`. The Engine and contract identities match the previous shipping product. The unchanged caller driver and peer hashes are `fd9654f91acec1e20e11dc3cceddcdb0461b926a2896700d591e77bc393b3425` and `88f6b3a1be527834b24652e7c7e32bd848a56e1449e9567b73585b3d02d1db1e`.

Both fresh stock pairs matched all seven commands on each side. Each pair classified the same 98 differences with zero unexpected or unwitnessed differences. The audit checked 28 process receipts, four independent Stores, and five raw History entries per side. The separate successor comparison passed all six Show and List observations against the retained candidate archive. The raw outputs are `r3-pair-{1,2}-{candidate,rewrite}-raw.json` and `r3-successor.json`. The earlier round 2 manifest still verifies all 30 members.

The last protected product run ended at 19:16:06 -05. Its outside census found 119 empty groups, nine closed listeners, and nine absent roots. Port 14310 had no listener when the lease was released. The local gate group also drained. The 23-member round 3 manifest `r3-SHA256SUMS` has SHA-256 `33ae6d4d8c2de9838f36840d93fe770b5ecd968927178392b6de8343c434e6c4`.

L2 independently ran the retained caller against the frozen round 3 product. The pre-header case recorded one confirmed write, two GETs with distinct Request IDs, exit 0, and the no-status diagnostic. The 503 cases retained their authoritative 200 and 409 outputs. The deadline and healthy retry cases also passed. The independent census cleared 12 groups, both listeners, and one root. The receipt SHA-256 is `bc23326089a5df994106e874a331f6020dedf02144d2ab1192c6cb7604963033`.

## Proof levels and remaining work

**Looks right in a capture.** The captured CLI JSON matches the Scenario and successor archive. This unit includes no renderer capture.

**Logic passes.** The paired stock Oracle, raw History sensitivity, packaged route and recovery tests, shared selector tests, and full local check passed their respective assertions. No files were added to `packages/domain` by the CLI and client-core work.

**Used for real.** The proof ran against private Stores. Owner use and the renderer Details and dialog follow separately. The existing CLI Add and Edit Interactions share their Traces with `tasks.createSeries` and `tasks.setRecurrence`. No new Interaction or Budget row was needed, and the rendered Budget was not measured here.
