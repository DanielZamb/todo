# P3 M6-6 Follow-Ups: Reset Cleanup, Control Fixture Extraction & Compiled `c15` Auth Parity (`P3 0101a916`, `P3 2b4926b5`)

## Scope and Approved Design (`decision:L3-2026-11-24-m66-followups-q1-q5`, Option A)

Two follow-up items closing M6-6 Parts 2 & 3 on branch `platform/p3-m66-followups`:

1. **`P3 0101a916` — `resetOwnerPassphrase` cleanup & direct contract tests (`Q1`, `Q2`, `Q3`):**
   - Removed the dead `if (ownerHash(writer) === null)` Writer check in `packages/store/src/authority/reset.ts` (`Q1`): the pre-check before opening the exclusive Writer already verified an initialized owner hash, and owner initialization is monotonic.
   - Documented `owner` monotonicity and the intentional reply-vs-audit `invalid_request` split in `packages/store/src/authority/reset.ts` (`Q2`).
   - Documented zeroed transport `Buffer`s vs immutable JSON-decoded `JSString` GC lifetime in `apps/server/src/provisioning/connection.ts` and `packages/store/src/authority/owner-passphrase.ts` (`Q3`).
   - Added 4 direct contract tests in `packages/store/test/reset.test.ts` covering uninitialized store refusal (`invalid_request`), successful passphrase rotation + post-reset `signIn` + `revoked_at` audit trail on prior active credentials, and wrong-secret / empty-passphrase / no-op guard behavior.

2. **`P3 2b4926b5` — `controlDatabase` fixture extraction & compiled `m66-auth-pair` parity (`Q4`, `Q5`):**
   - Extracted `controlDatabase` into dedicated helper `apps/server/test/fixtures/control-database.ts` (`Q4`), updated all 10 fixture/consumer callers (`authority-provisioning.ts`, `authority-generation.ts`, `authority-credentials.ts`, `authority-lockout-rules.ts`, `credential-cleanup-job.ts`, `reminders-job.ts`, `quick-add-store.ts`, `dependency-storage-fault.ts`, `http-store-witness.ts`, `packages/client-core/consumers/seed-legacy.ts`), and removed the local `controlDatabase` definition and unused `Database` / `loadPackagedEngine` imports from `apps/server/test/fixtures/authority-provisioning.ts`.
   - Added `harness/src/m66-auth-pair-model.ts` and `harness/scripts/m66-auth-pair.ts` (`Q5`), plus 3 `port-free` unit tests in `harness/test/m66-auth-pair.test.ts`.
   - Strictly ADR-0010 compliant: `m66-auth-pair.ts` exercises **only** shared `c15`/rewrite HTTP routes (`POST /auth/sessions`, `DELETE /auth/session`, `GET/POST /auth/tokens`, `DELETE /auth/tokens/:name`, `GET/POST /profiles/:profile/tasks`), zero calls to rewrite-only `GET /auth/session`, plus read-only SQLite verification of stopped `credentials` rows (`created_at`, `expires_at`, `revoked_at`).
   - Post-stop WAL handling (`b62bdc79`): when clean WAL shutdown checkpoints and unlinks both `-wal` and `-shm` (rewrite), SQLite rejects plain `mode=ro` with `SQLITE_CANTOPEN`; `harness/scripts/m66-auth-pair.ts` opens cleanly closed databases with `?immutable=1` (`{ readonly: true, strict: true }`) while preserving plain `mode=ro` whenever `-wal` or `-shm` exists (`c15`).

## Commits Verified

- Step 2 (`Q1..Q5` Option A implementation & tests): `ef4135b1f60c691ee2d4f7e5d050125c5cea7508` (`18 files changed, 1499 insertions(+), 30 deletions(-)`)
- Step 3 (`m66-auth-pair.ts` clean-WAL post-stop `immutable=1` open fix): `b62bdc79906299efb641a43bc9c9a7871dfb1f83` (`1 file changed, 11 insertions(+), 2 deletions(-)`)

## Step 2 Mutation Verification (`.scratch/p3-m66-followups/run-mutants.ts`)

- **9/9 free mutants killed, 0 survived** (`M1`, `M2`, `M3`, `M4a`, `M4b`, `M5`, `M6`, `M7`, `M8`) across `resetOwnerPassphrase`, `m66-auth-pair-model.ts`, and `controlDatabase`.
- Consumer typecheck: `tsc --noEmit -p packages/client-core/consumers/tsconfig.json` exited `0`.

## Step 3 Compiled `c15` vs Rewrite Parity (`harness/scripts/m66-auth-pair.ts`)

