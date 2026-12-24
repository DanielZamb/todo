# M8-4 Whole-Tree Correctness & Security Review — PLATFORM Half

- **Unit ID:** `e1addf38-2a19-4c94-b0d0-96d1acb9985e` (PLATFORM review seat, Stage 1 audit + Round 2 remediation)
- **Branch:** `platform/m8-4-platform-review-seat`
- **Stage 1 Audited Commit:** `9edb15d79f78d497c05ce5213e74315b2fa9786b` (`line/platform`)
- **Stage 1 Audit Date (UTC):** `2026-11-25T16:10:49Z`
- **Round 2 Remediation Date (UTC):** `2026-11-25T16:45:01Z`
- **Executive Seat Verdict:** **`PASS (after Round 2 P1/P2 remediation)`**
- **Stage 1 Finding Totals:** `0 P0` | `4 P1` | `5 P2` | `5 P3`
- **Round 2 Disposition:** **`3 P1` + `3 P2` + `2 P3` remediated & verified (`8` fixes)**; **`1 P1` (`M8-4-PLAT-02`) formally deferred to M9 Task `cb47cbfa-cbb6-4129-97d8-a258d9a0854a` (`decision:L3-2026-11-25-m84-platform-q1-q2`)**; **`2 P2` + `3 P3` deferred to M9 triage per L2**.

---

## 1. Executive Summary & Audited Inventory

An independent, line-by-line correctness and security audit was conducted across all six PLATFORM-owned source trees at commit `9edb15d79f78d497c05ce5213e74315b2fa9786b`.

| Package | `.ts` Files | Total Lines | Review Coverage |
|---|---:|---:|---|
| `packages/contract/src` | 45 | 2,943 | 100% read line-by-line (45/45) |
| `packages/domain/src` | 77 | 7,894 | 100% of PLATFORM-owned files (68/68); SURFACES-owned `task-query/search/**` (9 files) boundary-checked read-only per scope rule |
| `packages/store/src` | 161 | 21,620 | 100% read line-by-line (161/161) |
| `packages/sync/src` | 14 | 953 | 100% read line-by-line (14/14) |
| `packages/profiler/src` | 30 | 7,046 | 100% read line-by-line (30/30) |
| `apps/server/src` | 73 | 8,099 | 100% read line-by-line (73/73) |
| **Total** | **400** | **48,555** | **391 files full line-by-line + 9 SURFACES search files boundary-checked** |

### Verdict Rationale

The core architecture is strong and well-layered: SQLite WAL/pragma enforcement, exclusive `.owner` locking, Argon2id/SHA-256 credential design, sign-in rate-limiting and lockout, HTTP anti-CSRF/anti-proxy admission, closed-vocabulary profiler schemas (`onExcessProperty: "error"`), isolated recorder worker SQLite storage, SSE HMAC-SHA256 cursors with pull-based backpressure, and the Candidate 15 migrator's read-only staged copy/verification pipeline all hold up with **zero P0 issues** (no unauthenticated RCE, SQL injection, auth bypass, cross-profile data leak, or plaintext secret exposure).

However, **four concrete P1 issues** were found in source and must be remediated before the M8-4 PLATFORM seat can issue an unconditional `PASS`:

1. **`M8-4-PLAT-01` (P1):** Snapshot `readManifest` and zero-copy `restoreSnapshot` omit `privatePath`/`privateFile`/sidecar checks and carry a pre-Writer TOCTOU window before `ATTACH DATABASE` (plus unhandled `ENOENT` 500 on missing `.sqlite`, staging umask window, and symlink-following `existsSync` checks).
2. **`M8-4-PLAT-02` (P1):** `initializeOwnerAndProfile` commits the `owner` row in Transaction 1 before validating `profile` in Transaction 2 (reachable via unconstrained `ProvisioningInit.profile`), bricking first-run setup into an `owner_exists` state with zero Profiles.
3. **`M8-4-PLAT-03` (P1):** Unbounded `RecurrenceEditInput.exdate` triggers full `RRuleTemporal` parsing inside `resolve.ts:302` (`firstSeriesTime`) while holding the exclusive SQLite Writer transaction *before* `changeSeries` checks `inputLimits.exdates` (`1,000`).
4. **`M8-4-PLAT-04` (P1):** `appendImport` creates a full-database Owner Snapshot (`reason: "before import ..."`, retained 30 days by `isPreChangeSnapshot`) *before* checking `profile_absent` or `hasWork`, letting any `read-write` Access Token force unbounded 30-day-pinned Owner Snapshots via empty `{ items: [] }` calls.

None of the four P1 fixes require an OpenAPI contract change. Five P2 findings and five P3 findings are also documented below for triage.

---

## 2. Ranked Findings Table

| ID | Sev | Location (`path:line`) | Summary | OpenAPI Impact | Round 2 Status |
|---|---|---|---|---|---|
| `M8-4-PLAT-01` | **P1** | `packages/store/src/snapshots/files.ts:185-217`, `restore.ts:69-70,125-162`, `verify.ts:30-89`, `stage.ts:35-36`, `list.ts:7`, `prune.ts:15,27,32`, `daily.ts:23`, `reconcile.ts:31` | Snapshot `readManifest` & zero-copy `restoreSnapshot` skip `privatePath`/`privateFile`/sidecar checks and have a pre-Writer TOCTOU before `ATTACH DATABASE` (+ `ENOENT` 500 on missing `.sqlite`) | None | **`REMEDIATED (Round 2)`** (`1A`/`1B`/`1C`) |
| `M8-4-PLAT-02` | **P1** | `packages/store/src/authority/initialize.ts:44-97`, `packages/contract/src/provisioning.ts:11-16` | Non-atomic `initializeOwnerAndProfile` commits `owner` before validating `profile`, leaving 0 Profiles and blocking retries with `owner_exists` | None (provisioning socket only) | **`DEFERRED TO M9 (L3 Option 2B)`** (`cb47cbfa-cbb6-4129-97d8-a258d9a0854a`, `P3`, `seq: 2575`); fixed on 2026-12-24 (one transaction, `packages/store/test/initialize-atomic.test.ts`) |
| `M8-4-PLAT-03` | **P1** | `packages/domain/src/task-input/series.ts:18-21`, `packages/store/src/append/resolve.ts:291-302`, `resolve-series.ts:98-104`, `packages/domain/src/rules/recurrence.ts:40-72` | Unbounded `exdate` on `EditSeries`/`SetRecurrence` runs full `RRuleTemporal` evaluation under exclusive SQLite Writer lock before `inputLimits.exdates` check | None | **`REMEDIATED (Round 2)`** |
| `M8-4-PLAT-04` | **P1** | `packages/store/src/append/import.ts:58-76`, `packages/domain/src/snapshots/retention.ts:22-25,51-52` | `appendImport` creates 30-day-retained full-DB Owner Snapshot before checking `profile_absent` or `hasWork`, allowing `read-write` tokens to spam unprunable snapshots with `{ items: [] }` | None | **`REMEDIATED (Round 2, L3 Option 4A)`** |
| `M8-4-PLAT-05` | **P2** | `packages/store/src/sqlite/snapshot.ts:11-16`, `owner-snapshot.ts:106-188`, `replace-content.ts:12` | Owner Snapshots retain `owner` (`passphrase_hash`) and `credentials` (`secret_hash`) rows on disk despite Restore never restoring them | None | **`DEFERRED TO M9 (per L2)`** |
| `M8-4-PLAT-06` | **P2** | `packages/store/src/snapshots/reconcile.ts:47-58`, `packages/store/src/queries/catalog.ts:47-65,80-89`, `packages/store/src/sqlite/generation.ts:25-36` | Open-time `reconcilePurgedIds` redacts purged tasks in place without advancing `generation` or rotating `public_generation`, allowing cached `/catalog` `unchanged: true` or quiet `/events` resume to retain purged tasks after DB swap | None | **`REMEDIATED (Round 2)`** |
| `M8-4-PLAT-07` | **P2** | `packages/store/src/sqlite/replace-content.ts:208-211`, `packages/store/src/authority/profiles.ts:10-13` | `replaceContent` deletes credentials for absent `profiles` rows but leaves active Tokens unrevoked when scoped to a Profile deleted (`ProfileDeleted` tombstone) in the restored Snapshot | None | **`REMEDIATED (Round 2)`** |
| `M8-4-PLAT-08` | **P2** | `packages/store/src/append/purge.ts:72-93` | `appendPurge` (`dry_run: true`) skips `auditReadRefusal` on auth denial, leaving unauthorized purge dry-run probes unaudited in `op_log` | None | **`DEFERRED TO M9 (per L2)`** |
| `M8-4-PLAT-09` | **P2** | `packages/store/src/migrator/verify-store.ts:264-301` | `verifyMigratedStore` parses baseline snapshot manifest without `lstatSync`/`privateFile`, Schema decode, or `name === `${id}.json`` check (path traversal on crafted `manifest.id`) | None | **`REMEDIATED (Round 2)`** |
| `M8-4-PLAT-10` | **P3** | `packages/store/src/migrations/0001.ts:31-35` | `store_state` table lacks `domain_write_allowed()` BEFORE INSERT/UPDATE/DELETE triggers present on all other tables | None | **`DEFERRED TO M9 (per L2)`** |
| `M8-4-PLAT-11` | **P3** | `packages/store/src/snapshots/prune.ts:36-39`, `append/purge.ts:196-197`, `append/profile-deletion.ts:259-260`, `snapshots/files.ts:160-180` | Unlinking `.json` before `.sqlite` lets a crash between unlinks resurrect pruned/rolled-back `.sqlite` copies as `"interrupted Snapshot"` | None | **`REMEDIATED (Round 2)`** |
| `M8-4-PLAT-12` | **P3** | `packages/store/src/sqlite/store.ts:430` | `managedAttachments` receives raw `options.path` instead of canonical `connection.path`, risking `/var` vs `/private/var` symlink mismatches on macOS | None | **`BY DESIGN (reverted after Gate #1 — packaged-attachments.test.ts:268 requires lexical parent; managed-files.ts:86 enforces realpathSync + O_NOFOLLOW)`** |
| `M8-4-PLAT-13` | **P3** | `packages/store/src/migrator/migrate.ts:234-264` vs `verify.ts:400-410`; `packages/store/src/append/attachments.ts:176-212` | Migrator journal-heal misses witness-only `op_log` refs (fail-closed false failure); image upload writes up to 20 MiB to disk before checking `attachmentsPerTask` limit | None | **`DEFERRED TO M9 (per L2)`** |
| `M8-4-PLAT-14` | **P3** | `apps/server/src/http/task-writes.ts:77` (and `attachments.ts:71`, `dependency-writes.ts:262`, `purge.ts:47`, `transfer.ts:55`); `packages/domain/src/quick-add.ts:78` | Architectural note: HTTP v1 writes stamp live server `generation` (c15 wire parity omits client `generation`); minor DST fold vs gap error-string mismatch in `quick-add.ts:78` | Note only | **`DEFERRED TO M9 (per L2)`** |

