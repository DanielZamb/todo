# Unit Report: M8-7 PLATFORM Verification Skills (`verify-store-server` & `verify-formal-platform`)

- **Task ID:** `7f072e70-b038-4a3c-9be3-9a25d74a86db` (PLATFORM half)
- **Branch:** `platform/m8-7-platform-verify-skills`
- **Base:** `line/platform` (`9edb15d79f78d497c05ce5213e74315b2fa9786b`)
- **Timestamp:** `2026-11-25T16:05:57Z`
- **Status:** **Stage 1 complete — parked for Stage 2** (lease-free authoring & static/dry verification only; zero `14310`/`4310` binds, zero builds, zero `controls.mjs`, zero `pnpm check`)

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

## 3. Stage 2 Execution & Fresh Claude Discovery Checklist (Pending `formal/` Merge + `14310` Lease)

Once Workers 1–2 merge `formal/{append-cas,dependency-dag,patch-replay}` onto `line/platform` and L2 PLATFORM receives the exclusive `14310` lease from L3:

1. **Build compiled server & SQLite sidecar (once, with lease held):**
   ```sh
   pnpm --filter @todo/server build
   ```
   Verify `.scratch/bin/libtodo-sqlite3.dylib` and `.scratch/bin/todo-server` exist.
2. **Execute `verify-store-server` end-to-end (`launch` -> `doctor` -> `drive` -> `cleanup`):**
   ```sh
   bun --no-install .agents/skills/verify-store-server/scripts/verify.ts all --json
   ```
   Confirm:
   - Exit `0` and all 4 feature suites (`health-and-auth`, `tasks-and-occ`, `dependencies-and-sse`, `snapshots-and-migrator`) report `ok: true`.
   - Durable evidence directory `.scratch/verify-store-server/<run-id>/` survives cleanup with `state.json`, `doctor.json`, `http-transcript.json`, `sse-trace.json`, `migrator-receipt.json`, `sqlite-readback.json`, `drive-summary.json`, and `shutdown.json` (zero leaked passphrases/tokens/sessions).
   - `shutdown.json` confirms `survivingProcesses: []`, `survivingListeners: []`, and `runtimeDirRemoved: true`.
3. **Execute `verify-formal-platform` end-to-end across all 3 models (clean + mutants):**
   ```sh
   TLA2TOOLS_JAR="<path-to-tla2tools-1.7.4.jar>" \
     bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts \
     --model all --mode all --workers 2 --json
   ```
   Confirm:
   - Exit `0`; `doctor.ok === true`; `summary.json` under `.scratch/verify-formal-platform/<run-id>/` shows clean invariant checks PASS and all intentional mutants caught across `append-cas`, `dependency-dag`, and `patch-replay`.
   - Temporary `vtlc-*` TLC scratch folders removed (`scratchCleaned: true`) while `.scratch/verify-formal-platform/<run-id>/` remains intact.
4. **Fresh Claude skill discovery check (`t3-runtime.md` Project skills):**
   - Open a fresh Claude thread in the merged checkout and confirm Claude discovers and can read/invoke both `/verify-store-server` and `/verify-formal-platform` via `.claude/skills/verify-*` -> `../../.agents/skills/verify-*`.
5. **Clean-clone commit gate:**
   - Run `scripts/gate-clean-clone.sh <merge-sha>` under the `14310` lease and confirm exit `0`.

---

## 4. Standing Orders §13 & §8 Accounting

- **Files added to `packages/domain`:** None (`0`).
- **Spans / budget rows added:** None (`0` — verification skill & doc authoring only).
- **CLI friction entries added:** None (`0` — workers never run `todo` CLI).
- **Still unproven in Stage 1 (deferred to Stage 2 by design):**
  - End-to-end runtime execution of `verify-store-server all` against a freshly compiled `.scratch/bin/todo-server` + `libtodo-sqlite3.dylib`.
  - End-to-end TLC execution of `verify-formal-platform` against merged `formal/{append-cas,dependency-dag,patch-replay}/run.ts`.
  - Fresh Claude thread discovery verification (`verify-store-server`, `verify-formal-platform`).
  - Clean-clone commit gate `scripts/gate-clean-clone.sh <sha>`.
- **Proof levels (§8):**
  - *Looks right in a capture:* N/A (non-UI skill/CLI tooling).
  - *Logic passes:* Partial in Stage 1 (`tsc --noEmit`, Biome explicit lint/format, `--help`, unset `TLA2TOOLS_JAR` doctor exit `2`, relative symlink resolution, machine-path scan, `scripts/check-structure.ts` all pass; full runtime `verify.ts` execution deferred to Stage 2).
  - *Used for real:* Deferred to Stage 2.
