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

- **`looks right in a capture`:** Not run in this lease-free authoring pass; deferred to L2 live `verify-electron` visual capture pass under an exclusive `PORT 14310` lease.
- **`logic passes`:** Offline static and doctor checks passed on this branch (`scripts/check-structure.ts`, Biome strict + repo-config, `tsc --noEmit`, `Bun.Transpiler` + `owner-folder-rule`, `--help` `6/6`, offline `doctor.ts --offline-authoring` `3/3`). Live `verify.ts` execution deferred to L2 post-merge gate.
- **`used for real`:** Deferred to L2 post-merge live runs (`verify-formal-surfaces`, `verify-cli`, `verify-electron` under `PORT 14310` lease + fresh Claude project-skill discovery) and the owner's dedicated macOS test-account `M8-5` hands-on pass.
