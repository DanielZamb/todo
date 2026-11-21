# M2-9 differential Scenarios

## Scoped Token revocation

Two independent stock Oracle runs matched the same three HTTP responses. An empty List under a Profile-scoped read-only Access Token returned 200 and `[]`. The Owner Session revoked the named Token with 204 and zero body bytes. Reusing that Token returned 401 with this complete JSON body.

```json
{"_tag":"Unauthorized","message":"revoked","exit_code":3,"exit_meaning":"not found or auth missing"}
```

Each response had one approved difference. The header `X-Todo-Contract-Major` was absent on candidate 15 and had the string value `1` on the rewrite. The Oracle reported all three witnesses and zero unwitnessed claims. An extra Task on the rewrite produced a structural difference at `list-authorized /body/0`. In the independent controlled replay, returning `invalid_credential` for the revoked Token failed the body assertion. The canonical assignment is `http.operation.credentials.revoketoken`. The general List and contract-header rows still require their other cases. [Scenario](../../harness/scenarios/m2-9-scoped-token.json)

| Compiled build | Source | CLI SHA-256 | Server SHA-256 |
| --- | --- | --- | --- |
| Candidate 15 | `d9a9ef9a8f7f1c49ba309025d33016471389669f` | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Rewrite | `f445858b0a43a5ee60f1ffd2242b15b49756e738` | `41dda54b7a0223062af8a62fbbb25a8d36dc7aa2698d2484daa8873713140ef0` | `ebd8ea41af874c4672df225bb99cfa54b6cb34df33d18e1d4cbc3b8d81e7644b` |

The public setup used CLI init on candidate 15 and the provisioning socket on the rewrite. Each run created a fresh Profile, an Owner Session and a named Access Token. A session-local adapter exchanged the two inert bearer labels for those credentials and preserved each request for the sandboxed HTTP client. The HTTP Driver checked each response against that build's served document.

The private PLATFORM archive `M2-9/scoped-token-f445858` retains 29 files, including the raw results, build identities and process receipts. The two combined matches both have SHA-256 `d364727036999f77d6300e7364929e6df5b2fdad78263bee0b6fa2fd26983cdb`. The changed-list result has SHA-256 `9675afd45b5fb438159a10233c73b8782152e0cc59a2ff9ec8123b5f6d6435fd`. Both runs of the original M1-9 Scenarios reached the recorded candidate results, 21 HTTP/SSE steps and 12 CLI steps. Both rewrite runs stopped at CLI init. Their full `incomplete` receipts remain in the same archive.

## Task core

Setup creates the Profile `task-core`, an Owner Session and its only Access Token, named `m29-task-writer` with `read-write` scope. Each build uses its own public provisioning and sign-in. The seven compared HTTP steps read the writer's public metadata as Owner, Create, Show, Edit, send a stale Edit, read History and reread the Token metadata. Both Edits use the Version observed by Show. History must contain Created, Edited and the rejected attempt in order, with the writer's actual credential id on each row. The raw History snapshots retain `entity_version` and `row_version`. [Task core Scenario](../../harness/scenarios/m2-9-task-core.json)

Create's sequence anchors the successful Edit at the next position and the rejected attempt one position later. The created and edited times bind from their writes. The rejected time first appears in History and must match the time in its nested attempted event. The Oracle retains each raw response and each difference, including the live Task Version fields and contract-major headers. This Scenario has zero normalized pointers.

The compiled candidate replay passed all seven steps, including stale HTTP 409 with the latest Task at Version 2. All five isolation controls passed, all 15 recorded process groups ended and the scratch root was released. A two-build controlled replay with distinct ids, UTC times and starting sequences matched the 19 named witnesses. Changed actor, timestamp, sequence, live Version and extra History fields each failed.

Eleven independent source mutants failed their targeted assertions, including selecting the candidate Version field for the rewrite, accepting a UTC capture of the wrong type, losing the relative sequence and accepting unequal rejection times. The private mutation receipt records the SHA-256 and exit code for each source. The document's SHA-256 is `bd74189e7ae90da8b2ed94d215336b814bb7082ba2e5bda47e73c1e739c9184f`.