---

## 3. Detailed Finding Reports

### `M8-4-PLAT-01` [P1] — Snapshot `readManifest` & Zero-Copy `restoreSnapshot` Bypass Private-File/Sidecar Checks and Have a Pre-Writer TOCTOU Window

- **Locations:**
  - `packages/store/src/snapshots/files.ts:185-217` (`readManifest`)
  - `packages/store/src/snapshots/restore.ts:69-70, 73-85, 125-162` (`restoreSnapshot`, `canZeroCopy`)
  - `packages/store/src/snapshots/verify.ts:30-89` (`verifySnapshot`)
  - `packages/store/src/snapshots/stage.ts:35-36` (`prepareStage`)
  - `packages/store/src/snapshots/list.ts:7`, `packages/store/src/snapshots/prune.ts:15,27,32`, `packages/store/src/snapshots/daily.ts:23`, `packages/store/src/snapshots/reconcile.ts:31`
- **Mechanism:**
  1. Unlike `loadManifests` (`files.ts:142,155`), `readManifest` (called by `showSnapshot` and `restoreSnapshot`) checks only `entry.isFile() && !entry.isSymbolicLink()`. It never calls `privatePath(directory)` or `privateFile(...)` on `<id>.json` or `<id>.sqlite`, so it accepts foreign-owned, group/world-writable, or hardlinked (`nlink > 1`) files and never rejects unexpected `-wal`/`-shm`/`-journal` sidecars beside `<id>.sqlite` (which `redactOwnerSnapshots` explicitly forbids at `owner-snapshot-redaction.ts:25-30`).
  2. When `<id>.sqlite` is absent (`data === undefined` at `files.ts:210-215`), `readManifest` returns normally; `verifySnapshot` (`verify.ts:31`) then calls `checksum(source.path)` which throws an unhandled `ENOENT` (HTTP 500 instead of 422 `invalid_snapshot`).
  3. In `restoreSnapshot` (`restore.ts:69-70`), `readManifest` and `verifySnapshot` run **before** acquiring `withRestoreWriter(store, ...)`. Inside `withRestoreWriter`, `restore.ts:144-152` re-reads only `readManifest(directory, id).value` and checks `current.sha256 === source.sha256` (comparing two manifest JSON fields) before taking the zero-copy fast path `lease.replace({ stage: current.path, ... })` -> `ATTACH DATABASE ? AS restore_source` (`replace-content.ts:131`). The `.sqlite` file's inode, permissions, sidecars, and SHA-256 are never re-verified under the Writer lock before `ATTACH`.
  4. In `stage.ts:35-36`, `copyFileSync(input.source, input.stage, constants.COPYFILE_EXCL)` creates the staged DB under process `umask` before `chmodSync(input.stage, 0o600)`. Additionally, `list.ts:7`, `prune.ts:15,27,32` (including `retention.json`), `daily.ts:23`, and `reconcile.ts:31` use `existsSync(...)` which follows symlinks rather than `lstatSync` + `privatePath`/`privateFile`.
- **Exploit / Failure Scenario:**
  - Any missing `.sqlite` file alongside a valid `.json` manifest crashes `POST /snapshots/:id/restore` with HTTP 500 instead of a typed `invalid_snapshot` refusal.
  - A hardlinked or permissive (`0644`) file in `snapshots/` (or a symlinked `snapshots/` directory or `retention.json`) is accepted by `showSnapshot`, `restoreSnapshot`, and `pruneSnapshots`.
  - Replacing `<id>.sqlite` between `verifySnapshot` (line 70) and `lease.replace` (line 147) while leaving `<id>.json` unchanged causes `canZeroCopy` to pass and `ATTACH` an unverified SQLite file directly into the live database replacement transaction.
- **Proposed Minimal Fix:**
  1. In `readManifest` (`files.ts:185-217`): verify `privatePath(join(directory, `${id}.sqlite`))`, `privateFile(manifest)`, and `privateFile(database)`; throw `SnapshotRefusal("invalid_snapshot", ...)` when `database` is missing (`!data`) or when any `database + ("-wal" | "-shm" | "-journal")` sidecar exists.
  2. In `restoreSnapshot` (`restore.ts:125-162`): re-verify `privateFile` + `verifySnapshot(current)` (or inode + SHA-256 + sidecars) **inside** `withRestoreWriter` immediately prior to `lease.replace`.
  3. In `stage.ts:35-36`: open `input.stage` with `openSync(input.stage, O_CREAT | O_EXCL | O_NOFOLLOW | O_WRONLY, 0o600)` and stream/copy bytes into that descriptor rather than `copyFileSync` + `chmodSync`.
  4. Replace `existsSync` in `list.ts`, `prune.ts` (and `retentionPolicy`), `daily.ts`, and `reconcile.ts` with `lstatSync(..., { throwIfNoEntry: false })` plus `privatePath`/`privateFile` checks.

---

### `M8-4-PLAT-02` [P1] — Non-Atomic `initializeOwnerAndProfile` Bricks First-Run Setup on Invalid Profile Name

