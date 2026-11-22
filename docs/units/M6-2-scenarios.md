# M6-2 HTTP Scenarios

Batch Edit and Import each start in a fresh default Profile. An Owner issues a
read-write Token at `initial:3` and a read-only Token at `initial:4`. The side
adapter provides the public Token entries as `bulkWriter` and `bulkReader`,
and the observed Store schema version as `storeUserVersion`. The request
aliases are `owner`, `writer` and `reader`.

| Scenario | Compared requests per build | Literal Ledger witnesses | Captures | Independent report clocks |
| --- | ---: | ---: | ---: | ---: |
| [Batch Edit](../../harness/scenarios/http-m62-batch-edit.json) | 22 | 52 | 12 | 1 |
| [Import](../../harness/scenarios/http-m62-import.json) | 36 | 66 | 29 | 8 |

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
mixed apply, and ends at 20.

The first Catalog stamp is reconstructed from the same build's Store version
and visible Profile tuples in response order. Later reads reuse that exact
stamp. History actors must match the issuing writer's public id. The complete
one-Version witness applies only at populated Task response roots. History
preserves its raw events. Raw headers also record timing on the two Owner
Batch refusals and the Owner Import preview. [Capture rules](../../harness/src/oracle-bulk.ts)

The source replay used two genuine candidate 15 recordings and two aligned
working-rewrite recordings. Both served documents, all 116 request and
response records, and the public issuing entries were checked. Thirteen
deliberately changed responses or setup fields were detected. Shipping
executable pairs and parity credit have their own receipts.
