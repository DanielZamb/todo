# M8-7 SURFACES Subsystem Verification Skills & M8-5 Checklist Refresh

**Unit:** `M8-7` (`7f072e70-b038-4a3c-9be3-9a25d74a86db`, SURFACES half) + `M8-5` checklist refresh (`67b59306`)  
**Branch:** `surfaces/m8-skills-and-checklist` (branched from `line/surfaces@9edb15d79f78d497c05ce5213e74315b2fa9786b`)  
**Authoring Mode:** Lease-free (`PORT 14310` untouched; live `verify-cli`, `verify-electron`, `bun build`, `pnpm check`, `todo-server`, and `Electron` deferred to L2 post-merge gate under exclusive `PORT 14310` lease).

---

## 1. Delivered Project-Local Skills & Claude Discovery Symlinks

| Skill / Artifact | Root Directory / File | Scripts | Feature Map (`features/`) | Claude Symlink (`.claude/skills/`) |
| --- | --- | --- | --- | --- |
| `verify-cli` | `.agents/skills/verify-cli/SKILL.md` | `scripts/doctor.ts`, `scripts/verify.ts` | `README.md` + `5` recipes | `.claude/skills/verify-cli -> ../../.agents/skills/verify-cli` |
| `verify-electron` | `.agents/skills/verify-electron/SKILL.md` | `scripts/doctor.ts`, `scripts/verify.ts` | `README.md` + `5` recipes | `.claude/skills/verify-electron -> ../../.agents/skills/verify-electron` |
| `verify-formal-surfaces` | `.agents/skills/verify-formal-surfaces/SKILL.md` | `scripts/doctor.ts`, `scripts/verify.ts` | `README.md` + `2` recipes | `.claude/skills/verify-formal-surfaces -> ../../.agents/skills/verify-formal-surfaces` |
| `ui-sdk` *(preserved)* | `.agents/skills/ui-sdk/` | — | — | `.claude/skills/ui-sdk -> ../../.agents/skills/ui-sdk` *(untouched)* |

### Feature Map Inventory (`12` feature recipes + `3` indexes)

- **`verify-cli/features/` (`5` features):**
  1. `auth-and-profiles.md` (`init`, `login`, `whoami`, `logout`, `reset-passphrase`, `token`, `profile`, `lookup`)
  2. `tasks-and-recurrence.md` (`add`, `add --parse`, `parse`, `show`, `edit`, lifecycle transitions, `skip`, `rm`, `move`, `copy`)
  3. `dependencies-and-history.md` (`depend`, `undepend`, `batch-depend`, `graph`, `history`, `revert`)
  4. `search-and-filters.md` (`list` filters/search/order/fields, `review`, `export`, `sync obsidian`)
  5. `batch-and-snapshots.md` (`batch-edit`, `import`, `attach`/`detach`/`attach-many`, `snapshot`, `diagnostics`, `profiler`, `schema`/`man`)
- **`verify-electron/features/` (`5` features):**
  1. `task-list-and-editor.md`
  2. `search-filters-and-quick-add.md`
  3. `dependencies-and-graph.md`
  4. `series-and-attachments.md`
  5. `native-windows-and-tray.md`
- **`verify-formal-surfaces/features/` (`2` models):**
  1. `client-sync-model.md` (`formal/client-sync/check.ts` <-> `packages/client-core/src/{profile-sync,profile-store,intents}.ts`)
  2. `search-order-model.md` (`formal/search-order/check.ts` <-> `packages/client-core/src/query/task-query.ts`, `apps/electron/src/search/use-search-results.ts`)

---

## 2. Helper Invocations & Contracts

### `verify-cli` (`§5 sandbox-exec` + `TODO_PORT=0` + `DARWIN_USER_TEMP_DIR`)

- **Doctor (lease-free, read-only):**
  ```sh
  bun --no-install .agents/skills/verify-cli/scripts/doctor.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" [--offline-authoring] [--json]
  ```
