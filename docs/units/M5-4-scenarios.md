# Series occurrences on the HTTP surface

Run `harness/scenarios/http-m54-series-occurrences.json` on an independently prepared Store for each build. The public fixture uses Profile `m54-series` and its scoped read-write credential `m54-series-writer`. Retain the setup and full HTTP exchanges separately for each build.

The seven requests create a Series, edit it, show the edited Task, skip its occurrence, show the cancelled Task, list open Tasks and show the successor. The edited title and Series id survive. The cancelled occurrence stays on October 26. The October 27 exception leaves exactly one open successor dated October 28. Its creation and update instants both come from the Skip reply.

Each build supplies five UUIDs, three UTC instants and the Create sequence. Edit and Skip use the Task id from Create and the concurrency Version returned by the preceding write. Their positions are one and two past Create in the same public generation. Seven response-header witnesses and 21 Version field witnesses cover the seven complete Task representations. Normalization is empty.

The candidate source was `d9a9ef9a8f7f1c49ba309025d33016471389669f`. The 24-member `M5-4/candidate-seven` archive has manifest SHA-256 `42e609756c9179106f192deaf0ba8976ab1d09bac2f29a7eeb657fc335b5ee33`. All seven stock requests returned 200. The canonical Scenario has the same JSON value as the proposed `8847de817b7e61469399c6e264652ac27ee56844b26ba9f740216917c4304678`. Its formatted file SHA-256 is `9f8b0db2c9db9d8936812100ec0c2773d270ff3ed14a9ff901a47d0c7a0d2c22`.

SURFACES replayed the retained candidate wire through the Scenario and exercised the classifier with a controlled rewrite side. The run matched 28 witnesses, nine captures and 29 bindings. Eleven altered responses failed, including changes to the successor date, its clock, the sequence offset, the Version representation and the contract-major header.

## Paired stock results

PLATFORM ran the seven requests twice on candidate `d9a9ef9a8f7f1c49ba309025d33016471389669f` and rewrite `350fa3900a3a7704d9f0c7bac5d45259f772b8ed` using the Scenario at `4358850463d37f58cc0e5ef7fbca519b45b2e1d1`. The candidate server SHA-256 was `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1`. The rewrite server SHA-256 was `fbb1eaedd4ec0a0926777e3380f446e7932943429ba00178e2363fafef0ab7f7`.

| Request | Result on both builds | Version in the live Task |
| --- | --- | --- |
| Create Series | COUNT=4 and the October 27 exception produced the first occurrence on October 26 | 1 |
| Edit Series and Show | Edit supplied COUNT=3. Both replies carried the same occurrence and the new title `Review final` | 2 |
| Skip Occurrence and Show | Both replies carried the cancelled October 26 occurrence | 3 |
| List open and Show successor | The only open Task was the October 28 successor. Both replies carried its id, its Series id and the two timestamps bound to Skip | 1 |

Candidate 15 returned `entity_version: 1` and the listed `row_version`. The rewrite returned the listed `version`. Each pair had 28 field and header witnesses, 7/7 steps on both builds, and zero unexplained or unwitnessed differences. Each run captured nine first observations. The Create sequence was 4 on both builds, so eight captures produced differing values. The raw comparison also recorded 27 differences tied to bound values per pair.

SURFACES checked the 28 raw response bodies and four served documents across four scratch homes with distinct scoped credentials and 20 distinct Task, Occurrence and Series ids. All 64 recorded process groups and four listeners cleared. The private 14-member archive `M5-4/canonical-pairs-350fa390` has manifest SHA-256 `18219b48afd2d650c99f2a778705190169ba0daa8781c23fad705f74be542775`. The first Oracle result hashes to `a61ff861fa7dccfc98b517626695479a5bd7c629a638658e309348570667a0ff` and the second to `e0899ecd06653b7e635a0d67792a2957a06e20165c42318589fdcdc84e2ff500`.

The Ledger credits the three Series operations and four live Version paths. The three mutation replies use `/body`. The open List uses `/body/0`. For the Edit Series refusal, the separate `M5-4/opposed-editseries-final-350fa390` packet records a stale Version 1 write returning 409 with the entire previous Version 2 Task, including its occurrence. The 25-member manifest is `83cf27a24389ae8ae316ee7e3b3182cc34ae6366ad63d154551a454bfd443273`. The separate Ledger row for the 409 `/latest` path awaits its intended Scenario.

## Ordinary Edit and live Series rules

Candidate 15 CLI attaches and detaches recurrence through ordinary Edit. The sanctioned rewrite operation `tasks.setRecurrence` accepts a Version, ordinary changes and either a rule or null. A generated client exercised the operation on `507448791d52d11d64dbfc41b8b077ad84e4c75f`, including a 409 and recovery. Four complete authorized History reads on that build agreed with the direct candidate CLI evidence. The 21-file generated-client packet has manifest `f9251782a8765943e6cb85cf45d7574d3f2dc488e86dc079b013af5c92a33a71`.

The shipping CLI comparison uses `harness/scenarios/cli-m54-set-recurrence.json`, SHA-256 `e19bc9c83350ab3f30ce6aa13c191498681213dbf7b3fe307d9fd237be129711`. The seven commands add a Task, read its first History entry, attach COUNT=2, detach with an empty flag, repeat the empty detach, complete the Task and read all five raw History entries. The stock candidate advanced the Task to Versions 2, 3 and 4 across the three Edits. The five recorded mutations were at sequences 3 through 7.