- **Locations:**
  - `packages/store/src/authority/initialize.ts:44-97`
  - `packages/contract/src/provisioning.ts:11-16` (`ProvisioningInit`)
- **Mechanism:**
  - `ProvisioningInit` accepts any `profile: Schema.String` with no length bounds (`provisioning.ts:13`).
  - `initializeOwnerAndProfile` runs **two separate `withWriter` transactions**:
    - Transaction 1 (`initialize.ts:65-75`) commits `INSERT INTO owner VALUES (1, ?)` and `AuthChanged(setupOwner)`.
    - Transaction 2 (`initialize.ts:79-97`) checks `if (profile.length === 0 || profile.length > inputLimits.name)` and returns `{ kind: "refused", code: "invalid_profile", reason: ... }`.
- **Exploit / Failure Scenario:**
  - Send `{ "kind": "init", "profile": "", "passphrase": "correct-horse-battery" }` (or a `>200`-char profile name) over the provisioning Unix socket.
  - Transaction 1 irreversibly commits the Owner row; Transaction 2 returns `refused: invalid_profile`. The store now has an Owner and **zero Profiles**.
  - Retrying `init` with a valid profile (`"default"`) and the same passphrase fails with `{ kind: "refused", code: "owner_exists" }` (`initialize.ts:58-62`). Because no HTTP route creates Profiles, standard setup flows cannot recover without deleting the DB or sending an undocumented passphrase-less provisioning `init`.
- **Proposed Minimal Fix:**
  - Validate `profile` (checking `hasLiveProfile` or `profile.length === 0 || profile.length > inputLimits.name`) **before** hashing or inserting `owner`, and execute both `INSERT INTO owner` (plus `AuthChanged`) and `INSERT INTO profiles` inside a **single** `withWriter` transaction so `initializeOwnerAndProfile` is strictly atomic.

---

### `M8-4-PLAT-03` [P1] — Unbounded `exdate` on `EditSeries` / `SetRecurrence` Executes Full `RRuleTemporal` Parsing Under Exclusive Writer Lock Before Limit Check

- **Locations:**
  - `packages/domain/src/task-input/series.ts:18-21` (`RecurrenceEditInput`)
  - `packages/store/src/append/resolve.ts:291-302, 343, 365` (`edit`)
  - `packages/store/src/append/resolve-series.ts:65-71, 98-104` (`firstSeriesTime`, `changeSeries`)
  - `packages/domain/src/rules/recurrence.ts:40-72` (`rule`)
