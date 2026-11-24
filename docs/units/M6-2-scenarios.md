# M6-2 HTTP Scenarios

Batch Edit and Import each start in a fresh default Profile. An Owner issues a
read-write Token at `initial:3` and a read-only Token at `initial:4`. The side
adapter provides the public Token entries as `bulkWriter` and `bulkReader`,
and the observed Store schema version as `storeUserVersion`. The request
aliases are `owner`, `writer` and `reader`.

| Scenario | Compared requests per build | Literal Ledger witnesses | Captures | Independent report clocks |
| --- | ---: | ---: | ---: | ---: |
| [Batch Edit](../../harness/scenarios/http-m62-batch-edit.json) | 22 | 52 | 12 | 1 |
| [Import](../../harness/scenarios/http-m62-import.json) | 89 | 272 | 89 | 21 |

**Later change (P1 21b3086e):** Import has one more step, an `auth-window` named `im-window`, immediately before `reader-apply`, because `reader-apply` and `reader-preview` repeat one refusal key inside a run (the reader Token, `default`, `write_scope`). It has 90 steps for the same 89 requests; its SHA-256 is `9f6cc7427244314e5ccd4a99c9295ba0d90d0c9318a57692dabbfc175b55546c` (was `6e9a74ac9738a7a1c920b02a06211fc0c62022706295742e5ac67ee42743aa9e`). The counts in the table are requests, witnesses, captures and clocks and are unchanged.

**Later change (P1 79f92716, D2):** `im-window` is retired and the Scenario carries `"parity": "outcome"` for the same reason. It has 89 steps.

**Batch Edit.** The mixed preview and apply return an updated Task, a stale
Task and a missing Task in input order. The preview reports current Versions
1, 2 and null. Apply reports 2, 2 and null. Both item error times equal their
own report time. The successful Edit samples its own clock. Show, raw History
and Catalog distinguish the preview from the committed Edit at sequence 10
and the subsequent refusals at 11 and 12.

**Import.** The seven input rows include a forward Dependency, an update, an
unchanged Task, an invalid field, a prerequisite, an adoption and a blocked
atomic edit. The rejected atomic row is P1 and the child is P3. After the
prerequisite becomes available, these priorities make the public operation
order reproducible across independently allocated Task ids. Each mixed
report's nested Dependency error shares its planning time with the proposed
blocker's creation and update times. Actual committed Task times come from
their own writes. Three directed Shows use the previously observed ids and
return 404. Each recovery and message is checked as literal text around that
same id.

Two singleton close previews discover the closing and stale-close candidates
separately. After an intervening edit, apply uses each preview's external id,
Task id and Version. Its position equals the accepted cancellation's History
sequence, 19. Both cancellation `completed_at` values are null. A reread of
the stale Task's three raw History rows checks the full array, including the
rejection at 20 and the two generated ids in the attempted command. The
matched Overdue cut stays at 11 through mixed preview, advances to 17 after
mixed apply, and reaches 20 after the reviewed close.

Steps 37–63 compare two external ids that adopt one ordinary Task with a
control that adopts two different Tasks. Preview and apply each report the
colliding Task twice in the planned blocker list. The control reports both
complete Task bodies in public Task id order. Directed Shows and History
establish which adoptions committed. The respective final cuts are 24 and 29.

Steps 64–88 start with the target at Version 1 and fourteen public Creates
for prospective blockers. Both modes refuse the first adoption at 14
Dependencies against a limit of 13. The second adoption commits at
Version 15 with thirteen distinct edges and the external id `cap-beta`.
The Scenario checks Show, both graphs, every Mermaid node and edge and the
public cut at 59. The six HTTP advice witnesses cover the two messages in
each report, the durable refusal message and its serialized size in bytes
(372 on candidate 15 and 406 on the rewrite).

Step 89 rereads the target's complete 16-row History from step 87. Twelve
DependencyAdded times bind to their own rows on reread. The last event time
also matches the final Show's `updated_at`. Each build returned the exact
bytes of its first History read. A separate public Catalog check after the
repeat returned the step 88 body at the same cut.

