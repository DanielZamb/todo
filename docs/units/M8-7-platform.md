# Unit Report: M8-7 PLATFORM Verification Skills (`verify-store-server` & `verify-formal-platform`)

- **Task ID:** `7f072e70-b038-4a3c-9be3-9a25d74a86db` (PLATFORM half)
- **Branch:** `line/platform` (authored on `platform/m8-7-platform-verify-skills`, finalized post-`origin/main@27530650`)
- **Base:** `line/platform` (`9edb15d79f78d497c05ce5213e74315b2fa9786b`)
- **Timestamp:** `2026-11-25T17:56:00Z`
- **Status:** **Stage 2 COMPLETE & PROVEN END-TO-END** (`verify-formal-platform` post-M8-4-Round-2 `exit 0`, compiled `verify-store-server all` `exit 0` with durable evidence preserved and zero surviving processes/listeners, targeted packaged `M8-4` suites `18/18` pass, fresh Claude 5-skill discovery `exit 0`)

---

## 1. Deliverables Created (Strictly Owned Paths Only)

### Skill 1: `verify-store-server`
- `.agents/skills/verify-store-server/SKILL.md` — `name: verify-store-server`; covers `Launch` (Section-5 `sandbox-exec`, ephemeral `TODO_PORT=0`, scratch `vsrv-*` home in `DARWIN_USER_TEMP_DIR`, `.sock` provisioning), `Doctor` (process/PGID/port/health/SQLite `3.54.1` read-only pragma + session inspect), `Drive`, `Evidence` (secret-redacted transcripts & traces), `Cleanup` (`SIGTERM`/`SIGKILL` on recorded `-pgid` + `scripts/remove-scratch.sh`, preserving `.scratch/verify-store-server/<run-id>/`), and `Helpers`.
- `.agents/skills/verify-store-server/features/README.md` — Baseline preconditions, driving conventions, proof/skip reporting, and 4-H2 feature map contract.
- `.agents/skills/verify-store-server/features/health-and-auth.md` — `/health`, `/openapi.json`, `403 forbidden_origin`, Owner Session sign-in/inspect, read-only scoped token & Owner-only `/diagnostics`, revocation -> `401`.
- `.agents/skills/verify-store-server/features/tasks-and-occ.md` — Task CRUD, Version `1 -> 2` edit, stale OCC CAS `409 Conflict` (`latest.version === 2`), `history/with-actors` committed + rejected rows, transitions, and `DELETE ...?from_version=4`.
- `.agents/skills/verify-store-server/features/dependencies-and-sse.md` — DAG `depend`, `422 dependency_cycle`, `422 blocked` completion refusal, `/graph` remaining energy/ancestors, live `/patches` `bootstrap` -> `patch` (`predecessor === cursor0`), `Last-Event-ID` resume without duplicate bootstrap, invalid cursor `reset` (`cursor_invalid`), and legacy `/events`.
- `.agents/skills/verify-store-server/features/snapshots-and-migrator.md` — Snapshot create/list/show, dry-run vs real restore (`safety_snapshot`, `generation_changed` SSE `reset`), prune dry-run, and sandboxed `todo-server migrate` (`--dry-run`, real migration with `VACUUM INTO`, `--verify-only`, repeat exit `2`) on a disposable synthetic v7 fixture.
- `.agents/skills/verify-store-server/scripts/verify.ts` (executable `+x`) — CLI entrypoint (`launch`, `doctor`, `drive`, `cleanup`, `all`, `--help`).
- `.agents/skills/verify-store-server/scripts/runtime.ts` — Section-5 sandbox launcher importing `renderProfile` / `PROFILE_SHA256` (`scripts/packaged/isolation.ts`), `childEnvironment` (`scripts/packaged/process.ts`), and `createScratchDirectory` (`scripts/scratch-directory.ts`); framed `.sock` provisioning; read-only `doctor`; PGID-only `cleanup`.
- `.agents/skills/verify-store-server/scripts/recipes.ts` — Secret-redacted HTTP/SSE/SQLite/Migrator feature verification suite.
- `.agents/skills/verify-store-server/scripts/migrator-fixture.ts` — Zero-PII synthetic candidate-15 v7 SQLite fixture generator (`vsrv-mig-*` in `DARWIN_USER_TEMP_DIR`).
- `.claude/skills/verify-store-server` — Relative symlink `../../.agents/skills/verify-store-server`.

