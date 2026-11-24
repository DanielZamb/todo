# M6-6 Part 1: expiry cleanup

Task `4f794cad-61e5-4343-8d15-0f28ad48dda1` (`rw-m6-6`), PLATFORM worker, branch `platform/m6-6-auth`. Base: main `c846bef3`, then main `4b159167` merged (`4cb37eb3`). The comparison target is candidate 15 at `d9a9ef9a`, read with `git show d9a9ef9a:<path>`; compiled candidate 15 only from the read-only `c15-bin` directory, under the section 5 profile, with a scratch HOME. This is the first of three offers (Part 1 cleanup, Part 3 pins, Part 2 reset-passphrase); the next ones are `M6-6-pins.md` and `M6-6-reset.md`. A report cannot cite the commit that holds it, so its own SHA is in the hand-off message.

| Commit | What |
| --- | --- |
| `c297770961049863c97ab53cc19dce066d26df2d` | `pruneExpiredCredentials` and `nextCredentialExpiry` in the store, with the store fixture and test |
| `46e93e516422890f86b4da63c50a28333670ba6a` | the server's `credentialCleanup` job, its `lifetime.ts` fork, the `credentials` profiler operation, the job fixture and test |

## Status

| What | State |
| --- | --- |
| A scheduler pass prunes expired credentials and wakes at the next expiry (cap 1 s) | Done on the committed tree; proof in "Tests and mutants" and "W1". |
| The M5-3 outcome: a retained expired credential answers `expired`, a pruned one `invalid_credential` | Done: store fixture `boundary` and `second`, and the compiled pair W1 (401 `invalid_credential` on both builds). |
| R and G | R red on both files, G green on both, on `46e93e51`. |
| Mutants | M1 to M9 all killed (nine of nine). |
| Gate | The L2's: `pnpm check` and the clean-clone gate on the head of this part. Not run by this worker. The clean clone of the first offer was red on two existing tests (fix round 1); the full packaged suite then found a third (fix round 2). |
| Full packaged suite | Green on `25e40a352da020b8d42f4a14c2222f8a6bc21673`: 58 files, 295 passed, 0 failed, 0 skipped, census clean. |
| Fix rounds | 2 of 3 used: two existing packaged tests, then one seed fixture, pinned behaviour from before the cleanup job. See "Fix round 1" and "Fix round 2". |

## The rows of Part 1

c15 is `packages/domain/src/auth/auth.ts` unless a path says otherwise; rewrite paths are as of `46e93e51`.

| # | Behaviour | c15 | Rewrite | Verdict | Proof |
| --- | --- | --- | --- | --- | --- |
| A1 | every scheduler pass prunes expired credentials | `apps/server/src/scheduler.ts:10` | `apps/server/src/credential-cleanup.ts` (`tick`), forked at `lifetime.ts:71-72` | equal | job fixture `timeline`; M1; W1 |
| A2 | `nextExpiry` is the earliest `expires_at` of any row, revoked included | `auth.ts:1072-1087` | `packages/store/src/authority/cleanup.ts` (`nextCredentialExpiry`) | equal | store `empty`, `boundary.next`, `session.next`, `fractional`; M3, M9 |
| A3 | wake = the next expiry, clamped to [1 ms, 1 s], 1 s with none | `scheduler.ts:14-17` | `credential-cleanup.ts` (`tick`) | equal for credentials; the Task half is M6-7's | job `firstDelay` and `timeline`; M6 |
| A4 | delete every credential with `Date.parse(expires_at) <= now`, Sessions and Tokens, revoked or not | `auth.ts:1089-1102` | `cleanup.ts` (`pruneExpiredCredentials`) | equal | store `early`, `boundary`, `session`, `fractional`; M2, M3, M9 |
| A5 | one `AuthChanged cleanupExpired` row per pass that deleted at least one credential, actor `scheduler`, profile null, credential_id null | `auth.ts:1099-1100`, `record` `:535-593` | `cleanup.ts` calling `authChanged` (`audit.ts:16`) | equal | store `rows` and the per-pass row counts; M4, M5; W1 (row at seq 5) |
| A6 | a retained expired row answers 401 `expired`, a pruned one 401 `invalid_credential` | `auth.ts:771-772` and `:741-769` | `resolve.ts:68-69` and `:55-66`, unchanged | equal once pruned | store `boundary.before` and `.after`; M8; W1 |
| A7 | an empty pass writes no row | `auth.ts:1099` | `cleanup.ts` | equal in what it writes | store `empty`, `again`; M7 |

