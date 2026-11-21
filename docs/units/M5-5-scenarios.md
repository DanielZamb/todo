# M5-5 Dependency HTTP Scenario

`harness/scenarios/http-m55-dependencies.json` compares 26 requests to `tasks.depend`, `tasks.undepend`, `tasks.batchDepend` and `tasks.graph`. Run it once per independently initialized pair with the stock HTTP Driver, Oracle, binaries and each build's served OpenAPI document. Keep the actual requests, response headers and bytes, build identities, listener and process receipts for each side.

## Setup and literal outcomes

The setup fixes the ids and baseline fields of Blocker-late, Blocker-early, Sink, Isolated, Foreign and Hidden. Their original Task timestamps are `2026-11-20T12:00:00.000Z`. The candidate loads a private pre-start fixture. The rewrite uses a test-only seed through its authorized Append path. Verify all six Tasks with public Show. Delete Hidden publicly and verify its Version 2 receipt at `initial:12` and subsequent 404. Use distinct Owner, scoped writer and scoped reader credential labels.

| Compared requests | Observable result |
| --- | --- |
| Read Sink, add Blocker-late, repeat on a stale Version, read the component | Single becomes chain. The first add commits at `initial:13`. The stale repeat succeeds unchanged. |
| Opposing edge at current and stale Versions | The current attempt reports the cycle. The stale attempt returns 409 and the authorized current Task. |
| Preview six items, re-read the chain, apply the same six, read the DAG | In order, the batch yields added, unchanged, cycle, Conflict, Profile mismatch and added. Preview leaves the chain intact. Preview and apply both report projected item sequences 16 and 20. Only apply returns the public operation position at 20. |
| Remove and re-add a redundant edge, remove the third edge, read the tree | The redundant add returns its warning and the blocker-to-dependent path. The three writes advance through sequences 21, 22 and 23. Graph reads preserve ordered nodes, edges, Mermaid text and the tree orientation. |
| Repeat removal, apply an unchanged batch, use a missing blocker | Pin the unchanged receipts and the two missing-blocker refusals. |
| Use read-only and foreign-scope credentials, access a never-present Profile, read a missing Task | Pin the two authority refusals. For the authorized never-present Profile, both single edge writes return typed 500, apply and preview return 200 with an ordered runtime refusal, and graph returns a minimal 404. The present Profile's missing Task has its own 404 body. |

## Clocks, sequences and Version

The central registry accounts for 40 clock leaves. Thirty are first observations. Nine of those are UTC captures with consumers. The other 21 have independently sampled, UTC-validated receipt clocks. The mixed batch's successful and graph-error items sample their own command clocks, including when adjacent values happen to match to the millisecond.

The four within-reply bindings tie the stale-Version item's error time to its preview or apply time, and the runtime item's error time to its absent-Profile preview or apply time. The six later bindings link a graph node's Task update to the single command or successful batch item that actually changed the Task. Fixed Task creation times and other pre-existing updates are literal.

The first add's public sequence is both a literal and the source for eleven relative sequence checks. Expected Versions on subsequent writes use that build's earlier edge or batch-item receipt where specified. Each response cites the contract-major header. Twelve live Task locations cite the Version ruling at three fields apiece. Eleven occur in graph nodes and one is the 409 latest Task. Each side retains its raw body.

## Evidence before the paired runs

The candidate proposal SHA-256 is `34594d28759e1b099132a5c1b3deb128cafaf1e23488a1921ae469996d3c722d`. Its clock provenance list is `e4b75ccccc76e982ad4076985cb7bf17f532a1c1df47de77553bdd78924c8249`. Replaying the 26 recorded candidate responses against a controlled rewrite fixture that varied all 30 first clocks independently matched all 62 citations. A separate replay of the recorded first rewrite draft stopped at preview. Its actual reply was HTTP 500 with `InternalError`. Deliberately changing the stale-item clock, graph update, apply sequence, Mermaid text, 409 Version, absent-item time or UTC validity each prevented a match.

The independent stock archive for `1aa19ec3` has 105 verified entries, manifest `d707e11207d4eb759006e637f1db4067300b4e6c68b6039615c3bf7f0d683ada`. The integrated `16e2a406` archive has 56 entries, manifest `0af41dc69dd30b0e0c1e8ccdd88b5c7fe02c7577598e0cfec0dda61bc1021be1`. Its 20 ordinary requests, 25 boundary requests and byte-exact 24-operation document supplement the Scenario. The two independent 26-step stock comparisons supply the evidence for Ledger adjudication.

## Paired stock results

Two serial runs of `http-m55-dependencies` matched on candidate `d9a9ef9a8f7f1c49ba309025d33016471389669f` and rewrite `4b741b7a32057742164001bafaa9f166c7bb61f2`. Both used the Scenario and harness at `711b58966063ab5e74033e41d530a323cd3e9866`. The Scenario SHA-256 is `cdf06b329b7df7420ffdb2960b1b6006a40b1dcd59c794fab2204da6f4b3b233`.

| Pair | Oracle result SHA-256 | Candidate / rewrite ports |
| --- | --- | --- |
| 1 | `74782773e6bd9b90ad59ff4cdb36367ad5e37bad154076e95fab1490cb37d106` | 59896 / 59919 |
| 2 | `bfc8425348db31d7873c8041f0b1cf3d8a7e6f88f2051fd4f382ae965fdd31f5` | 59982 / 59988 |

Each build completed all 26 requests in a separate database. SURFACES checked all 104 raw response bodies, request paths and payloads, HTTP statuses, credential labels, media types and contract headers against the stock receipts. All 24 public setup Shows matched the seed. Replaying the raw responses reproduced both Oracle results, including each of the 62 Ledger witnesses. Each pair reported 21 registered clock normalizations, nine captured clocks, ten clock bindings and zero unexplained or unwitnessed differences. The four server closure receipts recorded released listeners.

| Stock binary | Candidate SHA-256 | Rewrite SHA-256 |
| --- | --- | --- |
| Server | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` | `ce2a36fe1d7c466c8a1aa370076fbe1d6e02422ce0fe4900971424a82a25accb` |
| CLI | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` | `538554e771ac3a6db29af01987e3444d9f31d354ebb2de5bb95772c63717f5ea` |

The rewrite Engine SHA-256 is `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`. The private archive `M5-5/canonical-711b5896-on-4b741b7a` retains the per-build setup, raw requests and responses, served documents and closure receipts. Its 338-entry manifest SHA-256 is `617526a6ee5149572a840beb943f8f7d95339d083f4eabbc71c0b83dd79ce711`. The two 162-entry pair manifests are `3721144e15ba2192ed2a61e2872bcdb945d78a4ea9e957f8a9555325b4ed5f57` and `1c180f5eb783deef56be267832fd6cd4dc8ca8fec260ae5c29054ea9ed5a26e7`. The original preview 500 is preserved under `M5-5/preview-original-reproduction`, manifest `50b2ecbb06e866ffc6d9153a49bbcf3d358ea497eaabddee75731c35e07f7bf1`.

The Ledger credits four HTTP operations and two path-specific Version rows. `cycle-stale` compared the complete authorized latest Task at Version 1. Eleven Task occurrences across the five graph reads exercised the node Version row, including Versions 3, 1 and 5 in the final tree. The separate Dependency no-op ordering row still needs a no-History and no-wake witness and a stale-Generation refusal. The general contract-header row and the undepend 409 latest Task row also remain open.