Ran read-only against retained candidate 15 binaries (`d9a9ef9a8f7f1c49ba309025d33016471389669f`, contract `4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc`) vs freshly compiled rewrite binaries:

- **Retained candidate 15 SHA-256 digests (verified unchanged before and after):**
  - `todo` (`90893666` B): `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3`
  - `todo-server` (`90959714` B): `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1`
- **Compiled rewrite SHA-256 digests:**
  - `libtodo-sqlite3.dylib` (`3.54.1`): `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
  - `todo-server`: `79baf225c66ffa6906a6cfcad6f72e79c4e3d1acd9f22e9157f629eb50f32c1f`
  - `todo`: `96edce5675169a55fa7326810811a52b5322a1c641cd0b1361dd19c784b88df2`
- **Parity result (`matched: true`, `differences: []`, `stepCount: 28`):**
  - **Sub-Group C1/C2 (7-day Session TTL & non-renewal):** `c1-sign-in-first:200`, `c2-read-tokens:200`, `c2-read-tasks:200`.
  - **Sub-Group A (`B2`/`B4` Token issue refusals & positive control):** `a-issue-first:200`, `a-refuse-past-expiry:401`, `a-refuse-present-expiry:401`, `a-refuse-unknown-profile:401`, `a-refuse-duplicate-name:401`, `a-refuse-empty-name:400`, `a-refuse-overlimit-name:400`, `a-accept-future-expiry:200`.
  - **Sub-Group B (`B5` live refusal precedence & post-expiry prune):** `b-issue-revoked:200`, `b-revoke-token:204`, `b-unknown-malformed:401`, `b-unknown-shape:401`, `b-revoked-before-owner:401`, `b-revoked-before-profile:401`, `b-owner-required:403`, `b-profile-before-write-scope:403`, `b-write-scope:403`, `b-issue-short:200`, `b-short-live-read:200`, `b-short-pruned-profile:401`, `b-short-pruned-owner:401`.
  - **Sub-Group C3 (independent second Session & sign-out isolation):** `c3-sign-in-second:200`, `c3-sign-out-first:204`, `c3-first-revoked:401`, `c3-second-still-allowed:200`.
- **Stopped-DB Session verification (both `candidateSessions` & `rewriteSessions`):**
  - `ttlMs: 604800000` (7 days), `nonRenewed: true` on both first and second Sessions
  - `storedRevoked: true` (first after `DELETE /auth/session`), `storedRevoked: false` (second)
  - `distinctIds: true`, `distinctSecrets: true`, `secondExpiresLater: true`
- **Process census & output receipt digests:**
  - `groupsChecked: 67` (`remaining + unreaped = 0` on every group exit)
  - `candidateSha256`: `88e64b4d6e7d027b35c50b52a208b2aa3e12a8a3dd8f3f2da35118553690a015`
  - `rewriteSha256`: `cedd799b06bbbb22249c10fe93682ee6ddf90faf36d48ed820489eef3bde0bfe`
  - `summarySha256`: `c65659e79adb7c9886e74a083ad03b43b77ff9efd1f031316c24127ca19aa093`

## Step 3 Targeted Compiled Packaged Verification (`.scratch/p3-m66-followups/run-targeted-packaged.ts`)

- **11/11 packaged fixture/engine builds compiled (`dylib_sha256` `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`):**
  `sqlite-engine`, `store-reset`, `reset-socket`, `authority-runtime`, `authority-listener`, `authority-lockout-rules`, `credential-cleanup-job`, `reminders-job`, `quick-add-store`, `dependency-fault`, `http-store-witness`.
- **6/6 compiled runtime test suites passed (`23` passed, `0` failed, `0` skipped, `bad-runs=0`, `census_leftovers=0`):**
  - `store-reset-runtime` (`packages/store/test/reset-runtime.test.ts`): `6` passed, `0` failed, `0` skipped, `rc=0`
  - `server-reset-socket` (`apps/server/test/reset-socket.test.ts`): `3` passed, `0` failed, `0` skipped, `rc=0`
  - `server-authority-runtime` (`apps/server/test/authority-runtime.test.ts`): `2` passed, `0` failed, `0` skipped, `rc=0`
  - `server-authority-lockout-rules` (`apps/server/test/authority-lockout-rules.test.ts`): `10` passed, `0` failed, `0` skipped, `rc=0`
  - `server-credential-cleanup` (`apps/server/test/credential-cleanup.test.ts`): `1` passed, `0` failed, `0` skipped, `rc=0`
  - `server-reminders-job` (`apps/server/test/reminders-job.test.ts`): `1` passed, `0` failed, `0` skipped, `rc=0`
