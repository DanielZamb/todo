# M3-3a authorized Profile cuts and shared feed reader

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
| Classifier commit `acfc814a465bf3fe5b3c1df46fb4e10ea0f57fd0` clean clone | 0 | `profile-clean-clone.txt` |

The opt-in packaged case is skipped in the default gate and counted separately. The mutants reached the literal lookup, scope, revocation, deleted-token issuance, provisioning reuse, write refusal or index checks. The initial packaged attempt reached the drop step but SQLite returned `SQLITE_LOCKED` with cached statements on the same handle. The rerun closed the inspection handle before dropping the index and passed.

The classifier extends the existing `authentication` Span and runs in the existing WAL lease phases. There is no new Interaction Budget row. The checks apply to I03 Profile switch and C02 List. Those Budgets stay at 20 ms median and 300 ms p99. The proof records query plans and behavior. It contains no paired timing or whole-Interaction measurement.

Production changes are in `store/src/authority`, authorized Append and migrations. No domain files, dependencies, HTTP routes or CLI friction entries were added. The named read/write results and v7 index are ready for B's HTTP mapping once the committed gate passes.

**Proof levels.** The classification logic passes on the packaged Store. The rendered-capture and hands-on-use levels remain open, as do the M2-7B HTTP mappings and M3-3a shared feed reader.

## Shared feed reader handoff

`createAuthority(store).feed` owns the Profile grant and gives the future
HTTP adapters four named operations. `open(access, signal?)` resolves
the credential and exact Profile before issuing a grant for that
subscription. It accepts an authorized never-present request and
refuses a deleted Profile. A revoked credential gets its auth refusal
first. The returned `close` invalidates outstanding
deliveries. Passing the request's AbortSignal closes the grant on abort.

| Operation | Result after a successful delivery check |
| --- | --- |
| `position(grant)` | Current Profile classification and `FeedPosition`, with the private Generation, public committed `through`, and legacy current and Restore sequences |
| `cut(grant)` | One Profile's Tasks, Project and Tag definitions, and Dependencies at that position, suitable for `deriveProfile`. Absent and gone results carry no projection facts. |
| `batch(grant, {after, publicGeneration})` | One ordered page with the scoped committed entries, scanned watermark, and a global generation-barrier flag. Reload, absent, and deleted each have distinct results. |

Resolve a prepared result with `deliver(consume)` at synchronous
handoff. It rechecks the same grant in a short, fresh cut and closes the
lease before invoking `consume`. A change in internal Generation or
Profile classification invalidates the prepared result. Read again to
get the current Reset or reload decision. Revocation, expiry, and
subscription cancellation prevent the callback from running. Keep
prepared handles across waits and check them again before any later
handoff. Consumer callbacks receive immutable results and should complete
their handoff synchronously. No Store lease crosses a callback or a wait.

The server captures `FeedWake.version` before a scan. Once caught up, it
can wait on that revision and rescan after a signal or the bounded
fallback. Advance the scan watermark even when a page holds zero scoped
entries. Keep the Patch's last emitted position separately. For legacy
opening and reconnect, `legacy.seq` is the latest row of any outcome and
`legacy.restore_seq` is the recorded Restore, or the current sequence
before the first Restore. Use the latter as both the reload position and
the restart point. For Patch resume, compare the private Generation
before applying entries and honor a global barrier even if that page
has no scoped facts. The server still owns Cursor replay coverage, key
persistence and clock rollover.

Legacy can consume a legitimate persisted redaction. The scan excludes
synthetic raw Purge before-images, foreign and rejected payloads before
History decoding. A Restore, raw Purge, or committed
`TaskHistoryRedacted(original_kind: "TaskPurged")` acts as a global
Patch barrier. Malformed scoped records fail with the generic
`Invalid committed feed record` message. The same condition on a
foreign record advances the scan watermark without decoding its payload.

For a deleted Profile, Patch uses `scope_gone` to send a data-free
`scope_changed` Reset and end for a surviving credential. A legacy page
can carry authorized committed rows at or below the tombstone sequence,
then ends. A legacy generation reload takes precedence over the terminal
page when the public identity differs. Its scope also tells the Patch
caller that the Profile is gone. Revocation prevents both encoders from
receiving any data. The same Profile classification is used for both.

### Packaged proof

The standalone server-local caller used Engine 3.54.1 and isolated
scratch databases. It produced four cases independently of the default
gate's opt-in test skip.

- The two consumers received the same frozen batch by object identity.
  They each saw the ordered scoped set `[5, 7]` at scanned position 10.
  The raw consumer retained event and row Versions. The Patch consumer
  advanced through the invisible Reminder at 7 with empty changes and
  rederived the same view as a new full cut made inside its delivery
  callback. A foreign commit and a rejected attempt moved the scan
  watermark without advancing the last emitted scoped position. Resume
  at 7 delivered no duplicate. Another case scanned 128 foreign records
  through 138, then returned the scoped record at 139.
- One successful Append deliberately dropped its wake. A subscriber
  waited at a deterministic fallback registration. While it was still
  waiting, an actual PASSIVE Checkpoint moved 70 WAL frames, with zero
  backlog, and a new full cut saw the Task. The Checkpoint's
  `oldest_read_lease_ms` sample was null, the Store's representation of
  no active read lease. The subscriber then scanned the log and observed
  seq 3 once. Its next scan and a reconnect after 3 were empty. Timer
  fallback, before/after-registration signal, and abort cleared wait
  listeners. Expiry at the exact deadline and cancellation made held
  results unusable.
