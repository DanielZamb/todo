# M6-1 Attachment HTTP Scenario

The 67 requests cover public reference Attachment writes, label and detach, image upload and read, and batch apply and dry run. They include malformed inputs, missing Tasks and Profiles, scoped and denied credentials, and complete public History reads. Three created Tasks anchor IDs and Versions for later requests. The image is a CRC-valid 68-byte PNG, SHA-256 `5e3d382db4dd83d59aa5742793ad6b7903409e865c83bcbc54835049f043bc15`. [Canonical Scenario](../../harness/scenarios/http-m61-attachments.json)

The canonical data is 393,349 bytes, SHA-256 `f79058314f5517e86a08b2f97983810f0875e04312e6d0ddc8cb3cf17b5ab4b4`. It has 88 request bindings, including 31 Version inputs, and 115 existing major-header or Version witnesses. Each build resolves its own Task Version at the exact response location before sending the consuming request.

**Later change (P1 21b3086e):** one `auth-window` step, `at-window`, now sits immediately before `scope-mismatch-attach`, because the refusal keys of the `m61-absent` and `invalid-credential` arms repeat inside one run and the two builds dedupe a repeated refusal inside a UTC minute. The file is 393,566 bytes, SHA-256 `fd358c7120b76598c8b66e62c7eb19b7f932ab7f6189143995de7597f3778d6f`; the 67 requests, 88 bindings, 38 captures and 115 witnesses are unchanged, and the figures above are those of the file as first reviewed.

**Later change (P1 79f92716, D2):** `at-window` is retired and the Scenario carries `"parity": "outcome"`: rows and positions are each build's own, so a refusal key that repeats across a UTC minute adds a gap and a record, not a failure. It has 67 steps again.

## Managed files and writer identity

Each build supplies its configured database pathname and its named writer entry from the Owner’s public Token list on the Driver session. The first upload path is constructed from the database’s lexical parent, the managed attachments directory, and the UTF-8 hex of the Profile, Task and Attachment IDs. The input and returned Attachment fix the three identifiers and the PNG extension. The later stale reply and the two A History reads compare every path echo to this first observation. Machine paths stay in private raw receipts. The first History actor must equal the public ID of the read-write writer Token scoped to the same Profile. The other 42 actor occurrences bind to that observation. [Capture checks](../../harness/src/oracle-attachments.ts)

Upload samples the Attachment’s added time and the Task’s update time independently. A reference attach uses one observation for both fields. The seven named batch receipt clocks are the only normalizations. The two generated Attachment IDs first exposed by rejected History A and committed History C have public consumers in repeated History A and Show C respectively. Repeated History A compares a full 17-row template with 164 scalar bindings to the first read. The template fixes the remaining fields, object keys and array order. [Classifier tests](../../harness/test/m61-attachments.test.ts)

## Recorded HTTP comparison

The stock Driver and Scenario runner replayed the exact served documents and raw response bytes from candidate 15 and the working rewrite. Each role supplied its own database and writer metadata. All 67 requests resolved to their recorded method, path, credential label and input. The comparison matched 38 captures, 472 bindings, seven clocks and 115 Ledger differences with zero unexplained differences. Nine deliberate changes failed their expected checks, including a changed stable title in the repeated History, the wrong writer, an altered root, an altered path echo and a substituted generated ID. The private manifests for the candidate and working-rewrite 67-request recordings are `f8f3b9cbb6f2c205de038977d8c06a45ee96858b37fa21d3d81153a2b2259fce` and `b7a5b857b7367cda1ac6df2937a4669101a96d04c1f1cd202e3f840e3d81c637`.

## Shipping stock pairs

Both pairs ran candidate 15 `d9a9ef9a` against rewrite `0e5ef0af` in four fresh Stores. Each side completed all 67 requests. SURFACES replayed the recorded methods, paths, credential labels, request bytes, served documents and raw response bytes through the canonical Driver and Oracle. The two complete results reproduced SHA-256 `f26410ffaf255aeea820b24f22ba08254711222e1e4fcef493512c231e3c4055` and `4e621ec0bbaa9510c9c4024b7c2f49ab025f70cdb0a7c9ae5176fa0f2c707841`. Each contained 115 Ledger witnesses, 38 captures, 472 bound differences, seven batch receipt clocks and zero unexpected or unwitnessed differences.

All 172 History actor fields matched their own writer’s public Token ID. All 24 managed paths matched the derivation from that session’s database and public IDs. The two independently captured upload instants had equal values in each shipping session. Each 17-row History A reread was byte-identical to its first response. The 584-file shipping manifest is `c970befd5da560380fae7cf5f8469d65830dc5aa07f15c5795d287ac45b08f8f`. The SURFACES replay receipt is `46a0ee35ef4a2fe817bc8806a37fa1d3c326c1bea1ff56d1dd274860e5902ef8`.

| Credited operation | Public observation |
| --- | --- |
| `tasks.attach` | A labeled mailto link and a second URI acquired distinct Attachment IDs. The final Show retained both references. |
| `tasks.attachMany` | Dry run and apply returned the same seven ordered outcomes, including invalid input and a Version conflict. Two items attached, one was unchanged and four were rejected. B’s History was unchanged after the dry run. Apply returned position `initial:28`. |
| `tasks.attachmentImage` | The scoped reader received `image/png` and the exact 68 uploaded bytes. Missing and detached images returned 404. A different Profile’s reader received 403. |
| `tasks.detach` | Detach at the expected Version removed the managed Attachment. The missing-ID and stale requests returned 404 and 409 respectively. Separate filesystem checks on candidate 15 and shipping-equivalent server source verified the original managed file remained intact after detach, and the public image read returned 404. |
| `tasks.labelAttachment` | Label changed the first reference to `Draft`. Clear removed the label. The second reference survived both writes, and the final Show returned the cleared state. |

The eight credited Task Version rows populate the following response roots. Each full candidate Task carried `entity_version: 1` and the listed `row_version`. Each corresponding rewrite Task carried the listed concurrency Version in `version` alone.

| Operation | 200 `/body` | 409 `/body/latest` |
| --- | --- | --- |
| `tasks.attach` | `attach-link` 2, `attach-second-uri` 3 | `attach-stale` 3 |
| `tasks.detach` | `detach` 7 | `detach-missing-stale` 5 |
| `tasks.labelAttachment` | `label` 4, `clear-label` 5 | `label-stale` 5 |
| `tasks.uploadAttachment` | `upload` 6 | `upload-stale` 6 |

The upload operation row remains open. The packaged rewrite accepted 20,971,520 decoded bytes and refused 20,971,521. The candidate recordings exercised the 68-byte image and format refusals. Completing the row requires both builds at the decoded-size boundary. The private manifests for the separate detach retention checks are `ac2ca2304e39b018d3fc6e035abe7ddd4eaee26d1de9122d18f16c1eeb7f0591` and `a3a30e0ede4d5c47c395de0ac338c76d8f087b1a6f520d0b98f3750c958f8406`. [M6-1 product evidence](M6-1.md)
