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

The private receipts are under `.scratch/l2/m79-*`. They include the original rejection, exact candidate observations and SHA-256 for each mutation. Candidate identity and build hashes are recorded in the [stock Task-core report](M2-9-scenarios.md). Logic passed, and the public Scenario ran against the real candidate server. Stock rewrite comparison and Ledger adjudication belong to PLATFORM's two-build run. There is no visual or owner-use claim for this data review.