The first Catalog stamp is reconstructed from the same build's Store version
and visible Profile tuples in response order. Later reads reuse that exact
stamp. History actors must match the issuing writer's public id. The complete
one-Version witness applies only at populated Task response roots. History
preserves its raw events. Raw headers also record timing on the two Owner
Batch refusals and the Owner Import preview. [Capture rules](../../harness/src/oracle-bulk.ts)

The original source replay covered all 116 request and response records
from the 22-step Batch and 36-step Import fixtures across both builds.
The extended Import replay also passed the two retained 88-request
recordings. The final 89-request recordings used candidate 15 at
`d9a9ef9a` and the integrated rewrite at `5ceca790`. The Oracle matched
all 89 responses on each side, including the six HTTP advice witnesses.
Thirteen changes to the extension recordings exercised blocker multiplicity,
ordering, the cap, graph output, advice and persisted event times.
Shipping comparisons and Ledger credit have separate receipts.

## Shipping stock pairs

SURFACES replayed both Batch pairs and both Import pairs from their public HTTP requests, full response bodies, headers, served documents and writer and reader Token metadata. Each of the eight fresh Store sessions had its own writer. Every computed Oracle result reproduced the archived result in full.

| Scenario | Candidate 15 | Rewrite | Requests per side in each pair | Pair 1 Oracle SHA-256 | Pair 2 Oracle SHA-256 |
| --- | --- | --- | ---: | --- | --- |
| Batch Edit | `d9a9ef9a` | `7425c61d` | 22 | `0c6b66e46d25c29e79665430f75989c922f5d333723b086975f183cd0616d0f8` | `4a7e0277c9e1e5b91f8f18668f3e436ebb7081d818f32e40d38e920e72760078` |
| Import | `d9a9ef9a` | `5ceca790` | 89 | `3ebbb2e973c6ee599726c6e6caa5005a86f3e184ea7a16010c882dccdeb4c518` | `278fe947a839383552e193534fb70f4fcf241166e4f2dd67c072904a9db87ca2` |

The 100-member Batch packet has manifest SHA-256 `78b7df048c3fde2559a17d0aaf215d605bc4fe8e225fe18952855c8c3dc7070b`. Both pairs matched all 52 literal Ledger witnesses. Preview preserved the public cut. Apply committed the accepted Task at 10 and recorded the stale and missing refusals at 11 and 12. All 32 History rows matched their issuing writer.

The 369-member Import packet has manifest SHA-256 `9dac173b584ae4093412feba8d1bc57428d6e2edd92e54e54dbc3c376f5e3217`. Each pair matched 272 witnesses, 89 differing captures, 609 differing bound values, 21 independent clocks and 14 formatted error strings. The public seed identities determine the full blocker bodies, graph ordering and each Mermaid edge. All 232 History rows matched their issuing writer. The four cap History rereads reproduced every byte of the corresponding first response.

| Credited row | Stock observation |
| --- | --- |
| `tasks.batchEdit` | Preview and apply each return accepted, stale and missing rows in order. Preview reports current Versions 1, 2 and null. Apply reports 2, 2 and null. Show and History confirm the single accepted write. |
| `tasks.importTasks` | Preview and apply exercise create, update, unchanged and rejected records, forward references, adoption and individually reviewed close candidates. The final cap target is `cap-beta` at Version 15 with thirteen distinct edges and public cut 59. |
| Import HTTP 200 nested blocker Task Version | Each side populates ten Task bodies across the mixed, collision and distinct preview/apply reports. Candidate 15 gives `entity_version: 1` and `row_version: 1`. The rewrite gives only `version: 1`. The two colliding entries identify the same Task, while the control reports two different Tasks. Public Shows and accepted adoptions establish the underlying Versions. |
| HTTP Import Dependency advice | The outer and nested message in both cap reports and the stored refusal message use each build's ruled wording. The sixth witness checks the UTF-8 size of the stored witness JSON, 372 and 406 bytes respectively. The final History repeat rechecks the whole original refusal. |

Only candidate 15's served document declares top-level 409 and 422 for these operations. Both stock pairs returned the item-level refusals inside HTTP 200 reports. The Import `done_dependents` Task root remains open. [M6-2 product evidence](M6-2.md)
