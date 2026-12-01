# `P3 4768cbde` · PLATFORM Pre-Start `m55-dependencies` Seed Fixture

Task `4768cbde` delivers PLATFORM's pre-start store seed binary (`m55-dependencies-seed`), unit suite, free mutants, and compiled packaged runtime test for `harness/scenarios/http-m55-dependencies.json` under approved `decision:L3-2026-11-25-platform-wave6-q1-q8` (`4768cbde Q1..Q3` Option A).

**Clean-clone gate: Ready for L2 Clean-Clone Gate**

---

## 1. Branch, Decisions & Deliverables

- **Unit Branch:** `platform/wave6-m55-seed-and-audits` (off `origin/main` @ `3946caf47a9492a44fff7622e78084b1e5b54862`)
- **L3 Decision & ADRs:** `decision:L3-2026-11-25-platform-wave6-q1-q8` (`Q1..Q3` Option A), `ADR-0004` (authorized `Append`), `ADR-0010` (detached `harness/`), `ADR-0027` (`libtodo-sqlite3.dylib` beside executable)
- **Files Delivered (`5` Wave 6 files + `docs/units/P3-4768cbde-m55-seed.md`):**
  - `apps/server/test/fixtures/m55-dependencies-seed-lib.ts` (`385` lines) — pure argv/stdin/path-containment/seed helper using strictly public `@todo/store` (`openStore`, `initializeOwnerAndProfile`, `createAuthority`) and `@todo/domain` (`Instant`, `ProfileId`, `TaskId`, `TaskPriority`) exports (`0` internal `packages/store/src/` imports)
  - `apps/server/test/fixtures/m55-dependencies-seed.ts` (`29` lines) — thin CLI entrypoint calling `loadPackagedEngine()` and running `seedM55Dependencies`
  - `apps/server/test/m55-dependencies-seed.test.ts` (`371` lines) — lease-free Vitest unit & refusal suite (mocked `loadPackagedEngine`)
  - `apps/server/test/packaged-m55-seed.test.ts` (`389` lines) — compiled packaged runtime test (`server-packaged-m55-seed`, `TODO_M55_DEPENDENCIES_SEED` + `TODO_HTTP_TEST_SERVER` + `TODO_CLI_TEST_BINARY`)
  - `scripts/packaged/tests.json` — registers build `"m55-dependencies-seed"`, env var `"TODO_M55_DEPENDENCIES_SEED"` (`requires: ["libtodo-sqlite3.dylib"]`), and outer suite `"server-packaged-m55-seed"`
- **Boundary Integrity:** `0` edits in `harness/src/rewrite/session.ts`, `packages/store/src/`, `apps/server/src/`, or `harness/ledger/*`.

---

## 2. CLI Contract & Fail-Closed Guard Semantics

### Invocation & Env

```sh
m55-dependencies-seed --db <abs-path> --passphrase-stdin [--timestamp <iso-utc>]
```

- `--db <abs-path>`: optional when `TODO_DB` is set; refuses missing, empty, or duplicate `--db`.
- `--passphrase-stdin`: mandatory; rejects any `--passphrase` / `--passphrase=<val>` CLI flag (`exit 2`), strips one trailing `\r?\n`, and rejects empty or multiline stdin (`exit 2`) before calling `initializeOwnerAndProfile`.
- `--timestamp <iso-utc>`: optional ISO-8601 UTC instant override validated via `@todo/domain` `Instant`; defaults to `2026-11-20T12:00:00.000Z`.
- Unknown or duplicate flags fail closed with `exit 2`.

### Safety Preconditions & Output

- **Exit `2` (invalid input / boundary violation):** relative `--db` or relative `HOME`, missing/empty `HOME` when invoked via CLI, resolved target path (including canonicalized existing ancestor symlink targets via `canonicalizeNonExistent`) equal to or outside resolved `$HOME`, invalid `--timestamp`, missing `--passphrase-stdin`, or invalid stdin passphrase.
- **Exit `1` (precondition / runtime failure):** any existing database or sidecar artifact (`<db>`, `-wal`, `-shm`, `.owner`, `.sock`), failure preparing `0o700` parent directory, or unexpected `initializeOwnerAndProfile` / `authority.append` refusal.
- **Exit `0` (success):** prints exactly one JSON receipt line to stdout with **zero** passphrases, hashes, or session credentials (`{ fixture: "m55-dependencies", engine, database, timestamp, profiles: ["default", "foreign"], tasks: [...], last_seq: 8, generation: "initial" }`).

