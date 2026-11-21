# M6-5 · Authorized Profile discovery

Author evidence recorded 2026-11-21 13:08:03 -0500. Branch `platform/m6-5-profile-list`. Source `2bec90ef6ef34739b8830f3dc1db8f88c8429121` from gated base `42bdfeb2a76b60695adf7cf104f67c8734f2e2d8`. M6-5 Task `fa6eb9d6-3e92-4fb9-8df2-5d5fecd38ccc` stays open for lookup, Profile deletion, and the rest of the Profile lifecycle.

`GET /profiles` supplies Profile discovery for M4-5 on the stock server. Its operation ID is `reads.profiles`. It uses bearer authentication and is the sixteenth generated operation in contract major 1.

## Wire contract

| Status | When it occurs and body |
| --- | --- |
| 200 | A `ProfileSummary[]`. Missing `include_projects` and `include_projects=false` omit `projects`. With `include_projects=true`, every row includes `projects`, an array of `{id,name}` with all defined Projects. Profiles with no Projects have `projects: []`. |
| 400 | The raw query guard returns `{exit_code:2,exit_meaning:"validation or usage",generated_at,code:"invalid_query",message}` for unknown parameter names. Invalid `ready` or `blocked` takes precedence and returns `{generated_at,code:"invalid_args",message}`. An empty, invalid, or repeated `include_projects` passes the name check and fails schema decoding. Its body is `{_tag:"BadRequest",message:"Invalid request query; check the endpoint schema and retry.",exit_code:2,exit_meaning:"validation or usage"}`, including with no bearer. |
| 401 | `{_tag:"Unauthorized",message,exit_code:3,exit_meaning:"not found or auth missing"}`. A missing, malformed, or unknown bearer has message `invalid_credential`. A retained expired or revoked credential has message `expired` or `revoked`. |
| 500 | A Store failure returns `{_tag:"InternalError",message:"Storage operation failed",exit_code:1,exit_meaning:"runtime failure"}`. The packaged test triggers this with an invalid persisted Profile name on a scratch database. |

The handler resolves a bearer for discovery without a requested Profile or a write. The shared credential check can refuse the bearer, and the Store omits tombstoned Profiles from the selected set. The transport guard can refuse Host or Origin before dispatch with 403. That guard is outside the operation's error table. Every observed rewrite application response contains `X-Todo-Contract-Major: 1`.

The OpenAPI success and query fragments match candidate 15 exactly. `visible_task_count` and `projects` are optional in the published Schema. Each actual response row contains `visible_task_count`, including zero. The flag controls the presence of `projects`. The reviewed status and body inventories and both router registration tests include exactly the added operation. Removing that operation from the generated JSON returns the preceding OpenAPI object exactly. The stock `GET /openapi.json` returns all 1,115,140 committed bytes, including the final newline.

| Artifact | SHA-256 |
| --- | --- |
| Generated `packages/contract/openapi.json` | `4e30f99e32ea725859c3eecf19f7af43505dab6f3a734e4cf1db841bb7418a85` |
| Canonical `CONTRACT_ID` | `bbe0182995f482d7a54f824190e0a5d6b136b2f57931deb37ee16f99590f893e` |

A scoped `GET /profiles` in the literal fixture returns the following body.

```json
[{"id":"team-2a","name":"Team 2","created_at":"2024-02-03T04:05:06.000Z","updated_at":"2024-02-04T05:06:07.000Z","open_task_count":3,"inbox_task_count":1,"visible_task_count":6}]
```

The same scoped call with `include_projects=true` returns this body.

```json
[{"id":"team-2a","name":"Team 2","created_at":"2024-02-03T04:05:06.000Z","updated_at":"2024-02-04T05:06:07.000Z","open_task_count":3,"inbox_task_count":1,"visible_task_count":6,"projects":[{"id":"a-team-10","name":"Team 10"},{"id":"a-team-2","name":"Team 2"},{"id":"a-zed","name":"Zed"},{"id":"a-accent","name":"Álpha"}]}]
```

## Store path

The read resolves the presented credential inside the Read cut before selecting Profiles or projections. An Owner Session or unscoped Access Token selects every live Profile. A scoped Access Token selects only its live Profile by id. Both Token scopes can read. Live selection shares the committed `ProfileDeleted` predicate and partial index. The packaged Engine's scoped plan searches the Profile primary key and `op_log_profile_deletions`. The Task aggregate uses `tasks_profile_id`, and the Project read uses the existing Profile-and-name index. All reads in the request use the same lease. Refused reads use the existing authority audit path.

