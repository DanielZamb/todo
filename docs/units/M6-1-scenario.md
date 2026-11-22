# M6-1 Attachment HTTP Scenario

The 67 requests cover public reference Attachment writes, label and detach, image upload and read, and batch apply and dry run. They include malformed inputs, missing Tasks and Profiles, scoped and denied credentials, and complete public History reads. Three created Tasks anchor IDs and Versions for later requests. The image is a CRC-valid 68-byte PNG, SHA-256 `5e3d382db4dd83d59aa5742793ad6b7903409e865c83bcbc54835049f043bc15`. [Canonical Scenario](../../harness/scenarios/http-m61-attachments.json)

The canonical data is 393,349 bytes, SHA-256 `f79058314f5517e86a08b2f97983810f0875e04312e6d0ddc8cb3cf17b5ab4b4`. It has 88 request bindings, including 31 Version inputs, and 115 existing major-header or Version witnesses. Each build resolves its own Task Version at the exact response location before sending the consuming request.

## Managed files and writer identity

Each build supplies its configured database pathname and its named writer entry from the Owner’s public Token list on the Driver session. The first upload path is constructed from the database’s lexical parent, the managed attachments directory, and the UTF-8 hex of the Profile, Task and Attachment IDs. The input and returned Attachment fix the three identifiers and the PNG extension. The later stale reply and the two A History reads compare every path echo to this first observation. Machine paths stay in private raw receipts. The first History actor must equal the public ID of the read-write writer Token scoped to the same Profile. The other 42 actor occurrences bind to that observation. [Capture checks](../../harness/src/oracle-attachments.ts)

Upload samples the Attachment’s added time and the Task’s update time independently. A reference attach uses one observation for both fields. The seven named batch receipt clocks are the only normalizations. The two generated Attachment IDs first exposed by rejected History A and committed History C have public consumers in repeated History A and Show C respectively. Repeated History A compares a full 17-row template with 164 scalar bindings to the first read. The template fixes the remaining fields, object keys and array order. [Classifier tests](../../harness/test/m61-attachments.test.ts)

## Recorded HTTP comparison

The stock Driver and Scenario runner replayed the exact served documents and raw response bytes from candidate 15 and the working rewrite. Each role supplied its own database and writer metadata. All 67 requests resolved to their recorded method, path, credential label and input. The comparison matched 38 captures, 472 bindings, seven clocks and 115 Ledger differences with zero unexplained differences. Nine deliberate changes failed their expected checks, including a changed stable title in the repeated History, the wrong writer, an altered root, an altered path echo and a substituted generated ID. The private manifests for the candidate and working-rewrite 67-request recordings are `f8f3b9cbb6f2c205de038977d8c06a45ee96858b37fa21d3d81153a2b2259fce` and `b7a5b857b7367cda1ac6df2937a4669101a96d04c1f1cd202e3f840e3d81c637`.

This gate covers the comparison data and classifier. The two fresh product pairs and any Ledger credit use the non-author-gated shipping ref.