Only the seven CLI envelope clocks normalize. The first History read captures the actor as 32 lowercase hexadecimal characters and binds it into all five final rows. The other first observations are three allocated UUIDs and five Task instants. Within a reply the Scenario checks creation time against update time, occurrence Series id against the returned Series id, and completion time against update time. The five live Task replies have 15 Version witnesses. History retains its raw event fields. The 30-member candidate packet has manifest `34078be1512acab789af23ffc0ef448d04a92fc55b4118c43bae13777a782b1a`. A classifier check replayed those seven real outputs against a controlled rewrite projection. Seven altered projections failed. The `http.series.set-recurrence` row awaits the shipping CLI comparison.

The separate `sse.series.live-rules` row covers sharing live definitions between the CLI and Electron. In the 28-member candidate packet `M5-4/c15-arbitrary-successor-read`, the successor kept its id, Version 1 and occurrence through a sibling edit and detach. CLI Show and List first displayed COUNT=3, then COUNT=5. After detach both omitted the live rule and top-level Series id. The manifest is `631c5b76842093fa8bc2c82acb7228d16c68cc43d61317ff2c18e3976d748653`. The row awaits the synced producer and both shipping consumers.

## Degraded output after a confirmed write

L3 approved `cli.series.enrichment-unavailable` for the case where the server replies to a mutation and a subsequent read of the live Series fails. Candidate 15 presents the result using its local Store. The rewrite CLI may make at most two read attempts in about one second total. The mutation runs once.

| Authoritative reply | Required CLI result when the Series read fails |
| --- | --- |
| HTTP 200 | Exit 0 with the confirmed Task and its operation position. |
| HTTP 409 | Exit 4 with `occ_conflict`, the authorized latest Task and its current Version. |

The CLI omits the unverified rule and Series name, and since 2026-11-21 the five graph facts of an Edit, Done, Cancel or Reopen receipt, and preserves the normal stdout format. A 503 on the read produces one stderr line, `enrichment_unavailable: recurrence and graph facts omitted (server 503)`. An interruption or deadline before headers produces `enrichment_unavailable: recurrence and graph facts omitted (server unavailable)`. The witness exercises the 200 and 409 with a controlled 503, and one interruption without a status. Standalone Show and List keep their own read errors.

The pre-fix packaged comparison used the same stock server, independent scratch Profiles, and a peer that failed only the follow-up stream. Before adding the read, `21cabf47` returned Version 1 at `initial:3` for Add and `occ_conflict` with current Version 2 for stale Edit. The first consumer, `f0df0f5d`, replaced both results with `invalid_response`, exit 1. Both Stores recorded the same three outcomes at sequences 3, 4 and 5. The respective log hashes are `066f03c22588210ae21c6bc2a1598550311c31ffec4ff851004892edab484529` and `ca1a0fdaacfb649f844d19a81323f0e5cdb411cb7f14ec21d550977d7bd62ffb`. This comparison reproduces the regression. The row needs the corrected packaged witnesses for credit.

## Final CLI and enrichment witnesses

The shipping CLI and client-core were merged at `1d39853958764d64870b8ed2c1949f215c0bed47`. Both `cli-m54-set-recurrence` stock pairs on product `ca7ec8cb` compared seven commands per build. Candidate 15 used its direct-store ordinary Edit. The rewrite used `tasks.setRecurrence`. Attach at Version 2 returned the occurrence and COUNT=2 rule. Two successive detaches at Versions 3 and 4 returned no occurrence. Completing at Version 5 produced no successor. L2 checked the resolved argv, stdout, stderr, exits, resulting Tasks and all five History rows in each of the four independent Stores. The two Oracle result hashes are `589a2aa3b07c63d84cc856dee9cda64c2e5ecc2c967cf6b0d2b777fd5c195f7f` and `0b13c7c895334403bb2b78e2396ed4f6ccc0679036bf36e11d01001ddf39aaca`. [Packaged CLI evidence](M5-4-cli.md#review-round-3-after-p1)

For `cli-m54-confirmed-write-enrichment`, the controlled peer forwarded each real write once and recorded subsequent Series GETs. A 200 followed by two 503s retained exit 0, the Task and the committed operation position. A 409 followed by two 503s retained exit 4, the authorized latest Task and current Version 2. Both kept valid stdout, omitted the unverified Series name and rule, and emitted exactly one `enrichment_unavailable: recurrence omitted (server 503)` line on stderr. Pre-header disconnections reached the peer exactly twice with distinct Request IDs and preserved the 200 with `(server unavailable)`. A deadline before headers used the same diagnostic. An available second read returned the live rule. Public History and the peer’s request count confirmed one write per case. Candidate 15’s direct Store presenter has no follow-up HTTP read. The independent CLI receipt is `bc23326089a5df994106e874a331f6020dedf02144d2ab1192c6cb7604963033`. [Packaged regression](../../apps/cli/test/packaged/task-cli-write-enrichment.ts)

Since 2026-11-21 (L3, M5-6) the text is `enrichment_unavailable: recurrence and graph facts omitted (server <status>)`; the runs above predate it.