---

## 3. Seeded Store & `Operation log` Sequence (`seq 1..20`)

1. **Seed Phase (`m55-dependencies-seed`, `2026-11-20T12:00:00.000Z`, `seq 1..8`):**
   - `seq 1`: `AuthChanged` (`setupOwner`) + `default` Profile.
   - `0` rows: `foreign` Profile initialized; `elsewhere` intentionally absent.
   - `seq 2`: `AuthChanged` (`signIn`) for internal authorized `Append` session.
   - `seq 3..8`: `6` Tasks created via `authority.append` (`version: 1`, `status: "open"`, `source: "manual"`, `0` Dependencies):
     - `3`: `Blocker-late` (`10000000-0000-4000-8000-000000000001`, `default`, `P4`, `energy: 2`)
     - `4`: `Blocker-early` (`20000000-0000-4000-8000-000000000002`, `default`, `P2`, `energy: 1`)
     - `5`: `Sink` (`30000000-0000-4000-8000-000000000003`, `default`, `P1`, `energy: 3`)
     - `6`: `Isolated` (`40000000-0000-4000-8000-000000000004`, `default`, `P4`, `energy: null`)
     - `7`: `Foreign` (`50000000-0000-4000-8000-000000000005`, `foreign`, `P4`, `energy: null`)
     - `8`: `Hidden` (`60000000-0000-4000-8000-000000000006`, `default`, `P4`, `energy: null`)
2. **Packaged Cold-Init & Scenario Alignment (`seq 9..20`, verified in `packaged-m55-seed.test.ts`):**
   - Cold `todo init --profile default --format json` (no `--password-stdin`) exits `0` with `0` extra `op_log` rows.
   - HTTP `POST /auth/sessions` (`seq 9`), `m55-writer` token (`seq 10`), `m55-reader` token (`seq 11`), `6` public `GET` Shows (`foreign`/`elsewhere` `404`), `DELETE` `Hidden` (`from_version=1`, `operation_position: { generation: "initial", seq: 12 }`), `single-graph` (`200` empty edges), `added` (`seq 13`), `cycleCurrent` (`422` `dependency_cycle`, refused `seq 14`), `cycleStale` (`409` `Conflict`, refused `seq 15`), `preview` (`dry_run: true`, projected `seq 16` / `20`, graph edges remain `1`), and `applied` (`dry_run: false`, `operation_position: { generation: "initial", seq: 20 }`, final DAG `edges: 3`).

---

## 4. Verification Evidence & Mutants

### 4.1 Lease-Free Unit Suite & `8/8` Free Mutants (`m55-dependencies-seed.test.ts`)

- `bun --no-install --bun apps/server/node_modules/vitest/vitest.mjs run --root apps/server --maxWorkers=1 test/m55-dependencies-seed.test.ts`: **`4/4` tests passed** (`1.22s`).
- Rule-removal mutants applied directly to `apps/server/test/fixtures/m55-dependencies-seed-lib.ts` with byte-identical restoration (`SHA256_MATCH=b0142709da8256ad25efe94a084405766c87af6437bc7b5df02caaf047fba8a7`):

| Mutant ID | Rule Removed | Result |
|---|---|---|
| `M1_home_containment` | Neutralize `!rel \|\| rel === "." \|\| rel.startsWith("..") \|\| isAbsolute(rel)` | **KILLED** (`exit=1`) |
| `M2_stdin_passphrase` | Neutralize empty/multiline passphrase check in `parseM55PassphraseStdin` | **KILLED** (`exit=1`) |
| `M3_require_passphrase_stdin` | Neutralize mandatory `!passphraseStdin` guard | **KILLED** (`exit=1`) |
| `M4_duplicate_db` | Neutralize `explicitDb !== undefined` duplicate `--db` guard | **KILLED** (`exit=1`) |
| `M5_existing_artifact` | Neutralize `existsSync(candidate)` overwrite refusal | **KILLED** (`exit=1`) |
| `M6_foreign_profile` | Stub `initializeOwnerAndProfile(..., { profile: "foreign" })` | **KILLED** (`exit=1`) |
| `M7_energy_field` | Drop forwarded `energy` on `CreateTask` append | **KILLED** (`exit=1`) |
| `M8_timestamp_override` | Ignore `options.timestamp` and force `M55_BASELINE_TIMESTAMP` | **KILLED** (`exit=1`) |