The aggregate counts every nondeleted Task as visible. The open count requires `status=open`. Inbox also requires both dates to be null. Empty Profiles keep all three zeroes. Default summaries use the `und` collator with numeric and accent-sensitive comparison, followed by raw name and id. The directory sorts Profiles and Projects by raw code-unit name followed by id.

The one domain file added is `packages/domain/src/task-order/name-collation.ts`. The source file moved byte for byte from sync. The audit compared all declarations and dependencies in a single `cmp` with exit 0 and SHA-256 `7b8e6e58cbfc8ba9c48e987741fce21b8b0a30df807875d75600b695810c7805`. Store and sync use the same domain export. The existing Catalog tests pin Project and Tag order, including accented names, digit runs, raw name fallback, and id ties. Project names are unique within each Profile, so the literal directory fixture puts equal names in different Profiles and exercises the id tie on duplicate Profile names.

## Packaged and differential evidence

The protected packaged cases exercised the production router's registration in both directions and the public route over loopback on Engine 3.54.1. They asserted literal summaries and directories, strict decodes of success and failure, before and after Profile deletion, both Token scopes, no foreign rows, and positive and negative timing behavior. The named `recordProfileDeletion` fixture appends a typed committed `ProfileDeleted` and revokes scoped Access Tokens in one Writer transaction. It retains the Profile and Project projection rows so omission depends on the marker. A controlled malformed foreign Profile proves both that a scoped request stays within its Profile and that an unauthenticated request reaches credential refusal ahead of data materialization.

SURFACES approved the canonical Scenario `m6-5-profile-list` at `c3473a57fda7f6368888029ceb3355164f76de28`. The 13,047 bytes have SHA-256 `9ae7db772b58562a83ebaaba011987f9786171b3d6eef8d694bf0b4e82c23a9d`. Two serial pairs used the same exact Scenario with the stock HTTP Driver and `runOracle`. An external caller provided independent scratch HOMEs and SQLite databases. It bound the inert bearer labels on outgoing requests. Each Driver fetched the build's own OpenAPI and read the original HTTP responses. Both pairs passed all seven steps with zero normalization, zero unwitnessed differences, and only the existing per-step `/headers/x-todo-contract-major` Ledger differences.

The setup loaded fixed Profile ids and timestamps, overlapping Task and Project names, date and status facts, deleted Tasks, zero-task Projects, and scratch credential hashes. The c15 fixture writes its own projection and committed deletion, including c15's tombstone projection and revocation. The rewrite fixture uses its typed Store lease and the named deletion fixture. The private receipts identify each seed and include the facts, the public raw HTTP replies, binary identities, ports, command exits, and the outside process census. Setup precedes the comparison. The measured HTTP requests use stock handlers. The designated candidate binaries match the retained receipt's bytes, `todo --version`, and stock `GET /health` for source `d9a9ef9a8f7f1c49ba309025d33016471389669f`. Candidate SIGTERM shutdown returns 130, and rewrite shutdown returns 0.

The raw c15 probes observed all three 400 bodies, including conflicting and identical repeated flags. The candidate scheduler removed a Token that had already expired at boot. A separate scratch probe expired a retained Token after startup and received the tagged 401 with message `expired`.

## Spans and Budgets

The read emits existing `database` and `task_materialization` Spans with metadata `{"operation":"profiles","statement":"store.read"}` and the existing authentication and encoding Spans. A joined owner request on the packaged build recorded 0.232375 ms for `database` and 0.096916 ms for `task_materialization`. It returned `todo-handler;dur=3.845, todo-auth;dur=0.364, todo-db;dur=0.232, todo-encode;dur=0.06` in `Server-Timing`. The recorder joined the database and materialization Spans by the literal trace, request, and action ids and kept only the fixed metadata. Token and unauthorized responses omit `Server-Timing`. This is a single sample of the existing instrumentation. I03 `profileSwitch` and C05 `profile.list` retain their 20 ms median and 300 ms p99 Budgets at the interaction endpoint. End-to-end Budget measurement remains open.

## Author gates and review

Evidence is private in `.scratch/m65/`.

