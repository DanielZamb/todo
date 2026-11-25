# `M7-3` (`2be331fc`) · PLATFORM Recovery, Restart & Server Latency Verification

Task `2be331fc` closes PLATFORM's `M7-3` crash/restart/recovery rehearsal and compiled server-side latency verification against `CONTEXT.md` and `docs/adr/0009-profiler-first-class.md` (`<= 20 ms` median / `<= 300 ms` p99 Budget), under approved `decision:L3-2026-11-25-platform-wave6-q1-q8` (`Q1..Q3` Option A).

**Clean-clone gate: Ready for L2 Clean-Clone Gate**

---

## 1. Branch, Scope & Compiled Artifacts

- **Unit Branch:** `platform/wave6-m55-seed-and-audits` (off `origin/main` @ `3946caf47a9492a44fff7622e78084b1e5b54862`)
- **L3 Decision:** `decision:L3-2026-11-25-platform-wave6-q1-q8` (`M7-3 Q1..Q3` Option A)
- **Tracked Deliverables:**
  - `apps/server/test/packaged-recovery-rehearsal.test.ts` (`383` lines) — `Q1` compiled `todo-server` end-to-end crash, socket recovery, WAL replay, Purge, Snapshot, Restore + SSE `Reset`, and restart durability rehearsal
  - `scripts/packaged/tests.json` — registers `server-packaged-recovery-rehearsal` (`mode: "outer"`)
  - `harness/scripts/m73-server-latency-bench.ts` (`598` lines) — `Q2` strictly detached compiled `todo-server` M7-3 latency benchmark