## Design

Two functions in one new store file, `packages/store/src/authority/cleanup.ts`, and one job module, `apps/server/src/credential-cleanup.ts`.

- **Store.** `pruneExpiredCredentials(store, now)` first reads the credentials table quietly (the read takes a no-op observer, as `runDailySnapshot` does, so a poll once a second is not a storage observation). Only when a row is due does it take the Writer, select again inside it, delete every due row and, when it deleted any, write one `cleanupExpired` row with actor `scheduler`. `nextCredentialExpiry(store)` is one quiet read. Both compare `Date.parse` of the stored Instant, as c15 does, because an Instant may carry any number of fractional digits and `".5Z"` sorts before `"Z"` as text.
- **Job.** `credentialCleanup(store, observe, clock)` returns `{tick, follow}` on the daily Snapshot's `DailyClock`. `tick` prunes, records a `job` Span with `operation: "credentials"` when the pass deleted something (`completed`) or threw (`failed`), and returns the wait: `max(1, min(1000, next - now))`, 1000 with no credentials. A failed pass waits one second, as c15's scheduler did (`scheduler.ts:28-30`). `follow` is the daily job's loop. `lifetime.ts` forks it beside `daily.follow`.
- **Vocabulary.** `credentials` joins `DiagnosticRouteOperation` (`packages/profiler/src/vocabulary.ts`), the type of a Span's `metadata.operation` and of `request.started.operation`. `snapshots` has no label in `diagnostic-labels.ts` and no map or switch is exhaustive over the type, so nothing else needed a label; `pnpm typecheck` over all ten workspaces, Electron included, is the proof (rc 0). `packages/contract` does not import the profiler, so `CONTRACT_ID` and the OpenAPI pin cannot move; Electron and the CLI do not name job operations.
- **Why no scheduler skeleton.** The rewrite has one timer job, the daily Snapshot, and no reminder work (the other timers are the feed's 250 ms fallback, the provisioning idle timer, the profiler recorder and client-core retries; none is a job). The cleanup takes the daily job's shape and clock seam. M6-7 adds reminders as a third `{tick, follow}` or folds the three into one loop; every job already returns its next delay, so the fold is `min` over the ticks. This part builds no `runDue`, no registry and no shared abstraction. The type is still called `DailyClock`: a debt left for M6-7, which becomes its third user.

## Differences from candidate 15

1. **An idle pass takes no write transaction.** c15's `cleanupExpired` runs inside `perform`, whose transaction is `BEGIN IMMEDIATE` (`packages/domain/src/store/store.ts:320-339`, `.immediate()`), so it takes the write lock every second even when nothing is due. The rewrite reads first. The rows written are identical.
2. **The event stream is woken by the fallback, not by the cleanup.** c15 wakes its stream after a cleanup that deleted something (`apps/server/src/stream-wake-store.ts:133-134`, `after(..., count > 0)`). The rewrite's job does not call `FeedWake`, and neither do the other auth writes: `authorityHttpHandlers(authority, spans)` is given no wake (`apps/server/src/http/router.ts:114`). An open stream sees the `cleanupExpired` row on the feed's 250 ms fallback, as it does for revoke and sign-out today. A difference of at most 250 ms, shared with the other auth writes. Not changed here, and not witnessed by a stream run.
3. **Diagnostics.** The rewrite records a Span only for a pass that deleted something or failed. c15 recorded a scheduler wake and a sample on every pass (`scheduler.ts:19-23`); those belong with M6-7's scheduler and M6-8's Diagnostics.
4. **Two reads per idle pass.** An idle pass reads the credentials table twice, once in `pruneExpiredCredentials` and once in `nextCredentialExpiry`. Folding them into one read is part of the parked optimization below.

## Rows added

| Row | actor | profile | When | State |
| --- | --- | --- | --- | --- |
| `AuthChanged`, action `cleanupExpired`, `credential_id` null | `scheduler` | null | once per pass that deleted at least one credential | NEW: nothing wrote it before this part; the name was in `domain/src/history/entries.ts:66` |

Each row adds one to the Operation log sequence. By source no merged Scenario can see it: no harness step issues a credential with an expiry, Sessions last 7 days and default Tokens 90. SURFACES reruns the position-comparing set before the offer.

## Tests and mutants

Two fixtures on hand-moved clocks; nothing sleeps. New manifest entries: builds `store-credential-cleanup` and `credential-cleanup-job`, variables `TODO_CREDENTIAL_CLEANUP_FIXTURE` and `TODO_CREDENTIAL_JOB_FIXTURE` (each with `binDir` and the sidecar), files `store-credential-cleanup-runtime` and `server-credential-cleanup` (outer). 55 to 57 files, 55 to 57 variables, 36 to 38 builds.

- **Store test** (`packages/store/test/credential-cleanup-runtime.test.ts`): nothing due writes no row and takes no Writer (`empty`); one millisecond early deletes nothing (`early`); at the expiry a retained Token answers `expired` and a revoked one `revoked`, one pass deletes both, writes one row, takes one Writer transaction, and both bearers then answer `invalid_credential` (`boundary`); a second pass writes nothing (`again`); a later Token goes in its own pass (`second`); a Session is deleted at exactly its seventh day (`session`); ".5Z" and "Z" expiries are ordered as times (`fractional`); the History holds exactly four `cleanupExpired` rows with the exact actor, profile, outcome and `occurred_at`.
- **Job test** (`apps/server/test/credential-cleanup.test.ts`): no credentials waits the 1 s cap and records nothing (`beforeInit`); an expiry 2.5 s away gives a first wait of 1000 (`firstDelay`) and then 1000, 1000, 500 and 1000 ms; a Token issued at 2.6 s, while the job sleeps to 3.5 s, expiring at 2.9 s, is still `expired` at 3.499 s and `invalid_credential` at 3.5 s (`timeline`); empty passes record no Span; a trigger-forced failure records `failed`, deletes nothing, writes no row and waits 1 s (`failed`); a restart prunes an expired Token and an expired Session in one pass with one row (`restarted`).

Each run is `subset.ts all` under the section 5 profile (controls 1 to 5 passed in every run and no process group or listener was left behind in any; R and G took 12 s each), on `46e93e51` with the tree restored after every mutant (`git diff --stat 46e93e51` and `git status --short` both empty). Failing lines are lines of the committed test files.

| Run | What changed | rc | Result | Compiled binary sha256 |
| --- | --- | --- | --- | --- |
| R | both store functions stubbed (`return 0`, `return null`), job untouched | 13 | both files red on assertions: store at `empty` (line 32), job at `timeline` (line 45) | store `4573e5a1…ee49a`, job `fc494d89…e84b` |
| G | none (the committed head) | 0 | both files pass, census clean | store `52246a3e…c471`, job `085f48f9…11f1` |
| M1 | the job does not call the prune | 13 | job red at `timeline` (45) | job `7cf9a735…f4df` |
| M2 | `at <= time` becomes `at < time` at both uses | 13 | store red at `boundary` (48) | store `b127e499…7a28` |
| M3 | the credentials query gets `WHERE kind = 'token'` | 13 | store red at `session` (70) | store `cd89be5b…6fe` |
| M4 | no `authChanged` call | 13 | store red at `boundary` (48) | store `efe30b1e…03f0a` |
| M5 | `authChanged` inside the per-credential loop | 13 | store red at `boundary` (48) | store `aaebc324…da26` |
| M6 | the 1 s cap removed | 13 | job red, `expected 2500 to be 1000` at `firstDelay` (39) | job `5b8aa47d…0eff` |
| M7 | the `if (!due) return 0` guard removed and the row unconditional | 13 | store red at `empty` (32): `rows: 1` where 0 is required | store `935f0132…3efc` |
| M8 | the `DELETE` loop removed, the row still written | 13 | store red at `boundary` (48) | store `2210d3b0…f2c` |
| M9 | an expiry read ignores sub-second digits (`slice(0, 19)`) | 13 | store red at `fractional` (81) only; every earlier expectation passed | store `4777652b…ce0d` |

M9 is an addition to the planned list: the fractional-second test is a new rule test and needs its own mutant. All nine mutants are killed.

**A caveat on four of them.** The saved vitest JSON report carries no expected-versus-received diff. M2, M4, M5 and M8 all fail at the first assertion the rule touches (`boundary`, line 48), so the evidence for them is the failing assertion and the mutant's one-line change, not a field diff. M6, M7 and M9 name their field. Each mutant was compiled, run and its binary deleted before the next; no more than one mutant binary was on disk at a time. Evidence (logs, reports, failure text, the hashes above) is under `.scratch/evidence/part1/`, manifest of 62 entries with SHA-256 `cff955ac496bed1a4f50fe483f9b64661c1dfb1680a7fadffae2d0790ce4030c`.

## W1: compiled candidate 15 and the rewrite

The same seven HTTP steps on both builds, each under the section 5 profile with its own scratch HOME, Store and ephemeral port (harness runners; the five controls passed inside each): the Owner signs in; a read-write Token expiring in 3 s is issued; the Token writes a Task at +1 s; the Owner writes a Task at expiry + 2.5 s; the expired Token reads the Task list; the Owner writes again; the Owner lists Tokens. What is compared is status, message and the operation positions the writes return. Result: **matched**, rc 0, 17 s.

| Step | Candidate 15 | Rewrite |
| --- | --- | --- |
| Owner sign-in | 200 | 200 |
| Token issued | 200, position 3 | 200, position 3 |
| Token's write at +1 s | 200, position 4 | 200, position 4 |
| Owner's write at expiry + 2.5 s | 200, position **6** | 200, position **6** |
| expired Token reads the list | 401 `invalid_credential` | 401 `invalid_credential` |
| Owner's next write | 200, position **8** | 200, position **8** |
| Owner's Token list | `[]` | `[]` |

Positions on both builds: 3 (issue), 4 (the Token's write), **5 (`cleanupExpired`)**, 6 (the Owner's write), **7 (the refusal row for the pruned Token's read)**, 8 (the Owner's write). Only writes return a position, so 5 and 7 are inferred from the gaps (2 and 2) and from nothing else running between the steps; the Operation log itself was not read. Without a prune the first gap would be 1 and the read would answer `expired`.

`candidate.json` and `rewrite.json` are byte-identical (sha256 `7499cb9e35ea3934151cd129b6a69cdfe22acbe9c436757bdeb4d386cdac2e83`). Under the L3's 12:30 rule (parity is the outcome, and absolute Operation-log positions do not bind) the equal positions are an observation, and the claim W1 supports is the outcome: the pruned Token's bearer answers 401 `invalid_credential` and the Owner's Token list no longer holds it, on both builds. W1 also ran the job inside the real compiled server on the real clock, so it proves the `lifetime.ts` fork, which the fixtures do not. Its receipts are a single manifest, `.scratch/w1/SHA256SUMS`, digest `b9ff2b6a38a4a08aaa504e9725c58a135df14e01f15f1b6a3e309aa3eb79545e`.

| Build | Identity |
| --- | --- |
| candidate 15 | source `d9a9ef9a8f7f1c49ba309025d33016471389669f`; server `7030f183578510af582e34bd9a95ee4733cc9307b6160d2406e427f11a6d398a`; CLI `02b659c0a450bb9ed6ae4f435bc3ef73716a9b8aa747e773aceec80d2a87233e`; contract `4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc` |
| rewrite | source `46e93e516422890f86b4da63c50a28333670ba6a`; server `a59e9631a155a5671377ce62255acd7d69338257bfb4229add8bbf5438296e53`; CLI `a76f9516d874039bd04eb1c42099f9e338859f30bb1a38cd9354f0170ad9d3e9`; engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`; contract `edfd144720c5fbc266d146390ec24e99d611395d5ce46b8bc5694a7ba96c0a84` |

This `c15-bin` is a different compile of `d9a9ef9a` from the one M5-3 used: its server is `7030f183…`, M5-3's was `aee1fa4f…`. The behaviour compared here does not depend on which. The rewrite build was deleted after the run, with its Bun temporaries.

## Spans and budgets

One `job` Span, operation `credentials`, only for a pass that deleted something or failed. A background job adds no Interaction and no Budget row.

## Reviews (section 9)

### server-core-structure (author)

- **One job per file.** `cleanup.ts` holds the rule for what is due (one private reader, `expiries`), the command that deletes and records, and the query for the next expiry; `credential-cleanup.ts` holds the scheduling policy and the Span; `lifetime.ts` gained three lines. No file is near 600 lines. The command and the query sit together because they share the one reader and the one rule; separating them would need a third file for the reader.
- **Thin adapters.** The job decides nothing about credentials: what is due, what is deleted and the row are the store's. The job owns the wait and the Span.
- **One owner per invariant.** The rule "expired when `expires_at <= now`" has two owners: `resolve.ts:68` and `cleanup.ts`. c15 had the same two (`auth.ts:771`, `:1094`). The fixture pins both to the same boundary, and M2 proves a mismatch is caught, but a shared `isExpired` would make it one owner. Not done: it touches the read path every request takes.
- **Commands apart from queries.** Held, as above.

### post-implementation-review (author)

1. **Complete: yes** for the seven rows above, each tied to a test, a mutant or W1. The Task half of the scheduler wake is M6-7's. The feed wake is a named difference, unwitnessed.
2. **Usable by a new caller: partly.** Through the public names alone a caller can prune at a time and read the next expiry, and the result and the row are what the names say. The one thing it cannot learn from the types is the call order: `follow(cleanup.tick())` (an initial tick, then the loop), which is visible only in `lifetime.ts` and the fixtures. A failed pass tells the caller nothing about its cause.
3. **Form follows function: partly.** The wait policy follows the task (prune within a second of an expiry). Two shapes come from convenience: a job's `operation` is a member of the type named for HTTP routes, so job names (`snapshots`, `credentials`) now live in `DiagnosticRouteOperation`; and the one-second poll stands in for a wake on issue.
4. **Core abstraction** (a store prune plus a job's `{tick, follow}`): **simple** yes, three concepts; **sound** yes for the boundary, the single row and the empty pass (mutants), with the two-owner caveat; **instructive** partly, the comments cite c15 but the `DailyClock` name misleads for a job that is not daily; **composable** yes: M6-7's reminders are a third `{tick, follow}`, or a fold by `min` over the ticks.

### Findings, ranked by impact

1. **The expiry rule has two owners** (`resolve.ts:68`, `cleanup.ts`). Smallest fix: one `isExpired(expires_at, now)` in `authority/model.ts` used by both. Not applied; an L2 call.
2. **A failed pass records no cause.** The Span says `failed` with no `error`, and while a fault persists it records one per second (c15 logged an error per second too). `DiagnosticMetadata` already has an `error` field. Smallest fix: set `error: "internal"` on the failed Span, and consider a longer retry. Not applied.
3. **Job names in a route vocabulary** (`DiagnosticRouteOperation`). Smallest fix: a separate job-operation type. Not applied.
4. **Two reads per idle pass.** Tied to the parked optimization below.
5. **The `DailyClock` name,** for M6-7.
6. **Four mutants without a field diff** (see the caveat).

### Fix rounds

2 of 3 used, in the two sections that follow. Each is a test that pinned a result from before the cleanup job existed; no product code changed in either.

### Fix round 1 (1 of 3)

The clean-clone gate on this part's head was red on two existing packaged tests. Both pinned **pre-parity behaviour**: the rewrite's answer from before the cleanup job existed, `expired`, for a credential that candidate 15's scheduler deletes. A deleted credential's bearer answers `invalid_credential` (M5-3; `apps/server/src/scheduler.ts:10` and `packages/domain/src/auth/auth.ts:1089-1102` there), and the rewrite's job now does the same, so the tests changed, not the job. Commit `ed97a0c4428a78061a4acd47c5f82c946f17b5c6`.

| Test | What it pinned | Now |
| --- | --- | --- |
| `apps/server/test/profile-list-runtime.test.ts` (the unauthorized loop) | the seed plants `profile-list-expired` with `expires_at = updated_at`, already past; the bearer answered `expired` | `invalid_credential`: the server's first cleanup pass runs before it serves (`lifetime.ts` calls `cleanup.tick()` before the listener binds), so it prunes the credential first |
| `apps/server/test/packaged-http.test.ts` (the short-lived Token) | a Token expiring 800 ms after issue answered `expired` after an 850 ms wait | `invalid_credential`, and the wait is until the Token's own `expires_at` plus 1,100 ms, which is past the expiry and the job's 1 s cap, so it cannot race the job |

A grep for every other `expired` expectation (all of `apps/server/test` and `packages/store/test`; `apps/cli/test`, `packages/client-core`, `packages/sync/test`, `apps/electron` and `harness/test` read-only; every `INSERT INTO credentials`; every near-future `expires_at`) found no other test that runs a real server against a credential that expires. The remaining `expired` expectations run an authority or a store on an injected clock with no server job, or are about coverage and replay expiry, or are the CLI's own text `invalid or expired session`, which candidate 15 and client-core give for every refusal but a wrong passphrase.

### Fix round 2 (2 of 3)

The first full packaged suite run, on the head after round 1 (`061e8712`), had one red file of 58: `server-profile-list-runtime`, 295 passed and 1 failed. It did not fail at the expectation round 1 changed but in the test's seed fixture, which asserted that its Profile deletion lands at Operation-log position 1. The test seeds the database, serves it (the server's first cleanup pass prunes the seeded expired credential and writes `cleanupExpired` at position 1, as candidate 15's scheduler does on its first pass), and then runs the seed's `delete` mode, so the deletion lands at 2. This was a second pre-parity pin, a literal position this time, which round 1's grep for `expired` could not see. **The full suite is the check for expectations a grep cannot see, and it caught this one.**

By the L3's 12:30 rule order binds and an absolute position does not, so `apps/server/test/fixtures/profile-list-seed.ts` now reads the Operation log's last sequence before the deletion and asserts the deletion is the next one. Nothing downstream used the literal: `profile-list-expected.ts`, `profile-list-data.ts`, `profile-deletion-record.ts` and the test itself mention no sequence, position or cursor, and the seed's printed sequence goes only into the evidence record. Commit `05f5c78925028b512c322ece9a8638f2d8343af9`.

Result, on `25e40a352da020b8d42f4a14c2222f8a6bc21673`: the two-file subset (`server-profile-list-runtime` and `server-authority-lockout-rules`) rc 0, 11 passed; then the full packaged suite rc 0, 58 files, 295 passed, 0 failed, 0 skipped, census clean. Evidence manifests are under `.scratch/evidence/part3-final/` (6 entries, SHA-256 `b7ff803b6a53df415eb6b72e7664a55128831a4ed418f2c176dd804164531128`).

### Friction log

No `todo` CLI run and no friction entry. One tool note, not CLI friction: the packaged checker finds gated files with `git grep`, so a new fixture must be staged before `suite.ts check` sees it.

## What this unit leaves

- **Parked P1 99257c47: wake on issue.** The job polls at most once a second, as c15 did. A wake when a credential is issued would let it sleep until the next expiry and would fold the two reads per idle pass into one. Parked, not built.
- **The `DailyClock` name,** for M6-7.
- **The feed fallback difference** above.
- **Findings 1 to 3** above.

## Unproven

- The Oracle has no Scenario for this part: W1 is a private witness, not a harness Scenario, so Ledger credit for the cleanup is SURFACES' call. SURFACES also reruns the position-comparing Scenarios before the offer.
- No stream was open during a cleanup, so the feed wake difference (at most 250 ms) is reasoned from source, not observed.
- A persistent failure was forced once, not run for a long time.
- The real-clock cap is shown by one Token in W1; the fixtures show it on a hand-moved clock.
- `pnpm check` and the clean-clone gate on the head of this part: the L2's.
- Nothing here is shown "used for real".

## Proof levels

**Logic passes** for the store and the job, on hand-moved clocks, with nine killed mutants and a red R against a green G, and for the compiled pair W1 against candidate 15 on the real clock. "Looks right in a capture" does not apply (no UI). "Used for real" is not shown.