The first stock comparison against `f445858b` was `incomplete`. Candidate 15 completed seven steps. The rewrite returned HTTP 200 at History, then failed four pointers within the rejected attempt's `violations[0].received`. Candidate 15 returned `kind: "TaskEdited"`, `task_id`, `from_version: 1` and the event's `occurred_at`. The rewrite exposed `kind: "EditTask"`, `id` and `expectedVersion: 1`. Both preserved the requested title. This run earned zero Task core rows. The private archive `M2-9/task-core-first-f445858` retains the raw HTTP observations and both Scenario results. The combined receipt has SHA-256 `78646c11ba4ced5f1fc44f2922007d7258893d6627b35280f103ff2dda25f849`.

Two intermediate runs at `33b09cf8` matched. Review found that the Store also changed the attempted event for same-Version definition collisions. The final producer change limits that behaviour to a stale Edit. Two serial runs at `1d93e5b9a1551a7c7e384c5421d29e0e262bd1dc` used the original Scenario and harness at `e5973e1885fea68505d4ea59767f1fcc694a93dc`. Both builds passed all seven steps in each run. Each comparison recorded 19 Ledger witnesses, seven captures, 29 bindings and zero unexplained or unwitnessed differences. The four scratch sessions produced four distinct Task ids and four distinct actor ids.

| Final stock artifact | SHA-256 |
| --- | --- |
| Rewrite CLI | `15696a2a3b655a74fe6a92b748f50bf63c16990d27e4e7bfea11caccfd9e1967` |
| Rewrite server | `261ed8ec79c0c7bb49c8342cd38cc3913bba4256c021128c61227f2dd9559ad4` |
| Rewrite SQLite sidecar | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |
| First combined result | `c0f820eb0116ee15524ba55e7799b0b43ab2dd3ea5e2a6bb19e101e395311d3b` |
| Second combined result | `d1a8389880201cbd48f82769d8e10ffe88f9ea8910faa466d19a9309ef5c0e39` |

The candidate binaries are identified in the scoped Token table above. The independent receipt audit read all 28 raw HTTP responses, checked each against its Scenario observation, verified all 23 files in the final archive and found zero live or unreaped members in its group receipts. The archive is `M2-9/task-core-final-1d93e5b9`, with manifest SHA-256 `67e5f9528de0c00045837909c8cfb9786530bcec010cdae97beda35e1bbb90c0`.

| Canonical Ledger row | Disposition | Evidence in both final runs |
| --- | --- | --- |
| `http.operation.credentials.listtokens` | parity | Both Owner reads returned the same scoped Token with exactly eight public metadata fields. |
| `http.operation.tasks.edit` | parity | The first Edit changed the title at Version 2. Reusing Version 1 returned 409 with that edited Task. |
| `http.task-version.tasks-create.200.body` | approved-difference | Create returned concurrency Version 1. |
| `http.task-version.tasks-show.200.body` | approved-difference | Show returned the created Task at Version 1. |
| `http.task-version.tasks-edit.200.body` | approved-difference | Edit returned the updated Task at Version 2. |
| `http.task-version.tasks-edit.409.latest` | approved-difference | The stale Edit returned that Task at Version 2 in `latest`. |

At each of the four live Task paths, candidate 15 returned `entity_version: 1` and the observed `row_version`. The rewrite returned only `version` for concurrency. The public Token keys were `id`, `kind`, `name`, `profile`, `scope`, `created_at`, `expires_at` and `revoked_at`. All three History events identified this Token as actor. The rejected attempt included the requested title and the event's own timestamp. Other refused History kinds have their own coverage in M7-9.

The seven green rows across the two Scenarios comprise three parity rows and four approved differences. General Create, Show, History, the contract header and the two-edit raw History cases still require their remaining literals. The CLI requirement lives on `cli.task-version.done.task` and is assigned to M4-2. Candidate 15 completed a Task using `--expected-version 2` and returned its new `row_version: 3`. Its rewrite CLI proof is open. [Candidate CLI recording](M1-9.md#cli)