- **Verify (requires `PORT 14310` lease for `openControlLease` preflight):**
  ```sh
  bun --no-install .agents/skills/verify-cli/scripts/verify.ts \
    --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" \
    --evidence-dir "$(git rev-parse --show-toplevel)/.scratch/evidence/verify-cli-$(date -u +%Y%m%dT%H%M%SZ)"
  ```

### `verify-electron` (non-showing `BrowserWindow`, `§5 sandbox-exec`, `Keychain` watch, CDP pipe)

- **Doctor (lease-free, read-only):**
  ```sh
  bun --no-install .agents/skills/verify-electron/scripts/doctor.ts \
    --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" \
    --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist" [--strict-digest] [--offline-authoring] [--json]
  ```
- **Verify (requires `PORT 14310` lease for `openControlLease` preflight):**
  ```sh
  bun --no-install .agents/skills/verify-electron/scripts/verify.ts \
    --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" \
    --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist" \
    --appearance light \
    --layout wide \
    --evidence-dir "$(git rev-parse --show-toplevel)/.scratch/evidence/verify-electron-$(date -u +%Y%m%dT%H%M%SZ)"
  ```

### `verify-formal-surfaces` (offline, lease-free `ADR-0026` TLC wrapper)

- **Doctor (offline, lease-free):**
  ```sh
  TLA2TOOLS_JAR="<path-to-tla2tools-1.7.4.jar>" \
    bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts [--offline-authoring] [--json]
  ```
- **Agreed W1/W2 Check Contract Invoked by `verify.ts`:**
  ```sh
  bun --no-install formal/client-sync/check.ts --tla-jar "$TLA2TOOLS_JAR" --evidence-dir "<evidenceDir>/client-sync"
  bun --no-install formal/search-order/check.ts --tla-jar "$TLA2TOOLS_JAR" --evidence-dir "<evidenceDir>/search-order"
  ```
- **Verify (offline, lease-free once W1+W2 merge onto `line/surfaces`):**
  ```sh
  TLA2TOOLS_JAR="<path-to-tla2tools-1.7.4.jar>" \
    bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts \
    --model all \
    --evidence-dir "$(git rev-parse --show-toplevel)/.scratch/evidence/verify-formal-surfaces-$(date -u +%Y%m%dT%H%M%SZ)"
  ```

---

## 3. `docs/units/M8-5-checklist.md` Refresh Summary

- Updated **Section 1** items `9–12` (`electron.native.{safe-storage,clipboard-copy,clipboard-paste,file-chooser}`) from `*Awaiting Wave 7 / L3 Batch #3*` to `**Verified — Wave 7**` citing landed commit `107ff633` / `d15054fc` (`docs/units/P2-107ff633.md`, `apps/electron/test/desktop-native-wave7.test.ts`, `apps/electron/test/desktop-wave7-glue.test.ts`).
- Updated **Section 3** (`10` Wave 7 rows: `3` Track 1 `approved-difference` + `7` Bucket C `parity`) to reflect Wave 7 programmatic + §5 visual pass (`11/11` `2×` Retina) and Wave 8 structural/visual pass (`257c072e`, `docs/units/M7-6-surfaces.md`, `UI REVIEWER` `14/14` PASS).
- Preserved every `[ ]` owner hands-on checkbox unchecked for the owner's dedicated macOS test-account `M8-5` verification pass.

---

## 4. Lease-Free Offline Validation Results (Observed on `surfaces/m8-skills-and-checklist`)

