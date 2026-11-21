# M7-9 missing-Task History Scenario

Five writes to the same absent Task must return 404 and leave five readable History rows. The Scenario creates a separate Task to establish a sequence number. It then sends Edit, Delete, Complete, Cancel and Reopen as the same scoped writer. Each resulting row has reason `profile_mismatch` and identifies its attempted event as `TaskEdited`, `TaskDeleted`, `TaskCompleted`, `TaskCancelled` or `TaskReopened`, in that order. [Canonical Scenario](../../harness/scenarios/m7-9-missing-targets.json) · [Candidate source and literal records](M7-9.md)

The first History read checks the five sequences against the anchor Create's position plus 1 through 5. The writer id comes from the Owner's public Token listing. The event instant first appears in History. It must be a valid UTC instant and must equal the nested `received.occurred_at` on that same row. A second read checks the entire five-element array against those observed values. Each received object has exactly `kind`, `task_id` and `occurred_at`. Both Token listings and both History reads participate in the comparison.

The capture registry admits these five pairs only on the Scenario's `history` step for a successful `reads.history` request. M2-9 retains its one rejected Edit pair at row 2. The Scenario uses no normalization. Its 17 declared witnesses cover the contract-major header on all 11 responses and the three Version pointers on each of the anchor's Create and Show responses.

## Review and proof

The proposed data had SHA-256 `2dfbeb7fe95b19f38a2a3e4cc2ad8a152b9e88737873a5ef09972187f27f32e9`. The Oracle rejected its duplicate Show expectation at `/body/updated_at`. The first History read also lacked the five relative sequence checks already present on the reread. The reviewed Scenario removes the duplicate and checks the sequences on both reads. Its SHA-256 is `05be90eb296e59e6f4c824395493ecd3e40bbbe5afb30bb6f3aac0cd33cedc04`.

| Proof | Result |
| --- | --- |
| Compiled candidate 15, stock HTTP Driver | All 11 steps passed. The five writes returned 404 and both History reads returned 200. All five isolation controls passed, 19 process groups exited and the private scratch root was released. |
| Public Oracle with independent controlled builds | Matched across different actors, clocks and anchor sequences, with all 17 witnesses and zero unwitnessed claims. An incorrect same-row instant, an invalid UTC date, a wrong first-read sequence, an extra received key and an extra row each failed even when both builds returned the same defect. |
| Scope and sensitivity | Reusing a capture on the wrong Scenario, step, operation, status or row failed. The targeted Scenario, M2-9 and Ledger suites passed 34 tests. Twelve source-only mutations each made its named assertion fail with exit 1. The collector exited 0. [Tests](../../harness/test/m79-missing-targets.test.ts) |

The private SURFACES receipts are under `.scratch/l2/m79-*`. They include the original rejection, exact candidate observations and SHA-256 for each mutation. Candidate 15 was built from `d9a9ef9a8f7f1c49ba309025d33016471389669f`. Its CLI and server hashes are recorded in the [stock Task-core report](M2-9-scenarios.md).

## Stock comparison

Both stock runs used Scenario and harness commit `1701e8f327bd7ec8452e77645786206b36c7c08e`. Before the Store fix, candidate 15 completed 11 steps and the rewrite reached step 9, History. All five rewrite attempts stored the internal command and omitted the event instant from `received`. The original `incomplete` receipt has SHA-256 `f41149b4abea9471b860d47644cc0795fc20a2188563af67834445be68e4885c`.

| Fixed stock artifact or result | SHA-256 |
| --- | --- |
| Rewrite CLI from `7c8200a9c4515829cc007e80fc5375dd836a792d` | `bb442306d9f849b146ea8a82ae7cc11126df36259a37df43223d2d8f6accc483` |
| Rewrite server from the same source | `3f3cce209291aa9f7fd3f270aa5230baf04af27449548503481075d6e3a2e818` |
| Packaged SQLite Engine | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |
| First combined result | `ea97c90d71d41cca9e9a640c1a3283e4f520e8d04ebbdf463aa1c1a011ea7d7f` |
| Second combined result | `675030a35d9629b28e5b1967c5508f94d8accd5650e051b0d675310094817705` |