- **Contract / Production Surface Impact:** `0` edits in `packages/contract`, `packages/store/src/`, `apps/server/src/`, `apps/cli/`, or `harness/src/rewrite/session.ts`
- **Vendored SQLite Engine:** `3.54.1` (`sourceId: 2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`)
- **Compiled Binary SHA-256s (private `0700` scratch dir under `DARWIN_USER_TEMP_DIR`, Section-5 `sandbox-exec` profile `7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7`):**
  - `libtodo-sqlite3.dylib`: `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
  - `todo-server`: `5cdfd240da37cfd8054d7e4fabcc3ef0db54a13abac25cc79bf140e54225ba03`
  - `todo`: `db75429ea8113c03ef6a9a6d1f89f4627cf393b64af73b351e51d6275cd2736d`
- **Untracked Benchmark Report Digest:** `.scratch/wave6-m73-bench/m73-latency-report.json` (`41K`, `generated_at: 2026-11-25T07:28:20.679Z`, `sha256: a26fa6f38452251354afe491abc554935a72b85ab02c4988afa74a93bd0f5502`)

---

## 2. `Q1` Option A — Compiled `todo-server` Crash & Recovery Rehearsal (`R1` / `R3`)

`apps/server/test/packaged-recovery-rehearsal.test.ts` (`server-packaged-recovery-rehearsal`) executes a single chained incident inside Section-5 `/usr/bin/sandbox-exec` on compiled `todo-server` + `libtodo-sqlite3.dylib` (`3.54.1`):

1. **Baseline & Snapshot:** Boots first `todo-server`, provisions `default` + Owner passphrase, creates `Recovery blocker task` and `Recovery baseline task`, links Dependency (`version: 2`), uploads PNG managed Attachment (`version: 3`), verifies `GET .../image` (`200`), and creates baseline Snapshot (`reason: "before-incident"`).
2. **Post-Snapshot Mutation, Purge & Uncheckpointed WAL + Hard `SIGKILL`:** Creates post-snapshot Task, creates + Deletes + Purges `Sensitive M73_RECOVERY_PURGE_MARKER`, appends `15` rapid Tasks into active `-wal`, verifies `<db>.sock` (`isSocket()`) and matching `<dir>/<hash>/s` staging socket directory exist, then sends `SIGKILL` (`killed.signal === "SIGKILL"`). Asserts orphaned `<db>.sock`, staging socket directory, and non-empty `-wal` (`size > 0`) remain on disk.
3. **Reboot, `recoverSocket()` & WAL Replay (`R1`):** Boots second `todo-server` on the same DB. Verifies fresh `<db>.sock` inode differs from pre-crash socket inode, zero staging directories still hold the stale socket inode/device, discovery returns `ready2.port`, `GET /diagnostics` reports `errors: []` and `storage.journal_pending: false`, baseline Task (`version: 3`, `depends_on`, managed image), post-snapshot Task, and final pre-crash WAL Task all survive, purged Task returns `404`, and a post-crash HTTP write advances `op_log` seq cleanly.
4. **Live SSE `Reset`, Restore & Final Restart Durability (`R3`):** Connects `GET /profiles/default/patches` (`bootstrap`), verifies Restore `dry_run: true` (`generation: "initial"`), applies `POST /snapshots/:id/restore` (`dry_run: false`), asserts SSE `reset` (`{ kind: "reset", reason: "generation_changed" }`), verifies `pre-restore` safety Snapshot exists in `GET /snapshots`, confirms post-snapshot & post-crash Tasks return `404` while baseline Task + dependency + image stay `200`, verifies zero `M73_RECOVERY_PURGE_MARKER` bytes across DB, WAL, and all `.sqlite` Snapshots, stops cleanly (`<db>.sock` removed), reboots third `todo-server`, and writes a new Task under the adopted `generation`.

- **Result:** `server-packaged-recovery-rehearsal`: **`1/1` passed** (`1200ms`, `0` failed, `0` skipped, `0` leftover process groups or listeners, `PORT_14310_FREE`).

---

## 3. `Q2` Option A — Compiled `M7-3` Server Latency Benchmark (`L1`)

Run uncontested on `Darwin arm64` (`10` logical CPUs, load average `2.17 2.56 2.58`, build `eac88998`) via `bun --no-install harness/scripts/m73-server-latency-bench.ts`. Each route recorded **`25` measured iterations** after **`5` warmup iterations** (`within_budget: true`, `budget_violations: []`, `groups_checked: 2` per fixture with `0` un-reaped processes).

### 3.1 `ordinary` Fixture (`40` Tasks) — HTTP RTT & `Server-Timing` (ms)

| Route / Load | Count | RTT min | RTT p50 | RTT p95 | RTT p99 | RTT max | `todo-handler` p50 / p99 | Key Sub-Phase p50 / p99 (`domain`/`db`/`auth`/`queue`/`encode`) |
|---|---:|---:|---:|---:|---:|---:|---|---|
| `create` | 25 | 2.119 | **3.094** | 8.896 | **9.727** | 9.727 | 2.524 / 8.447 | `domain` 0.021 / 0.065; `auth` 0.054 / 0.145; `queue` 0.002 / 0.010 |
| `edit` | 25 | 2.201 | **2.603** | 4.151 | **4.743** | 4.743 | 2.139 / 4.331 | `domain` 0.043 / 0.067; `auth` 0.055 / 0.079; `queue` 0.002 / 0.006 |
| `transition` | 25 | 2.325 | **2.562** | 3.911 | **4.227** | 4.227 | 2.223 / 3.875 | `domain` 0.049 / 0.084; `auth` 0.047 / 0.078; `queue` 0.002 / 0.004 |
| `delete` | 25 | 2.397 | **2.846** | 4.380 | **4.840** | 4.840 | 2.404 / 3.954 | `domain` 0.049 / 0.109; `auth` 0.070 / 0.203; `queue` 0.002 / 0.004 |
| `depend` | 25 | 2.525 | **3.040** | 6.485 | **8.956** | 8.956 | 2.575 / 8.562 | `domain` 0.172 / 0.473; `auth` 0.078 / 0.186; `queue` 0.003 / 0.007 |
| `undepend` | 25 | 2.400 | **2.722** | 6.126 | **7.376** | 7.376 | 2.302 / 6.978 | `domain` 0.064 / 0.148; `auth` 0.065 / 0.186; `queue` 0.002 / 0.010 |
| `show` | 25 | 0.930 | **1.019** | 2.367 | **2.567** | 2.567 | 0.741 / 1.888 | `db` 0.023 / 0.079; `auth` 0.022 / 0.082; `encode` 0.003 / 0.018 |
| `history` | 25 | 2.505 | **2.853** | 4.457 | **4.973** | 4.973 | 2.421 / 4.337 | `db` 0.071 / 0.176; `auth` 0.051 / 0.129; `encode` 0.050 / 0.064 |
| `list` | 25 | 1.174 | **1.543** | 3.480 | **3.615** | 3.615 | 1.172 / 2.669 | `db` 0.024 / 0.061; `auth` 0.039 / 0.103; `encode` 0.007 / 0.020 |
| `catalog_warm` | 25 | 1.486 | **1.682** | 3.086 | **3.166** | 3.166 | 1.338 / 2.480 | `domain` 0.377 / 0.879; `db` 0.033 / 0.104; `encode` 0.036 / 0.057 |
| `catalog_unchanged` | 25 | 0.899 | **1.040** | 2.284 | **2.417** | 2.417 | 0.738 / 1.005 | `db` 0.030 / 0.054; `auth` 0.026 / 0.063; `encode` 0.003 / 0.010 |
| `graph` | 25 | 1.221 | **1.452** | 2.770 | **4.195** | 4.195 | 1.082 / 2.043 | `db` 0.021 / 0.058; `auth` 0.045 / 0.121; `encode` 0.006 / 0.024 |
| `diagnostics` | 25 | 7.410 | **7.877** | 10.860 | **10.987** | 10.987 | 7.689 / 10.786 | `auth` 0.010 / 0.026; `encode` 0.020 / 0.030 |
| `diagnostics_detail` | 25 | 11.627 | **12.101** | 12.834 | **24.470** | 24.470 | 11.773 / 24.189 | `auth` 0.009 / 0.014; `encode` 0.024 / 0.030 |
| `sse_patch_commit_to_frame` | 25 | 3.080 | **4.139** | 7.444 | **10.599** | 10.599 | — | Commit (`PATCH`) to SSE `patch` frame delivery |
| `concurrent_writes` (4 readers) | 25 | 8.327 | **10.355** | 11.800 | **11.938** | 11.938 | 2.072 / 3.477 | `domain` 0.048 / 0.098; `auth` 0.045 / 0.080; `queue` 0.002 / 0.005 |
| `concurrent_reads` (4 readers) | 176 | 1.430 | **5.486** | 10.947 | **12.324** | 13.133 | 0.842 / 2.425 | `domain` 0.307 / 1.474; `db` 0.024 / 0.265; `auth` 0.017 / 0.048 |

### 3.2 `large` Fixture (`480` Tasks) — HTTP RTT & `Server-Timing` (ms)

| Route / Load | Count | RTT min | RTT p50 | RTT p95 | RTT p99 | RTT max | `todo-handler` p50 / p99 | Key Sub-Phase p50 / p99 (`domain`/`db`/`auth`/`queue`/`encode`) |
|---|---:|---:|---:|---:|---:|---:|---|---|
| `create` | 25 | 1.796 | **1.915** | 2.878 | **2.891** | 2.891 | 1.669 / 2.628 | `domain` 0.013 / 0.031; `auth` 0.037 / 0.060; `queue` 0.002 / 0.002 |
| `edit` | 25 | 1.880 | **2.024** | 3.001 | **3.030** | 3.030 | 1.740 / 2.747 | `domain` 0.036 / 0.057; `auth` 0.042 / 0.071; `queue` 0.002 / 0.002 |
| `transition` | 25 | 1.905 | **2.092** | 3.107 | **3.133** | 3.133 | 1.823 / 2.840 | `domain` 0.050 / 0.089; `auth` 0.043 / 0.070; `queue` 0.002 / 0.003 |
| `delete` | 25 | 1.876 | **2.004** | 3.077 | **3.129** | 3.129 | 1.768 / 2.010 | `domain` 0.029 / 0.050; `auth` 0.037 / 0.085; `queue` 0.002 / 0.003 |
| `depend` | 25 | 2.039 | **2.153** | 3.076 | **3.455** | 3.455 | 1.899 / 3.092 | `domain` 0.119 / 0.173; `auth` 0.042 / 0.070; `queue` 0.002 / 0.002 |
| `undepend` | 25 | 1.955 | **2.104** | 3.042 | **3.133** | 3.133 | 1.835 / 2.723 | `domain` 0.041 / 0.066; `auth` 0.044 / 0.067; `queue` 0.002 / 0.003 |
| `show` | 25 | 0.782 | **0.830** | 1.848 | **2.022** | 2.022 | 0.606 / 1.687 | `db` 0.022 / 0.043; `auth` 0.017 / 0.049; `encode` 0.002 / 0.007 |
| `history` | 25 | 2.096 | **2.443** | 3.500 | **3.823** | 3.823 | 2.143 / 3.000 | `db` 0.063 / 0.083; `auth` 0.028 / 0.050; `encode` 0.042 / 0.053 |
| `list` | 25 | 1.443 | **1.580** | 2.678 | **2.692** | 2.692 | 1.308 / 2.382 | `db` 0.017 / 0.028; `auth` 0.024 / 0.045; `encode` 0.028 / 0.042 |
| `catalog_warm` | 25 | 2.149 | **2.443** | 3.861 | **6.573** | 6.573 | 2.071 / 6.013 | `domain` 1.076 / 4.623; `db` 0.034 / 0.061; `encode` 0.217 / 0.377 |
| `catalog_unchanged` | 25 | 0.731 | **0.768** | 1.148 | **2.081** | 2.081 | 0.548 / 0.849 | `db` 0.021 / 0.042; `auth` 0.016 / 0.044; `encode` 0.001 / 0.023 |
| `graph` | 25 | 1.380 | **1.439** | 2.524 | **2.564** | 2.564 | 1.200 / 1.383 | `db` 0.013 / 0.021; `auth` 0.020 / 0.036; `encode` 0.003 / 0.006 |
| `diagnostics` | 25 | 11.781 | **12.549** | 14.976 | **17.306** | 17.306 | 12.333 / 16.994 | `auth` 0.010 / 0.020; `encode` 0.023 / 0.031 |
| `diagnostics_detail` | 25 | 17.938 | **19.013** | 21.977 | **22.864** | 22.864 | 18.633 / 22.485 | `auth` 0.010 / 0.024; `encode` 0.028 / 0.044 |
| `sse_patch_commit_to_frame` | 25 | 5.106 | **5.978** | 8.196 | **8.641** | 8.641 | — | Commit (`PATCH`) to SSE `patch` frame delivery |
| `concurrent_writes` (4 readers) | 25 | 7.769 | **12.647** | 16.846 | **19.216** | 19.216 | 1.726 / 7.141 | `domain` 0.060 / 0.081; `auth` 0.049 / 0.109; `queue` 0.003 / 0.005 |
| `concurrent_reads` (4 readers) | 163 | 1.473 | **6.917** | 13.877 | **17.497** | 18.430 | 1.225 / 3.373 | `domain` 1.064 / 2.431; `db` 0.032 / 0.440; `auth` 0.021 / 0.151 |

### 3.3 Profiler Run & Burst Shedding Observations

- **Profiler Runs (`GET /diagnostics/profiler/runs` & `/runs/:id`):**
  - `ordinary` (`run_id: 982af459-6582-4b1f-9cf8-ef81e85748fd`): `2015` admitted batches (`12,380,160` bytes), `refused_batches: 0`, `dropped_batches: 8274`, `storage_failures: 0`, `clock_discontinuities: 0`, `recovery_uncertain: false`, `unattributed_lost_starts: 0`, `omitted_groups: 0`.
  - `large` (`run_id: 01f491cc-c6ee-4db9-a4ee-e181fcd2e333`): `2323` admitted batches (`14,272,512` bytes), `refused_batches: 0`, `dropped_batches: 16617`, `storage_failures: 0`, `clock_discontinuities: 0`, `recovery_uncertain: false`, `unattributed_lost_starts: 0`, `omitted_groups: 0`.
- **Contention Shedding:** Immediately after the 4-reader + 1-writer contention burst, `GET /diagnostics/profiler/runs` can transiently return `503 ServiceUnavailable` (`reason: "queue_full"`) while the async recording worker drains queued batches; `harness/scripts/m73-server-latency-bench.ts` retries bounded `503` responses with `200ms` backoff (`<= 6s`) and completes cleanly while interactive read/write routes stay well inside budget (`0.768–12.647 ms` p50).

---

## 4. `Q3` Option A & Gap Closure Framing (`R2`, `L2`)

1. **Close-Time WAL Policy (`R2`):** `openStore.close()` remains unchanged without an explicit shutdown checkpoint, avoiding blocking `SIGTERM` if a read-only inspector holds `-shm`, while normal exits auto-checkpoint via SQLite and `Q1` directly rehearses post-`SIGKILL` uncheckpointed `-wal` recovery.
2. **Scale-Tier Budget Framing (`L2`):**
   - **Binding Interactive Routes (`ordinary` `40` Tasks & `large` `480` Tasks):** All `14` measured server routes, commit-to-SSE delivery (`4.139–5.978 ms` p50), and concurrent mixed read/write contention (`5.486–12.647 ms` p50, `11.938–19.216 ms` p99) satisfy `<= 20 ms` median and `<= 300 ms` p99 (`within_budget: true`).
   - **Extreme-Scale / Cold-Boot Bounds (`P1-c6575e24.md`):** `5,000`-Task 1-Task delta `GET /catalog` (`19.038 ms` handler / `20.256 ms` full `3.83 MB` HTTP RTT, `22.849 ms` p99) and process cold-boot first catalog read (`46.908–48.738 ms` med / `<= 53.239 ms` p99 `<< 300 ms`) stand as documented extreme-scale / cold-boot bounds alongside bulk `4,000`-Task profile deletion (`197.697 ms`, `P1-ec613ec6.md`) and `~34 MB` full-DB restore (`143.052–147.074 ms`, `P1-fae65182.md`).

---

## 5. Verification Summary

- `pnpm exec biome check` on touched files: exit `0`
- `pnpm --filter @todo/server typecheck` & `pnpm --filter @todo/harness typecheck`: exit `0`
- `bun --no-install scripts/packaged/suite.ts check --root .`: `packaged: manifest ok: 76 files, 66 variables, 47 builds`
- `bun --no-install scripts/check-structure.ts`: `check-structure ok: 9 workspaces, harness, 3054 tracked files`
- `server-packaged-recovery-rehearsal` under Section-5 `/usr/bin/sandbox-exec`: **`1/1` passed** (`0` failed, `0` skipped, `0` leftover process groups/listeners)
- `harness/scripts/m73-server-latency-bench.ts`: **`within_budget: true`** on both `ordinary` and `large` (`0` violations, `2/2` clean process groups per fixture)