| Check | Scope / Notes | Exit Code | Result Summary |
| --- | --- | :---: | --- |
| `bun --no-install scripts/check-structure.ts` | Post-`git add` across all tracked files including all `29` fenced paths | `0` | Passed (`0` machine-path violations, `0` `owner-folder-rule` violations) |
| Repo-config Biome check (`--no-errors-on-unmatched`) | `biome check --config-path biome.json --no-errors-on-unmatched .agents/skills/verify-*/scripts docs/units/M8-7-surfaces.md docs/units/M8-5-checklist.md` (`biome.json` untouched per fence; `files.includes` excludes `.agents/**` and `docs/**`) | `0` | Passed (`Checked 0 files`) |
| Strict Biome check (`--error-on-warnings`) | All `6` `.ts` scripts under ephemeral config mirroring `biome.json` formatter & recommended lint rules without `files.includes` | `0` | Passed (`Checked 6 files`, `0` errors, `0` warnings) |
| Strict `tsc --noEmit` | `4` standalone `node:*` scripts (`verify-{cli,electron,formal-surfaces}/scripts/doctor.ts` + `verify-formal-surfaces/scripts/verify.ts`) | `0` | Passed (`0` type errors) |
| `Bun.Transpiler` + `ownerFolderViolations` + machine-path scan | All `6` `.ts` scripts & all `26` authored regular files | `0` | Passed (`0` transpile errors, `0` owner-folder violations, `0` machine-path matches) |
| `--help` smoke test | All `6` skill scripts (`doctor.ts` x3 + `verify.ts` x3) | `0` | Passed (`6/6`) |
| Offline `doctor.ts --offline-authoring` | `verify-cli`: PASS (`--bin-dir` WARN pre-build); `verify-electron`: PASS (`electron@44.9.3` verified, `--bin-dir`/`--dist-dir` WARN pre-build); `verify-formal-surfaces` (`$TLA2TOOLS_JAR`): PASS (`Bun 1.4.4`, OpenJDK `21.0.10`, `$TLA2TOOLS_JAR` SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88` matched, all `5` SURFACES sources PASS, `formal/{client-sync,search-order}/check.ts` WARN pending W1+W2 merge) | `0` | Passed (`3/3`) |
| Symlink, mode & heading-contract checks | `.claude/skills/verify-{cli,electron,formal-surfaces}` relative symlinks resolve to `.agents/skills/verify-*`; `.claude/skills/ui-sdk` preserved untouched; `6` scripts `0755`; `3` `SKILL.md` files carry exact `6` H2 sections; `12` feature recipes carry exact `4` H2 sections | `0` | Passed |

### 4a. Live Verification Receipts (L2 SURFACES Integration)

All evidence directories use repo-relative paths and verified clean temporary scratch cleanup (`port14310Free: true` on live runs):

| Gate / Skill | Scope & Alignment Notes | Exit | Result / Key Metrics |
|---|---|---|---|
| `verify-formal-surfaces` (`doctor.ts` + `verify.ts --model all`) | Post-Batch 2 integrated `surfaces/m8-staging`; evidence in `.scratch/evidence/verify-formal-surfaces-post-batch2/summary.json` | `0` | PASS (`tempCleaned: true`): `client-sync` (`10,655 ms`, `60,156` generated / `16,974` distinct / depth `25` / queue `0`, `4/4` mutants); `search-order` (`94,380 ms`, `4/4` clean slices incl. `2,209,335` generated / `277,500` distinct / depth `31` / queue `0`, `8/8` mutants, `1,211,584` matcher checks, `19/19` mapped SHA-256 hashes) |
| `verify-cli` (`doctor.ts` + `verify.ts`) | Live compiled binaries under exclusive `PORT 14310` lease; aligned `.agents/skills/verify-cli/SKILL.md` and `.agents/skills/verify-cli/scripts/verify.ts` to place `$SCRATCH/t.db`, close `launch.close()` synchronously after spawning owned CLI groups, and stop detached on-demand session servers via `databaseHolders(dbPath)` + `stopSessionServers`; evidence in `.scratch/evidence/verify-cli-m8/summary.json` | `0` | PASS (`status: "pass"`, `serverPort: 58899`, `stepsExecuted: 11`, `scratchCleaned: true`, `port14310Free: true`) |
| `verify-electron` (`light` / `wide`) | Live compiled binaries + `apps/electron/dist` under exclusive `PORT 14310` lease; aligned `.agents/skills/verify-electron/scripts/verify.ts` and `.agents/skills/verify-electron/SKILL.md` (`BrowserWindow.prototype.focus` no-op in harness preload, initial `1100x750` viewport, `.shell-actions` selector scope, `Parsed task preview` wait, direct `All tasks` wait on single-profile auto-select, explicit CDP `Emulation.setEmulatedMedia` + Settings radio `Light appearance`/`Dark appearance`, and `overflow.theme === opts.appearance` assertion); evidence in `.scratch/evidence/verify-electron-m8-light-wide-r2/summary.json` | `0` | PASS (`status: "pass"`, `serverPort: 59426`, `theme: "light"`, `layout: "full"`, `scratchCleaned: true`, `port14310Free: true`, `keychain.json` `verdict: "clean"` with `matchCount: 0`, `electron-wide-light.png` `139,514` B, `telemetry.json` `63,461` B, `ax-tree.json` `15,635` B) |
| `verify-electron` (`dark` / `compact`) | Same live harness under exclusive `PORT 14310` lease; evidence in `.scratch/evidence/verify-electron-m8-dark-compact/summary.json` | `0` | PASS (`status: "pass"`, `serverPort: 59044`, `scratchCleaned: true`, `port14310Free: true`, `keychain.json` `verdict: "clean"` with `matchCount: 0`, `electron-compact-dark.png` `89,835` B, `telemetry.json` `68,182` B, `ax-tree.json` `7,468` B) |
| Fresh Claude skill discovery | Separate `claude -p --output-format stream-json --verbose --no-session-persistence --tools Skill --max-turns 1` session inside checkout | `0` | PASS (`SKILLS: ["verify-cli", "verify-electron", "verify-formal-surfaces"]`) |

---

## 5. Exact Ready-to-Run L2 Post-Merge Commands (`PORT 14310` Lease)

After merging W1 + W2 + W4 onto `line/surfaces` (with workspace `pnpm install --offline` and `pnpm compile && pnpm --filter @todo/electron build` completed):

1. **Formal offline proof (no lease needed):**
   ```sh
   TLA2TOOLS_JAR="<path-to-tla2tools-1.7.4.jar>" bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts
   TLA2TOOLS_JAR="<path-to-tla2tools-1.7.4.jar>" bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts
   ```
2. **CLI + Electron live proofs (under exclusive `PORT 14310` lease):**
   ```sh
   bun --no-install .agents/skills/verify-cli/scripts/doctor.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin"
   bun --no-install .agents/skills/verify-cli/scripts/verify.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin"
   bun --no-install .agents/skills/verify-electron/scripts/doctor.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist"
   bun --no-install .agents/skills/verify-electron/scripts/verify.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist" --appearance light --layout wide
   bun --no-install .agents/skills/verify-electron/scripts/verify.ts --bin-dir "$(git rev-parse --show-toplevel)/.scratch/bin" --dist-dir "$(git rev-parse --show-toplevel)/apps/electron/dist" --appearance dark --layout compact
   ```
3. **Fresh Claude discovery verification (separate fresh Claude session inside checkout):**
   Verify `verify-cli`, `verify-electron`, and `verify-formal-surfaces` appear in Claude's discovered project skills list via `.claude/skills/verify-*` symlinks.

---

## 6. Proof Levels (STANDING-ORDERS §8)

- **`looks right in a capture`:** Live `verify-electron` `light/wide` and `dark/compact` captures completed (`electron-wide-light.png` + `electron-compact-dark.png` with `telemetry.json` and `ax-tree.json`); focused `UI REVIEWER` visual gate pending across the full M8 Electron surface matrix.
- **`logic passes`:** Offline checks (`scripts/check-structure.ts`, `biome check`, `tsc --noEmit`, `--help`, offline `doctor.ts`), offline `verify-formal-surfaces --model all` (`client-sync` + `search-order`, exit `0`), live `verify-cli` (`11/11` steps, exit `0`), and live `verify-electron` (`light/wide` and `dark/compact`, exit `0`, Keychain `verdict: "clean"`).
- **`used for real`:** Fresh Claude project-skill discovery verified (`verify-cli`, `verify-electron`, `verify-formal-surfaces`) and live sandboxed CLI/server/Electron end-to-end drives executed against compiled binaries in isolated scratch homes; the owner's dedicated macOS test-account `M8-5` hands-on pass remains owner-run.