### 4.2 Compiled Packaged Runtime Verification (`server-packaged-m55-seed`)

- **Engine:** vendored SQLite `3.54.1` (`2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`)
- **Compiled Binary SHA-256s (Section-5 `sandbox-exec` profile `7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7`):**
  - `m55-dependencies-seed`: `63a7d80e4fcde1a14c730b3639704a461def5c8bae1cce36daa08249c4975103`
  - `libtodo-sqlite3.dylib`: `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
  - `todo-server`: `5cdfd240da37cfd8054d7e4fabcc3ef0db54a13abac25cc79bf140e54225ba03`
  - `todo`: `db75429ea8113c03ef6a9a6d1f89f4627cf393b64af73b351e51d6275cd2736d`
- **Result:** `server-packaged-m55-seed` (`apps/server/test/packaged-m55-seed.test.ts`): **`1/1` passed** (`827ms`, `0` failed, `0` skipped, `0` leftover listeners/process groups).

---

## 5. SURFACES Handoff Note (`harness/src/rewrite/session.ts`)

Under `4768cbde Q1` Option A, `harness/src/rewrite/session.ts` stays untouched on PLATFORM's branch (`0` cross-line file contention). To retire `no-runner` on `http-m55-dependencies` cleanly in SURFACES:

- Add optional `initPassphrase?: boolean` (default `true`) on `runColdStart` options in `harness/src/rewrite/session.ts`: when `false`, omit `--password-stdin` when invoking `todo init --profile <profileName> --format json` after `prepareStore` runs `m55-dependencies-seed`.
- Verified in both unit and compiled packaged runs above: when the Owner row and `default` Profile already exist, `todo init --profile default --format json` without `--password-stdin` exits `0`, appends `0` extra `op_log` rows, and keeps `DELETE Hidden` at `initial:12` and `added` at `initial:13`.

---

## 6. Hotfix Addendum (2026-11-30, `decision:L3-2026-11-30-platform-m55-seed-clock-fix`)

### 6.1 Root Cause & Fix

- **Root cause:** `apps/server/test/fixtures/m55-dependencies-seed-lib.ts` previously passed `now: fixedNow` (`M55_BASELINE_TIMESTAMP = "2026-11-20T12:00:00.000Z"`) to `createAuthority`, issuing an internal seed `Session` with a 7-day `expires_at` (`"2026-11-27T12:00:00.000Z"`). Once wall-clock time passed `"2026-11-27T12:00:00.000Z"`, startup `credentialCleanup` on real-clock `todo-server` pruned that expired `Session` (`cleanupExpired` at `Operation log` `seq: 9`), shifting `apps/server/test/packaged-m55-seed.test.ts` expectations (`12`, `13`, etc.) by `+1`.
- **Fix:** Updated `createAuthority` in `apps/server/test/fixtures/m55-dependencies-seed-lib.ts` to use `now: () => Math.max(ms, Date.now())`, keeping the issued `Session` unexpired against current wall-clock time while preserving `initializeOwnerAndProfile(..., fixedNow)` and `authority.append({ ..., occurredAt: instant })` pinned to `M55_BASELINE_TIMESTAMP` (`last_seq: 8`, seeded `Task` `created_at` / `updated_at` equal to `M55_BASELINE_TIMESTAMP`).

### 6.2 Reproduction, Regression Test & Mutant (`M9_seed_session_clock`)

- **Pre-fix compiled reproduction (`server-packaged-m55-seed`, §5 `sandbox-exec`):** **`rc=1`** (`DELETE Hidden` returned `operation_position: { generation: "initial", seq: 13 }` instead of `12`).
- **Pre-fix regression test (`apps/server/test/m55-dependencies-seed.test.ts`):** **`rc=1`** (`4` passed, `1` failed; `runCredentialCleanup(store, Date.now)` returned `deleted: 1` instead of `0`).
- **Post-fix unit suite (`m55-dependencies-seed.test.ts`):** **`rc=0`**, **`5/5` passed** (`runCredentialCleanup(store, Date.now)` returns `deleted: 0` with `nextExpiry > Date.now()`; `credentialCleanup(store, observe).tick()` records `0` spans and positive wait; `marker` remains `{ generation: 1, seq: 8 }`; `0` `cleanupExpired` rows in `op_log`; all `6` seeded `Tasks` keep `M55_BASELINE_TIMESTAMP`).
- **Rule-removal mutant (`M9_seed_session_clock`):** Temporarily reverted `createAuthority` back to `{ now: fixedNow }`:
  - Mutant run: **KILLED (`rc=1`)** (`4` passed, `1` failed on `expect(pass.deleted).toBe(0)`).
  - Byte-identical restore verified (`shasum -a 256` = `fd8d9eca6a826d0f593ad0626cb44ae35b76aa3bad03995a687a7d9c15b6f8d6`), re-run: **`rc=0`**, **`5/5` passed**.

### 6.3 Post-Fix Compiled Packaged Verification (`server-packaged-m55-seed`)

- **Section-5 `sandbox-exec` isolation:** Profile SHA-256 `7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7`; `node scripts/packaged/controls.mjs` passed `5/5` (`9/9` checks, `rc=0`).
- **Compiled binary SHA-256s:**
  - `m55-dependencies-seed`: `32496c52fc5f088b7baf6b9ae221bf51e2a0b908d1ee4cf58d732f7b24a18f47`
  - `libtodo-sqlite3.dylib`: `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
  - `todo-server`: `26b8b71177d22942f6f4dad3d12bbf8e78ef15e99313140158bb92c81cce2460`
  - `todo`: `f077c4edbcb1b7b3ee25e9dc3764113e057ca023069ef501f0ba65a21a2a41ec`
