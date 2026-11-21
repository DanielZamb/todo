# M3-3a authorized Profile reads

Task `59c2486b-b20f-4e99-997e-6064de51973a` stays open for M3-3b. This first commit gives the M2-7B caller a shared Profile classification.

## L2 review of the Profile classification

**Structure — PASS.** One lookup on the authorization lease distinguishes an
absent id, a live Profile and a retained deletion. Its deletion predicate also
defines the v7 partial index. The index can be rebuilt from the Operation log.
The opaque grant resolves within the authority that issued it. The existing
large Append, Dependency and metadata fixtures only update the schema version
assertions in this commit.

**Post-implementation review — PASS.** A separate packaged caller first
reproduced the missing check on the previous line. Its retained deletion still
yielded a read result, and the caller exited 1. Against the reviewed source
the same caller exited 0. A surviving Session saw `profile_deleted` for Show,
History and authorized Append. The same reader saw `profile_absent` for a
never-created Profile. A Token for another Profile saw `profile_scope`, and a
revoked Token saw `revoked`. Two provisioning requests for the deleted name
produced one new live id and preserved the old id. The independent fixture's
tombstone was at sequence 5. The author's separate sequence-6 case exercised
List and observed the partial index before and after rebuild.

My clean-clone gate on `acfc814a465bf3fe5b3c1df46fb4e10ea0f57fd0` and the
integrated locked check both exited 0. The last native rerun and the
pre-fix reproduction are in `.scratch/l2/classification-reviewed-native.log`
and `.scratch/l2/classification-before-native.log`. No open classification
finding remains. HTTP response bodies, shared-feed delivery, visual capture
and hands-on use have separate proof. Review recorded 2026-11-21 07:45:24 -0500.

## Profile classification handoff

The authority checks credential validity, expiry, revocation and scope before it looks up the requested Profile by exact id in the same Read cut or Writer transaction. A committed `ProfileDeleted` row is the tombstone. The Profile row stays reserved. An absent Profile and a deleted Profile produce different named outcomes.

| Store outcome | M2-7B mapping |
| --- | --- |
| `profile_absent` | Empty List or History, generic not-found from Show, existing per-operation write mapping |
| `profile_deleted` | `ProfileNotFound` HTTP 404 with `Profile not found; choose a Profile from GET /profiles` |
| `auth_refused` | Existing credential refusal, including a revoked Profile-scoped Access Token |

Show, History and authorized Append return the named outcomes. M2-7B adds List to the same authorized read function. Append uses the resolved Profile from the Writer for command decisions, including body validation. It resolves again when it takes a new lease to record a task refusal or after an asynchronous wake. Token issuance rejects deleted Profile ids. Provisioning can reuse a deleted name under a fresh id and preserves repeat initialization against the live name. Authority-local Profile Grants remain opaque and use the same credential resolver on every revalidation. M6-5 owns the atomic Profile deletion command.

Migration v7 adds a rebuildable partial index for committed Profile deletion rows. On Engine 3.54.1, the same point lookup produced the plans below. The packaged case observed sequence 6 with each plan and again after opening a v6 database whose index had been dropped. The migrated database reported schema version 7.

| Index state | EXPLAIN QUERY PLAN detail |
| --- | --- |
| Present | `SEARCH op_log USING INDEX op_log_profile_deletions (profile=?)` |
| Dropped | `SEARCH op_log USING INDEX op_log_profile_seq (profile=?)` |
| Rebuilt on open | `SEARCH op_log USING INDEX op_log_profile_deletions (profile=?)` |

The packaged caller creates two Profiles and uses actual Append, credential issuance and authority calls. The internal scratch fixture commits the deletion marker and revokes scoped credentials with the Writer. It keeps the Task projection populated to detect leakage. Before the M2-7B List binding lands, the caller invokes the existing List kernel under the same authority check in the same Read cut. It exercises the never-present and deleted pair across List, History and Show, and checks the distinct deleted outcome for an invalid authorized write body.

| Completed run | Exit | Evidence under `.scratch/` |
| --- | --- | --- |
| Offline frozen baseline install and full compile with the native Engine | 0 each | `baseline-install.txt`, `baseline-compile.txt` |
| Five exact-profile Node controls under the shared listener lock | 0 | `control-results.txt`, `isolation-sha256.txt` |
| Packaged classifier, standalone and explicitly selected Vitest case | 0 each | `profile-runtime-final.txt`, `profile-selected.txt`, `profile-runtime-sha256.txt` |
| Eight single-rule source mutants on the real scratch Engine | 1 each, driver 0 | `profile-mutants-results.txt`, `profile-mutant-*.txt` |
| Locked full `pnpm check` | 0 | `profile-locked-check.txt` |
| First implementation commit clean clone | Recorded at the committed SHA | `profile-clean-clone.txt` |

The opt-in packaged case is skipped in the default gate and counted separately. The mutants reached the literal lookup, scope, revocation, deleted-token issuance, provisioning reuse, write refusal or index checks. The initial packaged attempt reached the drop step but SQLite returned `SQLITE_LOCKED` with cached statements on the same handle. The rerun closed the inspection handle before dropping the index and passed.

The classifier extends the existing `authentication` Span and runs in the existing WAL lease phases. There is no new Interaction Budget row. The checks apply to I03 Profile switch and C02 List. Those Budgets stay at 20 ms median and 300 ms p99. The proof records query plans and behavior. It contains no paired timing or whole-Interaction measurement.

Production changes are in `store/src/authority`, authorized Append and migrations. No domain files, dependencies, HTTP routes or CLI friction entries were added. The named read/write results and v7 index are ready for B's HTTP mapping once the committed gate passes.

**Proof levels.** The classification logic passes on the packaged Store. The rendered-capture and hands-on-use levels remain open, as do the M2-7B HTTP mappings and M3-3a shared feed reader.