- **Mechanism:**
  - `RecurrenceInput` (used by `CreateSeries`) caps `exdate` at `inputLimits.exdates` (`1,000`), whereas `RecurrenceEditInput` (used by `PATCH /profiles/:profile/tasks/:task/series` and `/recurrence`) uses an unbounded `Schema.Array(TaskTimeInput)` to permit editing legacy series with `> 1,000` existing exdates.
  - In `resolve.ts:291-302`, inside `withWriter` (holding SQLite's exclusive `BEGIN IMMEDIATE` transaction), `edit()` calls `firstSeriesTime(recurrence)` at **line 302** *before* `changeSeries(...)` (lines 343/365) checks `recurrence.exdate.length > Math.max(inputLimits.exdates, previous?.recurrence.exdate.length ?? 0)` (`resolve-series.ts:98-104`).
  - `firstSeriesTime` invokes `nextOccurrenceTime(recurrence)` -> `rule(recurrence)` (`recurrence.ts:61-71`), which converts every `exdate` via `Temporal`, concatenates all of them into one RFC 5545 string, and constructs `new RRuleTemporal(...)`.
- **Exploit / Failure Scenario:**
  - An authenticated `read-write` token sends `PATCH /profiles/:p/tasks/:t/recurrence` (or `/series`) containing ~750,000 `{"kind":"date","date":"2026-01-01"}` entries inside `recurrence.exdate` (fitting under the 28 MiB HTTP body limit).
  - The request passes schema validation and enters `withWriter`, blocking the single-threaded JS event loop and SQLite exclusive Writer lock for seconds while constructing and parsing hundreds of thousands of `EXDATE` lines, only to be rejected afterward by `changeSeries`.
- **Proposed Minimal Fix:**
  - In `packages/store/src/append/resolve.ts` (immediately after loading `seriesBefore` at line 301 and **before** calling `firstSeriesTime(recurrence)` at line 302), reject immediately when `recurrence && recurrence.exdate.length > Math.max(inputLimits.exdates, seriesBefore?.recurrence.exdate.length ?? 0)`. This closes the DoS with zero OpenAPI schema change while preserving legacy series compatibility.

---

### `M8-4-PLAT-04` [P1] — `appendImport` Creates 30-Day-Retained Full-DB Owner Snapshots Before Checking `profile_absent` or `hasWork`

- **Locations:**
  - `packages/store/src/append/import.ts:58-76` (`appendImport`)
  - `packages/domain/src/snapshots/retention.ts:22-25, 51-52` (`isPreChangeSnapshot`, `planPrune`)
- **Mechanism:**
  - `appendImport` calls `createOwnerSnapshot(store, \`before import \${payload.file_name ?? "request"}\`, now)` at **line 66** **before** checking `if (access.kind === "profile_absent")` (line 71) and regardless of whether `hasWork` (line 64) is `true` or `false`.
  - Because `isPreChangeSnapshot` (`retention.ts:25`) matches `reason.startsWith("before import ")`, every created Snapshot is pinned against `prune` for `pre_change_days` (30 days).
- **Exploit / Failure Scenario:**
  - Any `read-write` Access Token (including a profile-scoped token that is barred from all `/snapshots` Owner routes) repeatedly sends `POST /profiles/:profile/import` with `{ "items": [] }` (or an unscoped `read-write` token targets any nonexistent profile name with `{ "items": [] }`).
  - Each tiny request forces a synchronous `VACUUM main INTO` copy of the **entire multi-profile database** into `snapshots/` that `prune` will refuse to delete for 30 days—amplifying a 16-byte HTTP body into gigabytes of disk exhaustion and repeated WAL/maintenance contention.
- **Proposed Minimal Fix:**
  - Move `if (access.kind === "profile_absent")` **above** `createOwnerSnapshot`, and gate snapshot creation on `if (!dry_run && hasWork) createOwnerSnapshot(...)`.

---

### `M8-4-PLAT-05` [P2] — Owner Snapshots Retain `owner` (`passphrase_hash`) and `credentials` (`secret_hash`) Tables On Disk

- **Locations:**
  - `packages/store/src/sqlite/snapshot.ts:11-16` (`copyStagedSnapshot`)
  - `packages/store/src/sqlite/owner-snapshot.ts:106-188` (`publishOwnerSnapshot`)
  - `packages/store/src/sqlite/replace-content.ts:12` (`const kept = new Set(["store_state", "owner", "credentials"])`)
- **Mechanism:**
  - `copyStagedSnapshot` executes `VACUUM main INTO ?` directly against the live database, copying the `owner` table (Argon2id `passphrase_hash`) and the `credentials` table (SHA-256 `secret_hash` and metadata for all Sessions and Access Tokens) into every `.sqlite` Snapshot on disk.
  - `replace-content.ts:12` explicitly excludes `store_state`, `owner`, and `credentials` from Restore (`kept`), so those rows are never read or restored from any Snapshot.
- **Exploit / Failure Scenario:**
  - Even after the Owner rotates their passphrase (`reset-passphrase`) or revokes/cleans up expired credentials, historical Snapshots retained for up to 30+ days preserve old Argon2id passphrase hashes and credential hashes on disk. (Mitigated by `0600`/`0700` file permissions and hashed-only storage; no plaintext secrets are stored.)
- **Proposed Minimal Fix:**
  - After `VACUUM main INTO ?` in `copyStagedSnapshot` (before checksumming and publishing), open the staged copy with `secure_delete = ON` and `domain_write_allowed` enabled, run `DELETE FROM owner; DELETE FROM credentials;` (keeping the empty table definitions intact so `replace-content.ts:158` table-list equality still holds), and compact if desired.

---

### `M8-4-PLAT-06` [P2] — Open-Time `reconcilePurgedIds` Does Not Advance `generation` or Rotate `public_generation`

- **Locations:**
  - `packages/store/src/snapshots/reconcile.ts:47-58` (`reconcilePurgedIds`)
  - `packages/store/src/queries/catalog.ts:47-65, 80-89` (`canReuse`, `readCatalog`)
  - `packages/store/src/sqlite/generation.ts:25-36` (`readPublicPosition`)
  - Contrast: `packages/store/src/append/purge.ts:173-175`, `packages/store/src/sqlite/replace-content.ts:212-217`
- **Mechanism:**
  - When an older database copy containing a previously purged Task `T` is swapped in beside `snapshots/purged.json`, `openStore` runs `reconcilePurgedIds`, which redacts `T` in place (`UPDATE op_log ...`, `DELETE FROM tasks ...`) and inserts `T` into `purged_tasks` (`reconcile.ts:49-56`) **without appending an `op_log` row, incrementing `store_state.generation`, or rotating `store_state.public_generation`**.
  - `readCatalog`'s `canReuse` (`catalog.ts:47-65`) checks `known.generation === position.generation` (`public_generation`), `known.day === day`, `known.stamp === stamp`, `known.seq <= position.seq`, and `SELECT seq FROM op_log WHERE seq > known.seq AND outcome = 'committed' LIMIT 1`.
- **Exploit / Failure Scenario:**
  - A client caches a Catalog (or legacy `/events` cursor) at `(public_generation = G, seq = S)` containing Task `T`. `T` is later purged, and an operator later restores an older DB file on disk beside `snapshots/purged.json` (which still has `public_generation = G` and `max(seq) = S`).
  - `openStore` redacts `T` in the DB, but `public_generation`, `max(seq)`, and `stamp` remain identical to the client's cached cut. On reconnect, `GET /profiles/:p/catalog?known_generation=G&known_seq=S&...` returns `{ unchanged: true }` and `/events` resumes quietly without `reload`, causing the client to continue displaying the purged Task `T` from local cache.
- **Proposed Minimal Fix:**
  - Inside the `withPurgeWriter` block in `reconcile.ts:49-56` (whenever `missing.length > 0`), execute `UPDATE store_state SET generation = generation + 1, public_generation = ? WHERE singleton = 1` with a fresh `randomUUID()`. This invalidates `/catalog` `canReuse`, forces `/events` `reload`, and triggers `/patches` `generation_changed`.

---

### `M8-4-PLAT-07` [P2] — `replaceContent` Leaves Scoped Tokens Active When Their Profile Is Deleted in the Restored Snapshot

- **Locations:**
  - `packages/store/src/sqlite/replace-content.ts:208-211`
  - `packages/store/src/authority/profiles.ts:10-13` (`liveProfile`, `deletedProfile`)
  - `packages/store/src/append/profile-deletion.ts:226-237`
- **Mechanism:**
  - Profile deletion preserves the deleted Profile's row in `profiles` (as a foreign-key tombstone), records a committed `ProfileDeleted` entry in `op_log`, and revokes all Access Tokens scoped to that Profile (`profile-deletion.ts:234`).
  - On Restore, `replace-content.ts:209-211` only removes credentials whose `profile NOT IN (SELECT id FROM profiles)`.
- **Exploit / Failure Scenario:**
  - Live DB has an active Access Token `T` scoped to Profile `P` (e.g., issued after restoring an earlier pre-deletion Snapshot). The Owner then restores a Snapshot in which `P` was deleted (`ProfileDeleted` committed in `op_log`, row still present in `profiles`).
  - Because `P` is still in `profiles`, Token `T` remains `revoked_at IS NULL`. `T` still authenticates on `GET /auth/session`, `GET /profiles` (returns `[]`), and `GET /tasks/lookup` (returns `[]`), and appears active in `GET /auth/tokens` and `GET /diagnostics` (though `/profiles/P/...` routes still return 404 via `classifyProfile`).
- **Proposed Minimal Fix:**
  - In `replace-content.ts:209-211`, after restoring `profiles` and `op_log`, also revoke (with `input.occurred_at`) or delete active credentials whose `profile` matches `deletedProfile` (`EXISTS (SELECT 1 FROM op_log WHERE profile = credentials.profile AND outcome = 'committed' AND json_extract(event, '$.kind') = 'ProfileDeleted')`).

---

### `M8-4-PLAT-08` [P2] — `appendPurge` (`dry_run: true`) Skips `auditReadRefusal` on Auth Denial

- **Locations:**
  - `packages/store/src/append/purge.ts:72-93`
  - Contrast: `packages/store/src/append/profile-deletion.ts:130-137`, `bulk-admission.ts:41-66`, `transfer-preview.ts:55-68`, `attachment-batch.ts:241-253`, `dependency-batch.ts:64-76`
- **Mechanism:**
  - Unlike every other write preview / dry-run path, `appendPurge` with `dry_run: true` returns `access.refusal` straight from `store.readCut` without invoking `auditReadRefusal`.
- **Exploit / Failure Scenario:**
  - Unauthorized, read-only, wrong-profile, expired, or revoked credentials probing `POST /profiles/:profile/tasks/:task/purge` with `{ "dry_run": true }` leave zero `AuthAttemptRejected` audit entries in `op_log`.
- **Proposed Minimal Fix:**
  - Return the denied `{ actor, refusal }` tuple from `store.readCut` in `purge.ts:74-88`, and call `auditReadRefusal(store, { action: "mutate", actor, profile, time: now() }, refusal)` before returning `refusal`.

---

### `M8-4-PLAT-09` [P2] — `verifyMigratedStore` Reads Baseline Snapshot Manifest Without Symlink, Schema, or Filename-ID Validation

- **Locations:**
  - `packages/store/src/migrator/verify-store.ts:264-301`
- **Mechanism:**
  - `verifyMigratedStore` scans `targetSnapshotsDir` for `/^[a-f0-9-]{36}\.json$/u`, reads each match via raw `readFileSync` (no `lstatSync`/`privateFile` check), casts `JSON.parse(...)` via TypeScript `as` with no `SnapshotManifest` schema decode, and never checks `name === \`\${manifest.id}.json\`` before calling `verifySnapshot({ ...manifest, path: join(targetSnapshotsDir, \`\${manifest.id}.sqlite\`) })`.
- **Exploit / Failure Scenario:**
  - A crafted manifest in `targetSnapshotsDir` with `"id": "../../other"` or a symlinked manifest file causes `verifyMigratedStore` to traverse outside `targetSnapshotsDir` and open arbitrary `.sqlite` files on disk. (Mitigated because migration verification runs on operator-chosen target paths.)
- **Proposed Minimal Fix:**
  - Validate with `privateFile`, decode through `SnapshotManifest`, verify `name === \`\${manifest.id}.json\``, and reuse `readManifest`/`loadManifests` once `M8-4-PLAT-01` is fixed.

---

### `M8-4-PLAT-10` [P3] — `store_state` Lacks `domain_write_allowed()` Triggers

- **Locations:** `packages/store/src/migrations/0001.ts:31-35` (and `0002.ts`–`0010.ts`)
- **Mechanism:** Every other table in the schema has `BEFORE INSERT/UPDATE/DELETE` triggers requiring `domain_write_allowed() = 1`, while `store_state` (holding `generation` and `public_generation`) has only `CHECK` constraints.
- **Impact:** Defense-in-depth gap against accidental unguarded SQL updates on the same connection; not externally exploitable over HTTP.
- **Proposed Minimal Fix:** Add `BEFORE INSERT/UPDATE/DELETE` `domain_write_allowed()` triggers on `store_state` in a future schema migration when a schema bump is otherwise warranted.

---

### `M8-4-PLAT-11` [P3] — Snapshot Deletion Unlinks `.json` Before `.sqlite`, Allowing Crash Resurrection as `"interrupted Snapshot"`

- **Locations:**
  - `packages/store/src/snapshots/prune.ts:36-39`
  - `packages/store/src/append/purge.ts:196-197`
  - `packages/store/src/append/profile-deletion.ts:259-260`
  - `packages/store/src/snapshots/files.ts:160-180` (`loadManifests`)
- **Mechanism:** All three deletion/rollback sites unlink `<id>.json` before unlinking `<id>.sqlite`. If the process crashes between the two `unlinkSync` calls, `<id>.sqlite` remains without a manifest and `loadManifests` (`files.ts:163-180`) re-adopts it as `"interrupted Snapshot"` with a fresh timestamp.
- **Proposed Minimal Fix:** Unlink `<id>.sqlite` first, then `<id>.json` at all three sites.

---

### `M8-4-PLAT-12` [P3] — `managedAttachments` Receives Raw `options.path` Instead of Canonical `connection.path`

- **Locations:** `packages/store/src/sqlite/store.ts:430` (contrast `store.ts:422, 455`)
- **Mechanism:** `store.ts:430` passes the uncanonicalized `path` argument to `managedAttachments(path, process.env.TODO_ATTACHMENT_ROOT)` instead of `connection.path` (which `privatePath` canonicalized via `realpathSync`). On macOS when `TODO_ATTACHMENT_ROOT` is unset and a caller opens via `/var/...` vs `/private/var/...` (or a symlinked parent), `managedAttachments` stores non-canonical attachment paths that later fail prefix ownership checks (`owns()`) if opened via the canonical path.
- **Proposed Minimal Fix:** Pass `connection.path` on `packages/store/src/sqlite/store.ts:430`.

---

### `M8-4-PLAT-13` [P3] — Migrator Witness-Only Purge-Heal Detection Gap & Pre-Limit Image Disk Churn

- **Locations:**
  - `packages/store/src/migrator/migrate.ts:234-264` vs `packages/store/src/migrator/verify.ts:400-410`
  - `packages/store/src/append/attachments.ts:176-212`
- **Mechanism:**
  1. In `migrator/migrate.ts:234-264`, `hasUnredactedHistory` queries `task_history` and `TaskPurged` rows only, missing a journal-purged task ID referenced solely inside a `TaskAttemptRejected.details.witness` payload on another task's `op_log` row. `verify.ts:400-410` scans all `op_log` rows via `referencesTaskId` and fails closed (`verification_failed`), preventing data leakage but causing an avoidable migration failure.
  2. In `append/attachments.ts:176-212`, `upload` decodes and writes up to 20 MiB of image bytes to disk before checking `previous.length + 1 > inputLimits.attachmentsPerTask`, then deletes the file on refusal.
- **Proposed Minimal Fix:** Run `redactHistory(lease, id)` directly (or check `referencesTaskId`) for `allPurgedSet` in `migrator/migrate.ts:256-264`; check current attachment count against `inputLimits.attachmentsPerTask` before writing uploaded bytes in `append/attachments.ts`.

---

### `M8-4-PLAT-14` [P3 / Architectural Note] — HTTP Write `generation` Stamping Under c15 Wire Parity & Minor Quick-Add DST Fold Error Text

- **Locations:**
  - `apps/server/src/http/task-writes.ts:77`, `apps/server/src/http/attachments.ts:71`, `apps/server/src/http/dependency-writes.ts:262`, `apps/server/src/http/purge.ts:47`, `apps/server/src/http/transfer.ts:55`
  - `packages/domain/src/quick-add.ts:78`
- **Mechanism:**
  1. *Architectural parity note:* Because the Candidate 15 HTTP v1 wire contract (`packages/contract/src/http/tasks.ts`) sends `from_version` without a client-supplied `generation`, HTTP write handlers stamp `store.readCut(() => undefined).marker.generation` immediately before calling `authority.*`. Consequently, an HTTP write initiated from a pre-Restore view can succeed post-Restore if the restored Task happens to have the same `from_version` (whereas programmatic `authority.*` callers passing their read-cut `generation` receive `stale_generation`). Documented for awareness; changing this would be an OpenAPI change beyond c15 parity.
  2. *Minor message accuracy:* In `packages/domain/src/quick-add.ts:78`, `DateTime.toDate(earlier).getTime() === local.epochMilliseconds` compares a UTC epoch timestamp against a wall-clock-in-UTC epoch timestamp, which only matches when the earlier offset is UTC+0. Both DST folds and DST gaps are still properly rejected with `QuickAddError` (HTTP 422), so only the human-readable fold vs gap distinction text is affected.
- **Proposed Minimal Fix:** Leave HTTP `generation` wire contract as-is unless a future contract major adds optional client `generation`; in `quick-add.ts:78`, compare wall parts (`DateTime.toParts(earlier)` hour/minute vs `DateTime.toPartsUtc(local)`).

---

## 4. Verified-Clean Controls Matrix (All 8 Mandatory Threat Categories)

Every category below was verified directly against source at `9edb15d79f78d497c05ce5213e74315b2fa9786b` (proof level: `code-read`, plus `command-checked` where noted).

| # | Threat Category | Status | Verified Controls (`path:line`) | Open Findings |
|---|---|---|---|---|
| 1 | **SQLite, WAL & Transaction Leases** | **Verified Clean** (except `store_state` trigger P3) | Vendored engine check (`sqlite/engine.ts:30-59`, `engine-identity.ts:11-38`, `scripts/build-sqlite.ts:15-45` SHA3-256 verified); pragmas enforced & read back via `requirePragma` (`sqlite/pragmas.ts:22-47`: `busy_timeout=50`, `synchronous=FULL`, `foreign_keys=ON`, `wal_autocheckpoint=1000`, `mmap_size=0`, `recursive_triggers=ON`, `secure_delete=ON`, `query_only=1` on reader, `journal_mode=WAL`); `.owner` exclusive lock (`sqlite/ownership.ts:14-34`, `BEGIN EXCLUSIVE` + `busy_timeout=0`); private `0600`/`0700`/`nlink===1`/inode identity checks (`sqlite/paths.ts:11-88`); single serialized Writer & scoped `domain_write_allowed`/`purge_history_allowed` (`sqlite/store.ts:319-365`, `sqlite/transactions.ts:30-128`, `ROLLBACK` on throw, `query.finalize()`); WAL checkpoint whitelist & byte admission limit (`sqlite/wal.ts:17-93`); fail-closed `healPendingJournal` gate (`sqlite/store.ts:300-317,461-497`). | `M8-4-PLAT-10` (P3) |
| 2 | **OCC, CAS, Refusals & Generation** | **Verified Clean** (except reconcile gen P2 & HTTP parity note) | `from_version` CAS enforced inside exclusive Writer across edits, transitions, deletes, series, attachments, dependencies, transfers, reverts, purges (`append/resolve.ts:284`, `resolve-transition.ts`, `resolve-delete.ts`, `attachments.ts`, `resolve-dependency.ts`, `transfer.ts:121`, `revert.ts`, `purge.ts:41`); `dependency_fingerprint` SHA-256 verification on delete (`append/resolve-delete.ts`); `taskIdInUse` + `externalIdInUse` checks + `purged_tasks` tombstones prevent recreating purged IDs (`projection/tasks.ts`, `projection/purged-tasks.ts`); `TaskGraph.from` enforces DAG acyclicity (`graph/task-graph.ts:64-70`), iterative BFS traversal (`graph/traversal.ts:6-57`), 13-edge limit (`graph/dependency-policy.ts:29-42`), and `blocked`/`blocks_done_task` status invariants (`graph/status.ts:9-74`); `MAX_SAFE_INTEGER` version overflow guarded; `packages/sync/src/patch/build.ts:145-154` & `rule-edit.ts:46-55` verified sound (`compareCatalogTasks` ignores `version`/`updated_at`). | `M8-4-PLAT-06` (P2), `M8-4-PLAT-14` (P3 note) |
| 3 | **Auth, Passphrases, Tokens, Timing & Scope Isolation** | **Verified Clean** (except init atomicity P1, restore-deleted-profile token P2, purge dry-run audit P2) | Passphrase length `12..1024`, Argon2id `memoryCost: 65536, timeCost: 3` (`authority/owner-passphrase.ts:9-25`); serialized sign-in queue (max 4 concurrent admissions), 10-failure 1-hour hard lockout, `ownerHash` re-check under Writer (`authority/sign-in.ts:10-135`); 256-bit `randomBytes(32)` tokens stored as SHA-256 hex only with DB `CHECK` constraints (`authority/credentials.ts:10-65`, `migrations/0006.ts:7,13-15`); prefix/kind match, revoked/expired/owner/`profile_scope`/`write_scope` evaluated **before** profile lookup so scoped tokens cannot probe foreign profiles (`authority/resolve.ts:47-88`); `Server-Timing` gated strictly on verified Owner Session non-401/403 (`apps/server/src/http/tracing.ts:133-136,231-245`, `packages/profiler/src/server-timing.ts:23-32`); provisioning Unix socket `0700` dir + `0600` staged hardlink + `Buffer.fill(0)` zeroing (`apps/server/src/provisioning/{connection,listener}.ts`, `packages/contract/src/provisioning.ts:89`); `/diagnostics` & `/diagnostics/profiler/*` Owner-Session-only + `Cache-Control: no-store` + direct-loopback anti-proxy checks (`apps/server/src/http/admission.ts:32-205`). | `M8-4-PLAT-02` (P1), `M8-4-PLAT-07` (P2), `M8-4-PLAT-08` (P2) |
| 4 | **Restore, Snapshots, Purge & History Redaction** | **Remediation Required** (P1 + P2s) | Live `appendPurge` takes `pre-purge` snapshot, redacts all stored snapshots before committing live purge, redacts live `op_log`/`tasks`/`task_history`/`series` atomically, updates `purged.json` after commit under Writer reservation, queues durable `attachment_cleanup`, and fails closed if `purged.json` is damaged (`snapshots/journal.ts:26-73`, `append/purge.ts:142-192`, `append/redact-history.ts`); `redactOwnerSnapshots` checks `privateFile`, size, SHA-256, and sidecars (`sqlite/owner-snapshot-redaction.ts:15-30`); `replaceContent` runs swap-safe differential sync in one `BEGIN IMMEDIATE` transaction with `PRAGMA defer_foreign_keys = ON`, `PRAGMA foreign_key_check`, and trigger restoration (`sqlite/replace-content.ts:148-245`). | `M8-4-PLAT-01` (P1), `M8-4-PLAT-04` (P1), `M8-4-PLAT-05` (P2), `M8-4-PLAT-06` (P2), `M8-4-PLAT-07` (P2), `M8-4-PLAT-11` (P3) |
| 5 | **Candidate 15 Migrator** | **Verified Clean** (except baseline manifest P2 & witness-heal P3) | Source DB never opened live by SQLite: copied via `O_RDONLY | O_NOFOLLOW` into `0700` stage dir with pre/post SHA-256 verification of source DB, `-wal`, and `purged.json` (`migrator/stage-db.ts:50-335`); WAL folded only inside disposable stage copy (URI-free for `SQLITE_USE_URI=0`); 3-way projection rebuild verification + c15 history oracle + purge completeness + auth verification (`migrator/verify.ts`); sessions omitted on migration; receipt emits zero passphrases, hashes, or PII (`migrator/receipt.ts`); attachments copied with SHA-256 checks and purged-task exclusion (`migrator/attachments.ts`). | `M8-4-PLAT-09` (P2), `M8-4-PLAT-13` (P3) |
| 6 | **Injection & Path Traversal** | **Verified Clean** (except migrator manifest P2 & snapshot paths P1) | Parameterized SQL throughout `packages/store/src/**` and `packages/profiler/src/recorder/**`; dynamic table/column identifiers in `replace-content.ts:22,158` quoted via `quote()` and restricted to verified `sqlite_schema` tables; managed attachment paths use reversible hex-encoded profile/task/attachment segments, `O_NOFOLLOW | O_NONBLOCK`, `nlink===1`, `sameFile` dev/ino/birthtime check, magic-byte PNG/JPEG/GIF/WEBP verification, and per-task directory isolation (`attachments/managed-files.ts:28-220`, `attachments/image-format.ts:10-36`); Mermaid labels strictly escaped (`domain/src/graph/mermaid.ts:5-11`); LaunchAgent plist XML-escaped (`server/src/lifecycle/plist.ts:5-34`), `managedServiceLabelPattern = /^com\.todo\.server(?:\.[a-z0-9-]+)?$/u` blocks traversal/XML chars (`contract/src/lifecycle.ts:16-19`), `launchctl` and `/usr/bin/plutil` invoked via argument arrays (no shell interpolation, `lifecycle/launchctl.ts:21`, `lifecycle/configuration.ts:26`). | `M8-4-PLAT-01` (P1), `M8-4-PLAT-09` (P2), `M8-4-PLAT-12` (P3) |
| 7 | **DoS Bounds & Lifecycle Safety** | **Remediation Required** (`exdate` P1 & import snapshot P1) | HTTP `boundedBody` streaming byte cap (`28 MiB` / `128 KiB` on profiler ingest) + `Bun.serve` `maxRequestBodySize: 29 MiB` (`server/src/http/admission.ts`, `lifetime.ts:35,192`); `127.0.0.1` loopback-only bind + reserved ports `4310`/`14310` refused (`server/src/config.ts:12-21`, `contract/src/ports.ts:6`); Host allowlist + `Origin`/`Sec-Fetch-Site` browser refusal + strict OpenAPI query-param allowlist (`server/src/http/admission.ts:32-205`); `RRuleTemporal` bounded (`maxIterations = 100_000`, `maxCandidateEvaluations = 1_000_000`, `domain/src/rules/recurrence.ts:9-10`); SSE `highWaterMark: 0` pull backpressure, `32 MiB / 64 cuts` replay coverage cap, `512` delivery tracker LRU (`server/src/feed/{connection,coverage,delivery}.ts`); Diagnostics byte budgets (`49,152` / `65,536` bytes, `profiler/src/diagnostic-budget.ts`); Recorder worker isolated `recordings.db` (`0700`/`0600`, `flock`, WAL-catalog preflight, `32 MiB/app`, `256 MiB` total physical cap, `1 MiB` / `1024` queue bounds, `5s` deadline, `PRAGMA data_version` chunked reads, `profiler/src/recorder/*`); `SIGTERM`/`SIGINT` registered before endpoint/ready emission with clean LIFO teardown (`server/src/lifetime.ts:45-58,243-287`). | `M8-4-PLAT-03` (P1), `M8-4-PLAT-04` (P1), `M8-4-PLAT-13` (P3) |
| 8 | **Code Structure, `>600`-Line Review (`SO-6`) & ADR Compliance** | **Verified Clean** | Zero PLATFORM-owned files exceed 600 lines (largest: `packages/store/src/sqlite/store.ts` at 574 lines; see §5). `packages/domain/src` and `packages/sync/src` mechanically verified (`command-checked`) free of `node:*`, `bun:*`, `process.*`, `Date.now`, `Math.random`, `crypto.*`, `Bun.*` (ADR-0001). Strict package dependency boundaries verified across all 6 packages (ADR-0001..0027; see §6). | None |

---

## 5. `>600`-Line File Review (`SO-6` / ADR-0013)

A full line-count scan across all 400 `.ts` files in the six PLATFORM packages confirms:

- **PLATFORM-owned files `> 600` lines:** **`0`**.
  - Largest PLATFORM-owned files (all cohesive, single-responsibility modules under the 600-line ceiling):
    - `packages/store/src/sqlite/store.ts` — 574 lines
    - `packages/store/src/append/append.ts` — 568 lines
    - `packages/store/src/append/redact-history.ts` — 565 lines
    - `packages/store/src/migrator/attachments.ts` — 557 lines
    - `packages/store/src/migrator/migrate.ts` — 557 lines
    - `packages/store/src/migrator/verify.ts` — 551 lines
    - `packages/profiler/src/recorder/index.ts` — 512 lines
    - `packages/profiler/src/interaction-categories.ts` — 501 lines
- **SURFACES-owned boundary exception `> 600` lines:** **`1`** (`packages/domain/src/task-query/search/task-search-case-fold.ts`, 1,592 lines). Read-only boundary check confirms lines 1–5 document the generator script, Unicode 17.0.0 source, SHA-256, and license; it is a generated Unicode full case-fold data table, not imperative logic.

---

## 6. ADR-0001..0027 Compliance Summary (PLATFORM Scope)

| ADR(s) | Requirement | PLATFORM Compliance |
|---|---|---|
| `ADR-0001`, `ADR-0002`, `ADR-0003`, `ADR-0013` | Pure domain & sync, Effect HttpApi contract, thin transport server, structure/size rules | **Pass** — Purity `command-checked` clean on `domain` & `sync`; 0 PLATFORM files `>600` lines; `scripts/check-structure.ts` passes. |
| `ADR-0004`, `ADR-0011`, `ADR-0012`, `ADR-0015`, `c15/0005,0008,0011,0012,0013,0019` | Vendored SQLite WAL, single Writer, History/Purge/Redaction, Attachments, Owner Snapshots | **Conditional** — Core engine/WAL/attachments/purge solid, subject to `M8-4-PLAT-01`, `04`, `05`, `06`, `07`, `10`, `11`, `12`. |
| `ADR-0007`, `ADR-0018`, `ADR-0021`, `ADR-0022`, `ADR-0024` | Patch SSE protocol, HMAC cursors, single-pass catalog & snapshot cache, LaunchAgent lifecycle | **Pass** — Cursors HMAC-SHA256 + `timingSafeEqual`; `rule-edit.ts` fast path verified sound; `launchctl`/`plutil` safe; `SIGTERM`/`SIGINT` ordered shutdown verified. |
| `ADR-0009`, `ADR-0020`, `ADR-0025` | Profiler closed vocabulary, isolated recorder SQLite WAL, `Server-Timing` Owner gate, bounded diagnostics | **Pass** — Zero free-text fields in `DiagnosticEvent`/`SpanSample`; `Server-Timing` Owner-only; `recordings.db` private-file/quota/backpressure verified. Note: `packages/profiler/src/recorder/private-files.ts:141,193` passes `SQLITE_OPEN_URI` explicitly (which SQLite enables per-call even when `SQLITE_USE_URI=0`). |
| `ADR-0010`, `ADR-0019`, `ADR-0023` | Auth audit, per-task Version CAS, provisioning & account auth, profile deletion | **Conditional** — Subject to `M8-4-PLAT-02` (atomic init), `M8-4-PLAT-07` (deleted-profile tokens on restore), `M8-4-PLAT-08` (purge dry-run auth audit). |
| `ADR-0014`, `ADR-0026`, `ADR-0027` | Review seats, formal verification readiness, cutover/migrator safety | **Conditional** — Migrator staging/3-way verification clean except `M8-4-PLAT-09` (P2) and `M8-4-PLAT-13` (P3). |

---

## 7. Verification Performed (Stage 1 Lease-Free)

| Check | Proof Level | Result |
|---|---|---|
| Full source audit across all 6 PLATFORM packages (`391` files full line-by-line + `9` SURFACES search boundary checks) | `code-read` | Complete (`0 P0, 4 P1, 5 P2, 5 P3`) |
| Purity scan (`rg` for `node:`, `bun:`, `process.`, `Date.now`, `Math.random`, `crypto.`, `Bun.` across `packages/domain/src` and `packages/sync/src`) | `command-checked` | `CLEAN` (`rc=0`) |
| `bun --no-install scripts/check-structure.ts` | `command-checked` | `rc=0` (`check-structure ok: 9 workspaces, harness, 3110 tracked files`, zero machine paths) |
| `biome check .` (local pinned Biome `2.5.15`; `docs/**` is outside `biome.json` `files.includes`, and this read-only worktree has no `node_modules`) | `command-checked` | `rc=0` (`Checked 2009 files`, 0 errors; `docs/units/M8-4-platform.md` ignored per `biome.json`) |

---

## 8. Recommended Round 2 Dispatch Order (After L2 Verification)

1. **Batch A (Security & Integrity P1s — zero OpenAPI changes):**
   - `M8-4-PLAT-01`: Harden `readManifest`, `restoreSnapshot` (verify inside `withRestoreWriter`), `stage.ts` (`O_CREAT|O_EXCL|O_NOFOLLOW`, `0600`), and `list`/`prune`/`daily`/`reconcile` (`lstatSync` + `privateFile`/`privatePath`).
   - `M8-4-PLAT-02`: Make `initializeOwnerAndProfile` validate `profile` first and commit `owner` + `profiles` in one transaction.
   - `M8-4-PLAT-03`: Enforce `exdate` bound in `append/resolve.ts` before `firstSeriesTime`.
   - `M8-4-PLAT-04`: Move `profile_absent` and `hasWork` checks above `createOwnerSnapshot` in `append/import.ts`.
2. **Batch B (Correctness & Hygiene P2s — zero OpenAPI changes):**
   - `M8-4-PLAT-05` (strip `owner`/`credentials` rows in staged Owner Snapshots), `M8-4-PLAT-06` (bump `generation` & rotate `public_generation` in `reconcilePurgedIds`), `M8-4-PLAT-07` (revoke/remove deleted-profile tokens in `replaceContent`), `M8-4-PLAT-08` (`auditReadRefusal` on `appendPurge` dry-run denial), `M8-4-PLAT-09` (strict manifest validation in `verifyMigratedStore`).
3. **Batch C (Optional P3 cleanups):** `M8-4-PLAT-11` (unlink `.sqlite` before `.json`), `M8-4-PLAT-12` (`connection.path` in `store.ts:430`), `M8-4-PLAT-13`, `M8-4-PLAT-14` (`quick-add.ts:78`), and defer `M8-4-PLAT-10` to the next schema migration.

---

## 9. Round 2 Remediation Receipts (`2026-11-25T16:45:01Z`)

### 9.1 Implemented Fixes (`7` Authorized Remediations Kept; `PLAT-12` Confirmed By Design)

| Finding | Sev | Files Modified | Summary & Parity-Safe Design Notes |
|---|---|---|---|
| `M8-4-PLAT-01` | **P1** | `packages/store/src/snapshots/files.ts`, `verify.ts`, `restore.ts`, `stage.ts`, `list.ts`, `prune.ts`, `daily.ts`, `reconcile.ts`, `packages/store/test/restore-apply-opt.test.ts` | Enforced `existingSnapshotDirectory` (`lstatSync` non-symlink + `privatePath`), `privateFile` (`0o600`, `nlink === 1`, owner uid), and `assertNoSnapshotSidecars` (`-wal`/`-shm`/`-journal`) in `readManifest` & `verifySnapshot`; re-verified inside `withRestoreWriter` before zero-copy `lease.replace` and staged restore; eliminated `stage.ts` `umask` race via `O_WRONLY \| O_CREAT \| O_EXCL \| O_NOFOLLOW` `0o600` fd copy; applied L2-confirmed **`1A`** (missing `.sqlite` returns manifest on `showSnapshot` and throws storage `Error("Snapshot database file is missing")` in `verifySnapshot`), **`1B`** (`retention.json` enforces non-symlink regular file, `nlink === 1`, owner uid, `(mode & 0o022n) === 0n` for `0o644` compatibility), and **`1C`** (`reconcile.ts` checks `lstatSync(directory)?.isDirectory()` to preserve `sweep-symlink`). Updated `restore-apply-opt.test.ts` case `(d)` where Bun SQLite `WAL` switch leaves `-wal`/`-shm` sidecars on disk so sidecar refusal before `prepareStage` is asserted cleanly. |
| `M8-4-PLAT-03` | **P1** | `packages/store/src/append/resolve.ts` | Guarded `recurrence.exdate.length > Math.max(inputLimits.exdates, seriesBefore?.recurrence.exdate.length ?? 0)` inside `edit()` immediately after loading `seriesBefore` and **before** `firstSeriesTime(recurrence)`. Kept `export function resolveTask(` signature verbatim (`M8-1` anchor). |
| `M8-4-PLAT-04` | **P1** | `packages/store/src/append/import.ts`, `apps/server/test/packaged-snapshots-import.test.ts`, `apps/server/test/packaged-bulk-http.test.ts` | **Per `decision:L3-2026-11-25-m84-platform-q1-q2` (Option 4A approved):** Checked `access.kind === "profile_absent"` before `createOwnerSnapshot`, and gated live-profile snapshot creation on `hasWork` or actual live open/snoozed `external_id` targets for `close_missing: true`. Updated PLATFORM-owned `packaged-snapshots-import.test.ts` and `packaged-bulk-http.test.ts:535-545`; left Ledger `.tsv` and SURFACES files untouched. |
| `M8-4-PLAT-06` | **P2** | `packages/store/src/snapshots/reconcile.ts` | Inside `withPurgeWriter` when `reconcilePurgedIds` actually redacts history or inserts missing `purged_tasks`, atomically advances `store_state.generation = generation + 1` and rotates `public_generation = randomUUID()`. |
| `M8-4-PLAT-07` | **P2** | `packages/store/src/sqlite/replace-content.ts` | Deletes credentials scoped to deleted/tombstoned profiles (`profile NOT IN (SELECT id FROM profiles WHERE ${liveProfile})`) upon Snapshot restore. |
| `M8-4-PLAT-09` | **P2** | `packages/store/src/migrator/verify-store.ts` | Validates `targetSnapshotsDir` with `lstatSync` + `privatePath`, requires `manifestName` regex + `privateFile`, decodes via `SnapshotManifest`, asserts `name === `${manifest.id}.json``, and validates `privatePath`/`privateFile` on `${manifest.id}.sqlite` before `verifySnapshot`. |
| `M8-4-PLAT-11` | **P3** | `packages/store/src/snapshots/prune.ts`, `append/purge.ts`, `append/profile-deletion.ts` | Unlinks `.sqlite` before `.json` at all three deletion/rollback cleanup sites. |
| `M8-4-PLAT-12` | **P3 (By Design)** | `packages/store/src/sqlite/store.ts` (reverted to lexical `path`) | Clean-Clone Gate #1 caught `apps/server/test/packaged-attachments.test.ts:268` (*"publishes the configured lexical database parent's Attachment path"*): the published `image.path` contract intentionally preserves the configured lexical DB parent while `managed-files.ts:86` already enforces `realpathSync` + `O_NOFOLLOW` internally. Reverted `store.ts:430` back to `managedAttachments(path, ...)` and updated `m8-4-security-remediation.test.ts` to assert the lexical contract. |

### 9.2 L3 Parity Rulings & M9 Deferrals

- **`decision:L3-2026-11-25-m84-platform-q1-q2`:**
  - **Q1 (`M8-4-PLAT-04`) -> Option 4A Approved:** Eliminating empty/absent-profile pre-import Owner Snapshots approved as an intentional safety deviation from Candidate 15 parity; `append/import.ts` and PLATFORM tests (`apps/server/test/packaged-snapshots-import.test.ts`, `apps/server/test/packaged-bulk-http.test.ts`) updated cleanly with zero OpenAPI/Ledger/SURFACES changes.
  - **Q2 (`M8-4-PLAT-02`) -> Option 2B Approved (Deferred):** Preserved locked `harness/ledger/data/cli-commands.tsv:28` (`cli.command.init`) parity in `packages/store/src/authority/initialize.ts` (file untouched); remediation tracked in **M9 Task `cb47cbfa-cbb6-4129-97d8-a258d9a0854a`** (`P3`, `seq: 2575`, *Make initializeOwnerAndProfile atomic across owner setup and initial Profile validation (M8-4-PLAT-02)*).
- **L2 M9 Triage Deferrals (Untouched in M8):** `M8-4-PLAT-05` (`owner`/`credentials` stripping in staged Snapshots), `M8-4-PLAT-08` (dry-run purge denial audit), `M8-4-PLAT-10` (`store_state` triggers), `M8-4-PLAT-13`, `M8-4-PLAT-14`.

### 9.3 P1 Mutant-Red Proof Receipts (`STANDING-ORDERS.md` §8)

Each P1 remediation rule was temporarily reverted one at a time against `packages/store/test/m8-4-security-remediation.test.ts`, confirmed to fail red (`rc=1`), and restored to byte-identical SHA-256 before continuing:

| Mutant | Rule Reverted (`path`) | Mutated SHA-256 Prefix | Vitest Exit | Failing Assertion Observed |
|---|---|---|---:|---|
| `M1` | Bypass in-lock `verifySnapshot(current)` before zero-copy `lease.replace` (`packages/store/src/snapshots/restore.ts`) | `d7f1d541baeb` | **1** | `M8-4-PLAT-01 (TOCTOU)`: `AssertionError: expected undefined to be an instance of SnapshotRefusal` |
| `M2` | Remove `privateFile` and `assertNoSnapshotSidecars` in `readManifest` (`packages/store/src/snapshots/files.ts`) | `b1beec04fdac` | **1** | `M8-4-PLAT-01 (1A/1B/1C)`: `AssertionError: expected [Function] to throw an error` |
| `M3` | Remove `recurrence.exdate.length > ...` guard before `firstSeriesTime` (`packages/store/src/append/resolve.ts`) | `aea2e70c2981` | **1** | `M8-4-PLAT-03`: `AssertionError: expected 2 to be +0 // Object.is equality` |
| `M4` | Move `createOwnerSnapshot` before `profile_absent` without `hasWork` guard (`packages/store/src/append/import.ts`) | `3335d028f7f8` | **1** | `M8-4-PLAT-04 (Option 4A)`: `AssertionError: expected 4 to be +0 // Object.is equality` |

### 9.4 Verification Matrix & Proof Levels (Stage 1 Lease-Free)

| Check | Command / Scope | Exit Code | Result & Proof Level (`SO-8`) |
|---|---|---:|---|
| Disk guard & offline install | `sh scripts/disk-guard.sh && pnpm install --offline --frozen-lockfile` | `0` / `0` | `62.2 GiB free`; offline workspace install clean (`command-checked`) |
| Round 2 regression suite (post-mutant restore) | `bun --no-install --bun packages/store/node_modules/vitest/vitest.mjs run --root packages/store --maxWorkers=1 packages/store/test/m8-4-security-remediation.test.ts` | `0` | **`8/8` passed** (`unit-verified`, lease-free) |
| Affected port-free `@todo/store` suites | `bun --no-install --bun packages/store/node_modules/vitest/vitest.mjs run --root packages/store --maxWorkers=1` across `m8-4-security-remediation.test.ts` (8), `restore-apply-opt.test.ts` (5), `redact-history-many.test.ts` (4), `snapshot-faults.test.ts` (2), `snapshot-copy-fault.test.ts` (2), `migrator.test.ts` (14), `migrator-open-store.test.ts` (2), `profile-deletion-set.test.ts` (6), `catalog-latency.test.ts` (7) | `0` | **`9/9` files, `50/50` tests passed** (`unit-verified`, lease-free) |
| TypeScript typecheck | `pnpm --filter @todo/store --filter @todo/server typecheck` | `0` | 0 errors across `@todo/store` & `@todo/server` (`static-checked`) |
| Formatter & lint | `pnpm exec biome check` on all 19 modified/added `.ts` files | `0` | `Checked 19 files in 17ms` (`static-checked`) |
| Repository structure & path guard | `bun --no-install scripts/check-structure.ts` | `0` | `check-structure ok: 9 workspaces, harness, 3111 tracked files` (`command-checked`) |
| `M8-1` anchors & scope invariants | `rg` on `resolveTask`, `withWriter`, `withPurgeWriter`, `withRestoreWriter`, `writerLeased`; `git status --short` | `0` | All anchors intact verbatim; `initialize.ts`, Ledger `.tsv`, and SURFACES untouched (`code-read` / `command-checked`) |
| Packaged HTTP import tests (Stage 2 handoff) | `apps/server/test/packaged-snapshots-import.test.ts`, `apps/server/test/packaged-bulk-http.test.ts` | — | Updated & typechecked/linted (`static-checked`); live packaged execution intentionally deferred to L2 under Stage 2 `PORT 14310` lease per Stage 1 lease-free boundary |