Both builds passed 11 steps in each run. Each comparison recorded 17 Ledger witnesses, 10 captures and 32 bindings, with zero unexplained differences. The independent review verified all 195 entries in archive `M7-9/missing-target-stock-7c8200a9` against manifest `490234f94dc9869826bde60da449dc60f59ab1aa25d383e68c05c3c269efba05`. It compared all 44 raw HTTP responses with their Scenario observations. The four first reads contained 20 exact refused History records across four distinct actors and four distinct anchor Tasks. Each reread reproduced its five records. All 102 group receipts reported zero remaining and zero unreaped members.

This proves the five missing-Task refusal branches for `http.operation.reads.history`. Its canonical Scenario also requires Dependency changes and redaction after Purge, so the row remains open. The two Version rows used for the anchor were already green. The general header, Delete, Transition and raw History Task snapshot rows still have outstanding cases. The Ledger retains seven green rows. Logic and stock API use are demonstrated. Visual capture and owner product use remain open.

## Class 2. Delete refused by Dependencies and by a stale Version

The nine-step [refused Delete Scenario](../../harness/scenarios/m7-9-refused-delete.json)
creates a blocker and a Task that depends on it, edits the blocker to Version 2,
then attempts two Deletes. Without approval, Version 2 gets a 422 with the
incident Dependency. With approval, Version 1 gets a 409 containing the
authorized current Task at Version 2. The stock supervisor must reopen the
same private database before the two full History reads and the final Owner
credential read. Each request uses the original credential for its role.

The second Create sequence must equal the first Create sequence plus one.
Both History reads bind every sequence to the first Create. The permission
refusal's `generated_at` is captured at the 422 and compared at all three
stored locations. Its stored witness contains the complete error and a byte
count of 503 for these literal facts. The stale refusal's instant first
appears at History row four and must equal its nested received instant. The
permission refusal has four received fields. The stale refusal has the same
four fields plus `changes: {}`. The full second read checks those key sets
and the five History rows. The 409 binds its Task timestamp to the earlier
Edit. The final Owner read verifies the original id, creation and expiry of
the writer credential. There are no normalized paths.

The proposed eight-step file had SHA-256
`518e9b7619ac0cd0679b8c3284d627e33e6567ad0afd32151cc03c58866ad02b`.
Its second Create sequence and both credential timestamps needed consumers.
The reviewed nine-step data has SHA-256
`3848c237e77c49f953d488b41ad7da1d5fc773cbd40f49660dfb0b8c3d386114`.
Existing Version witnesses cover both Creates and the Edit. The new Ledger
witness specification covers only the actual DELETE 409 at `/body/latest`.

| Check | Result |
| --- | --- |
| Native candidate 15 packet | All 19 entries verified against manifest `0961228c80097450eb46dd8e8612134914d5d3bf7b207b8ef7f0b423bb4837d3`. Both reopened History bodies hashed to `1cf82105b61839afc52a8d647d2253bb166dfcec37e35a23267da918f81ec48a`. This packet contains the original eight requests. |
| Public Oracle packet replay | Candidate wire bodies and controlled rewrite Version fields matched nine steps with 21 Ledger witnesses and zero unexplained differences. This replay reuses the saved public credential metadata at the ninth step. It makes no independent stock claim about that read. Five Node isolation controls passed and both groups ended. |
| Sensitivity | Nine altered results failed. They covered the second Create sequence, invalid UTC, both refusal timestamps, extra or missing received keys, stored witness size, credential expiry and an incorrect latest Version. |
| Classifier | The previous classifier rejected the 422 instant. The new tests and missing-target regression suite passed 29 cases. All 17 source-rule removals exited 1 at their named assertions. The collector exited 0. The private `m79-delete-mutants.log` records each source digest and exit. |

This review shows classifier logic and candidate wire evidence. PLATFORM
owns the original pre-fix run and the two fixed stock runs. Ledger credit
requires reviewing those receipts. No product Span, Budget or domain file changed.