| Run | Exit | Receipt |
| --- | --- | --- |
| Frozen offline install and baseline `pnpm compile` with the Engine | 0 each | `baseline-install.log`, `baseline-compile.log` |
| Exact §5 profile and five Node controls under the shared lock | 0 | `controls.log` |
| Locked full `pnpm check` and source clean-clone gate | 0 each | `check-source-final.log`, `gate-source.log` |
| Committed native compile with the Engine and fixtures | 0 | `build-source.log`, `build-source-hashes.log` |
| Opt-in packaged HTTP and production registration cases | 0, 3 passed | `native-final.log`, `native-restored.log`, `rewrite-raw-final.jsonl` |
| Scoped query plans from packaged SQLite | 0 | `index-plans.log` |
| Canonical c15 Oracle pairs | 0 each | `oracle-1.log`, `oracle-2.log`, per-build receipts and wire files under `oracle-1/` and `oracle-2/` |
| Fourteen compiled rule removals | Compile 0 and HTTP assertion exit 1 each | `mutants/` has every binary SHA-256, exit, build and test log, and HTTP receipt |

The rule removals independently covered default collation and id tie, directory Profile order and id tie, directory Project order, credential scope, Profile tombstones, deleted Task exclusion, the open count's status check, Inbox status and each date, the flag branch, and credential-first selection. Each mutant failed on the assertion for its rule. The unmodified packaged build passed again after restoring all of them. Each closed mutant and Bun temporary was removed before the next mutant.

The author structure check found dedicated files for the HTTP adapter, the authorized read, and the SQL projection. The shared resolver owns credential validity and the committed deletion predicate owns tombstone selection. The post-implementation check used discovery from a stock server's published document, exercised a malformed flag and verified the corrected request, and followed the scoped path from bearer to indexed projections. The read takes a bearer and one optional flag. It preserves scope in one lease, distinguishes invalid input from auth refusal, and leaves the authority and live Profile selection available to future discovery reads. The contract review used one round to restore candidate 15's exact optional fields and schema annotations. Local preflight corrected a Schema method call, a test type guard, and formatting before the committed gate. L2 owns the independent review and merge. No CLI friction entries.

Logic passes through the author gates, the packaged cases, the compiled negative controls, and the two Oracle pairs. Hands-on use covers stock HTTP against scratch Stores. Renderer capture, Owner use, the Profile switcher and client endpoints, the production Profile deletion command, and lookup remain open.

## Independent review

**Structure passed.** The HTTP handler delegates to one authorized Store read. Credential resolution, live Profile selection and the count and Project queries share a Read lease. Both Catalog and Profile summaries import the same 421-byte name comparator. The directory has its own code-unit comparator for Profile and Project names. The independent declaration audit matched the complete moved file, including its id tie-break. No structure finding remains open.

**Post-implementation review passed for discovery.** An independent caller provisioned four Profiles through the socket, signed in, issued scoped and unscoped Tokens, and created, completed and deleted Tasks through HTTP. The baseline returned 404 at the first discovery request. A new build of source `2bec90ef6ef34739b8830f3dc1db8f88c8429121` passed the same caller. Its default response ordered Éclair, Team 2, Team 10, Zed. The directory ordered Team 10, Team 2, Zed, Éclair. Team 2 returned four visible Tasks, three open and one in the Inbox. The directory retained a Project whose only Task had been deleted. The scoped Token saw only Team 2 and received the literal `revoked` 401 after revocation. The server exited 0 and released its loopback port.

The independent document comparison matched candidate 15's entire success content, query parameters and bearer declaration. Removing the new path reproduced the preceding document object. The new `GET /openapi.json` response matched the committed bytes and the served `reads.profiles` declaration. The independent build's server SHA-256 matched the binary used in both Oracle runs.

L2 compared all 28 wire responses from four separate scratch homes to their Scenario observations and literal expectations. Each pair completed seven steps per build and had exactly seven approved contract-major header differences. The two result files each have SHA-256 `35ec7d331f5392adb5e03763b4c5cedec4b7268aadbf94a99271c879a95e4b9c`. The private PLATFORM archive `M6-5/stock-2bec90ef` includes the per-run process and setup receipts. Its manifest SHA-256 is `517b3d0ebaa36c427831e4d22260f800c3f8b2254eed1b0698154a32ea7e1968`.

All runs behind these findings ended. Independent clean clones exited 0 on the source and author report head `fcf8aac57cb1399fb7db6dbdedf92bbfef77e619`. The report-head gate was the last of those runs. The remaining Profile lifecycle work stays on M6-5.