### Skill 2: `verify-formal-platform`
- `.agents/skills/verify-formal-platform/SKILL.md` — `name: verify-formal-platform`; covers `Launch`, `Doctor` (`/usr/bin/java >= 21`, `TLA2TOOLS_JAR` / `--tla-jar` SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`, `formal/{append-cas,dependency-dag,patch-replay}/run.ts`), `Drive` (uniform `--tla-jar`, `--mode`, `--evidence-dir`, `--workers`, `--json` runner contract), `Evidence`, `Cleanup` (`vtlc-*` temp scratch removal via `scripts/remove-scratch.sh`), and `Helpers`.
- `.agents/skills/verify-formal-platform/features/README.md` — Baseline preconditions and model feature map index.
- `.agents/skills/verify-formal-platform/features/append-cas.md` — Append CAS & atomic commit (`ADR-0004`, `ADR-0019`).
- `.agents/skills/verify-formal-platform/features/dependency-dag.md` — Dependency DAG safety (`ADR-0021`).
- `.agents/skills/verify-formal-platform/features/patch-replay.md` — Patch replay equivalence (`ADR-0007`, `ADR-0020`).
- `.agents/skills/verify-formal-platform/scripts/verify.ts` (executable `+x`) — Doctor + uniform model runner + consolidated `summary.json` + safe `vtlc-*` scratch cleanup (`--help`, `--tla-jar`, `--model`, `--mode`, `--workers`, `--evidence-dir`, `--cleanup-scratch`, `--json`).
- `.claude/skills/verify-formal-platform` — Relative symlink `../../.agents/skills/verify-formal-platform`.

### Unit Report
- `docs/units/M8-7-platform.md` (this file).

---

## 2. Stage 1 Verification Log (Lease-Free)

| Check | Command | Exit Code | Result |
| --- | --- | --- | --- |
| Disk headroom | `sh scripts/disk-guard.sh` | `0` | `64.4 GiB free` |
| Relative symlinks | `readlink .claude/skills/verify-store-server .claude/skills/verify-formal-platform` + `realpath ...` | `0` | `../../.agents/skills/verify-store-server`, `../../.agents/skills/verify-formal-platform`; both resolve to `<worktree>/.agents/skills/verify-*` |
| Store skill CLI help | `bun --no-install .agents/skills/verify-store-server/scripts/verify.ts --help` | `0` | Printed full usage with zero process spawns or port binds |
| Formal skill CLI help | `bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --help` | `0` | Printed full usage with zero process spawns or writes |
| Unset JAR doctor check | `TLA2TOOLS_JAR="" bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts --mode doctor --json` | `2` | Clean JSON diagnostics naming `TLA2TOOLS_JAR` / `--tla-jar`, SHA-256 pin, and missing `formal/*/run.ts` (pre-merge) |
| Strict TypeScript typecheck | `pnpm --dir "$PWD" exec tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --noImplicitOverride --noFallthroughCasesInSwitch --noUnusedLocals --noUnusedParameters --verbatimModuleSyntax --isolatedModules --allowImportingTsExtensions --types bun .agents/skills/verify-store-server/scripts/*.ts .agents/skills/verify-formal-platform/scripts/*.ts` | `0` | 0 diagnostics across all 5 `.ts` files |
| Biome format & lint (explicit scope) | `pnpm --dir "$PWD" exec biome check --config-path "$tmpcfg" .agents/skills/verify-store-server/scripts .agents/skills/verify-formal-platform/scripts` (matching `biome.json` rules with `includes: ["**"]`, because `biome.json` defaults ignore `.agents/` and `docs/`) | `0` | `Checked 5 files in 18ms. No fixes applied.` |
| Biome default config check | `pnpm --dir "$PWD" exec biome check --no-errors-on-unmatched .agents/skills/verify-store-server/scripts .agents/skills/verify-formal-platform/scripts docs/units/M8-7-platform.md` | `0` | `0` errors (`biome.json` excludes `.agents/**` and `docs/**` by design) |
| Machine-path scan | `grep -rnE '/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/' .agents/skills/verify-store-server .agents/skills/verify-formal-platform docs/units/M8-7-platform.md` | `1` (no matches) | Zero machine paths in any owned file |
| Repo structure guard | `bun --no-install scripts/check-structure.ts` (post-stage and post-commit) | `0` | Passed all repository boundary, machine-path, and owner-folder rules |

### Stage 1 Guardrail Attestation
- Zero binds on ports `14310` or `4310`.
- Zero invocations of `scripts/packaged/controls.mjs`, `pnpm check`, packaged Vitest suites, `scripts/build-sqlite.ts`, `scripts/compile.ts`, `pnpm compile`, or `pnpm build`.
- Zero edits outside owned paths (`.agents/skills/verify-store-server/**`, `.claude/skills/verify-store-server`, `.agents/skills/verify-formal-platform/**`, `.claude/skills/verify-formal-platform`, `docs/units/M8-7-platform.md`).

---

## 3. Stage 2 Live Verification & Fresh Claude Discovery Receipts

Executed on `line/platform` (`1fbf4dd3ef33392ef75f88d3319dad4e2c2e0474`, after `origin/main@27530650dcf2e1aa90d037543060200ddc2ec420` + `M8-4` Round 2 `1d8980ca94479627e9e145afe8a5c4ee12e20ec9`) under L3's exclusive `PORT 14310` lease:

1. **Compiled binaries (`pnpm compile`, exit `0`, `7.5s`):**
   - Built `.scratch/bin/libtodo-sqlite3.dylib`, `.scratch/bin/todo`, and `.scratch/bin/todo-server` (`disk-guard ok: 55.2 GiB free`).
2. **`verify-formal-platform` offline end-to-end (`--model all --mode all --workers 2 --json`, exit `0`):**
   - Run ID: `2026-11-25T175144Z-98665`, Java `21.0.10`, `TLA2TOOLS_JAR` SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`.
   - `doctor.ok === true`; `append-cas` (`3/3` clean, `6/6` mutants, `22/22` anchors, `25,287` states / `16,708` distinct, `7,493 ms`), `dependency-dag` (`10/10` clean, `7/7` mutants, `35/35` anchors, `663` states / `515` distinct, `13,247 ms`), `patch-replay` (`6/6` clean, `5/5` mutants, `30/30` anchors, `362,609` states / `194,412` distinct, `14,632 ms`) -> **`18/18` mutants caught, `87/87` verbatim code anchors verified**.
   - Durable evidence preserved at `.scratch/verify-formal-platform/2026-11-25T175144Z-98665/summary.json` (`sha256: 2f67118d15f7b13b3a4e8c2e8591b4aca4fe03bb84737e58034fd17dbcd21704`); `scratchCleaned: true`.
3. **`verify-store-server` live end-to-end (`launch -> doctor -> drive -> cleanup`, exit `0`):**
   - Initial live run exposed a schema assumption in `.agents/skills/verify-store-server/scripts/recipes.ts` (`readSqliteReadback` queried a non-existent `snapshots` SQLite table rather than `task_history`, `purged_tasks`, and on-disk `<uuid>.json` snapshot manifests); fixed in `recipes.ts` (`tsc --noEmit` & Biome clean, exit `0`) and re-executed end-to-end (`runId: 2026-11-25T175515Z-99189`).
   - Launched compiled `todo-server` + `libtodo-sqlite3.dylib` (`3.54.1`) under Section-5 `sandbox-exec` (`profile sha256: 7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7`) on ephemeral port `63522` with `TMPDIR` scratch runtime (`vsrv-HViOwV`).
   - `doctor.ok === true` (`user_version: 10`, `application_id: 1414480975`, `journal_mode: wal`); all `4/4` feature suites passed (`health-and-auth` `18` assertions `111 ms`, `tasks-and-occ` `8` assertions `9 ms`, `dependencies-and-sse` `10` assertions `16 ms`, `snapshots-and-migrator` `18` assertions `645 ms` — `54/54` assertions `ok: true`).
   - Cleanup tore down recorded `pid/pgid 99207` cleanly via `SIGTERM`: `survivingProcesses: []`, `survivingListeners: []`, `runtimeDirRemoved: true`, `evidencePreserved: true`.
   - Durable proof preserved at `.scratch/verify-store-server/2026-11-25T175515Z-99189/`: `drive-summary.json` (`sha256: 27ceb9742e50a7fe7698164f172e524a4927d9fa5f4ca0aa1d8cfe1897801e27`), `shutdown.json` (`sha256: af87fb5be3a52392da12bed8f7a6c05c703be7abdf94441d17c7591a67931def`), `sqlite-readback.json` (`sha256: 03f197917f7ae7ec5947373af2866ab0829c7f4f00ffcec42b7a52b8de5a778f`; `profiles: 1, op_log: 21, tasks: 3, task_dependencies: 1, task_history: 13, purged_tasks: 0, snapshot_manifests: 4`), `http-transcript.json`, `sse-trace.json`, `migrator-receipt.json` (zero leaked secrets verified).
4. **Targeted packaged `M8-4` regression suites (`exit 0`, `18/18` passed in `12.18s`):**
   - `apps/server/test/packaged-snapshots-import.test.ts` (`3/3`), `packaged-snapshots-restore.test.ts` (`5/5`), `packaged-bulk-http.test.ts` (`6/6`), `packaged-snapshots.test.ts` (`4/4`) all passed against compiled `.scratch/bin/todo-server` in isolated `TMPDIR` homes.
5. **Fresh Claude skill discovery check (`exit 0`):**
   - Executed `claude -p --output-format stream-json --verbose --no-session-persistence --tools Skill --max-turns 1` in the merged checkout (`exit 0`, `.scratch/l2/claude-skill-discovery-m8.jsonl` `sha256: 0d24657675c55497cd531c47bb52c4c1b165f8fa76a65a99dcbe2ce84a7e8f93`).
   - Both the `system` init `slash_commands` manifest and the assistant result confirmed discovery of all `5` repository subsystem skills via `.claude/skills/verify-*` relative symlinks: `verify-cli`, `verify-electron`, `verify-formal-platform`, `verify-formal-surfaces`, `verify-store-server`.

---

## 4. Standing Orders §13 & §8 Accounting

- **Files added to `packages/domain`:** None (`0`).
- **Spans / budget rows added:** None (`0` — verification skill & doc authoring only).
- **CLI friction entries added:** None (`0`).
- **Proof levels (§8):**
  - *Looks right in a capture:* N/A (non-UI skill/CLI tooling).
  - *Logic passes:* **Shown** — strict `tsc`, Biome, `scripts/check-structure.ts`, `verify-formal-platform` (`3/3` models, `18/18` mutants, `87/87` anchors), `verify-store-server all` (`4/4` suites, `54` assertions, clean PGID/runtime teardown & preserved evidence), `18/18` packaged `M8-4` tests, and fresh Claude 5-skill discovery all pass (`exit 0`); full clean-clone commit gate runs via `scripts/gate-clean-clone.sh` on the frozen offer commit.
  - *Used for real:* Deferred to `M8-6` owner cutover.