- **Result:** `server-packaged-m55-seed` (`apps/server/test/packaged-m55-seed.test.ts`): **`rc=0`**, **`1/1` passed** (`1767ms`, `0` failed, `0` skipped).

### 6.4 PLATFORM Fixture Audit (`apps/server/test/fixtures/`, `packages/store/test/fixtures/`)

- `apps/server/test/fixtures/m55-dependencies-seed-lib.ts`: only PLATFORM fixture that seeded a `Session` with a fixed-past expiry into a database later served by real-clock `todo-server` (resolved by this hotfix).
- `apps/server/test/fixtures/profile-list-seed.ts`: active credentials expire `"2090-01-01T00:00:00.000Z"`; `profile-list-expired` intentionally uses `"2024-02-04T05:06:07.000Z"` to verify startup `cleanupExpired` in `profile-list-runtime.test.ts`, and `delete` mode asserts relative `last + 1`.
- `packages/store/test/fixtures/c15-fixture.ts`: all seeded credentials expire `"2099-01-01T00:00:00Z"`, and `todo-server migrate` omits legacy Sessions (`packaged-migrate.test.ts`).
- `apps/server/test/fixtures/http-store-witness.ts`: `rules` mode executes in-process starting from `Date.now()` and advances time explicitly; `seed` mode appends only `ProfileDeleted` plus a projection trigger fault.
- `apps/server/test/fixtures/quick-add-store.ts`: `fault` mode writes a malformed `expires_at` (`'not-an-instant'`) for `fault-witness` and `tombstone` mode records `ProfileDeleted`.
- `packages/store/test/fixtures/v8-store/`: opened only in-process by `packages/store/test/fixtures/snapshot-runtime.ts` with fixed clock `"2026-11-21T10:11:12.000Z"`, never served by real-clock `todo-server`.
- Remaining store and server runtime fixtures run in-process under controlled clocks or authenticate live via HTTP against `todo-server` at wall-clock time; no other PLATFORM packaged fixture is affected.