- A scratch Restore at 6 followed by a real Append at 7 returned
  legacy `restore_seq: 6` and current sequence 7 in one held cut.
  Purges advanced internal Generation through 3, 4 and 5 while the
  public identity stayed fixed. A signed Cursor from before the Purge
  reset. A foreign redacted Purge acted as a barrier with empty scoped
  entries. Legacy received the later scoped redacted marker. A
  synthetic raw Purge hid its before-image. A terminal authorized
  subscriber received `[11, 12]` through the deletion, with no
  operation from sequence 13. The revoked subscriber and stale buffers
  had no delivery callback.
- A malformed authorized row had a fixed error message. Neither
  foreign content nor the erased before-image appeared in the returned
  facts, error message or recorded Span samples.

The Restore, Purge, scheduled Reminder and Profile deletion commands
are outside this unit. The internal fixture records their committed
forms, including private/public Generation changes and revocation,
through the scratch Store Writer. The live Append and checkpoint run
against SQLite. The fixture does not exercise full Snapshot
replacement, historical erasure, or a production deletion command.

### Evidence and scope

| Completed run | Exit | Evidence under `.scratch/` |
| --- | --- | --- |
| Reader caller compile, isolated standalone and selected Vitest | 0 each | `feed-compile.txt`, `feed-runtime.txt`, `feed-selected.txt`, `feed-runtime-sha256.txt` |
| Eighteen single-rule removals on the scratch Engine | 1 each, driver 0 | `feed-mutants-results.txt`, `feed-mutant-*.txt` |
| Compiled removal of the fresh Generation check | Build 0, runtime 1 | `feed-compiled-mutant-generation.txt`, `feed-compiled-mutant-generation-sha256.txt` |
| Compiled removal of raw Purge suppression | Build 0, runtime 1 | `feed-compiled-mutant-raw.txt`, `feed-compiled-mutant-raw-sha256.txt` |
| Restored locked full `pnpm check` | 0 | `feed-locked-check.txt` |
| Shared reader commit `317361a30b686d533d5838d19d342dee9adec4a7` clean clone | 0 | `feed-clean-clone.txt` |
| Author report head clean clone | Captured with the exact commit and exit | `feed-report-clean-clone.txt` |

Each source mutant reached an assertion. These covered Profile
filtering, invisible operations, watermark, page cap, immutability,
committed and Restore positions, all three barrier spellings, raw
payload suppression, fresh Generation and scope checks, terminal cap,
credential expiry, cancellation, listener cleanup and the production
timer. The witness logs contain no foreign or erased sentinel.
The compiled mutants failed at `pre-Restore batch delivered` and
`erased content omitted`. Each exit and SHA-256 was captured before
removing the binary. The default gate ran 11 server tests and skipped
28 gated cases. The isolated classifier and reader Vitest runs each
ran one of those opt-in cases separately.

The reader adds observations at existing `database` and
`history_decode` Stages with route operation `stream` and statements
`store.read` and `stream.tail`. The compiled caller decoded 47 such
samples. It exercised the existing authentication and WAL lease phases
and `wal.checkpoint`. Relevant existing Budget rows are I01
`restoreSession`, I03 `profileSwitch`, I12 `save`, and I30
`reconnect` and `retryLoad`. There is no new Interaction in this
server-local unit. The 20 ms median and 300 ms p99 targets still apply
through the rendered result. These samples establish observed phases,
with no whole-Interaction timing claim.

The Store files under `src/feed/` own position metadata, the
projection cut, the single committed scan, authority checks around
delivery, and wake listeners. The authority composition shares an
opaque grant registry with the named Profile reads. The server
fixtures import `@todo/sync` to compare replay and derivation. No new
domain files, dependencies, HTTP routes, encoders, client-core, CLI,
harness or Electron changes were needed. No CLI friction occurred.

**Proof levels.** Logic passes for the native reader and both
server-local consumers. Looks right in a capture and used for real
remain open. M3-3b still owns the live routes and network frames, signed
Cursor integration, resume key persistence and coverage, rollover, and
reconnect. There is no detached Oracle verdict or end-to-end Budget
measurement for this unit.

## L2 review of the shared feed reader

The independent clean-clone checks on implementation
`317361a30b686d533d5838d19d342dee9adec4a7` and report head
`bede63c77ca42a87c578a30ac971f4a7e39b1884` each exited 0. Their
logs are `.scratch/l2/gate-feed-implementation.log` and
`.scratch/l2/gate-feed-report.log`.

**Structure — PASS.** The Store scans a page of 128 Operation log rows. A scoped committed
entry can reach either encoder. Foreign operations and refusals advance
the scan watermark. The Patch caller retains the last position it emitted.
The SQL marks a global Purge or Restore even when the Profile has no
entry in that page. Raw Purge content is excluded before History decoding.
The grant is rechecked in a fresh cut, and the cut closes before the
synchronous delivery callback. The wake listener holds no database handle.

**Post-implementation review — PASS.** An independent subscriber on the
packaged Store opened a cut, missed a wake, and read the same two committed
operations at sequences 4 and 6 through both delivery callbacks. The foreign
write at 5 and refusal at 7 produced no scoped entry. The scanner reached 7.
A PASSIVE checkpoint while the subscriber waited reported no active read
lease. Revoking the Token and closing the grant each prevented the prepared
callback from running.

The four packaged cases also ran separately on the integrated tree. The
Restore at 6 preserved the later scoped operation at 7, and the surviving
credential received the terminal history at 11 and 12. The run decoded 47
stream Span samples. Evidence is in `.scratch/l2/feed-l2-native.log` and
`.scratch/l2/feed-l2-packaged.log`. Both runs and the five Node isolation
controls exited 0. The last check before these verdicts was the integrated
locked `pnpm check`, exit 0. All of its process groups ended. Review recorded
2026-11-21 10:36:23 -0500. Logic passes. Live HTTP frames, rendered capture, hands-on use
and end-to-end Budget measurements remain open.
