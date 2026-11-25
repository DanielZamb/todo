# M7-1 Track 3 (147 Electron `parity` Rows) & M5-8 Wave 1 Oracle Sweep Runbook

**Branch:** `surfaces/wave6-m71-track3-electron-and-m58`  
**Base commit:** `f5461cb68e5614d362c77e07fdf5cf0838cf0ddc`  
**Status:** Rebased onto `f5461cb68` (`origin/main`) and port-free verified (`check-structure`, `pnpm typecheck`, `biome check`, `vitest`). Live port `14310` & Electron runs remain coordinator-owned.

---

## 1. Track 3 Ledger Totals (`harness/ledger/data/electron.tsv` @ `f5461cb68`)

| Category | Count | Details |
| --- | ---: | --- |
| Total `electron` rows in `electron.tsv` | **155** | Full Electron capability inventory |
| `approved-difference` rows | **6** | `electron.native.{cursor-persistence, menu-settings, notification-show, tray}`, `electron.search.debounce`, `electron.series.rule-conflict` |
| `parity` already `green-rewrite` in `evidence.json` | **2** | `electron.editor.conflict`, `electron.editor.merge` |
| **Non-green `parity` rows (Track 3 scope)** | **147** | `155 - 6 - 2 = 147`, 100% partitioned into Buckets A / B / C below |

### Bucket Summary

| Bucket | Rows | Arm Status on `f5461cb68` | Coverage Owner / Artifact |
| --- | ---: | --- | --- |
| **A** (`already-exercised`) | **63** | `11` paired c15+rewrite (`M7-8`); `52` rewrite-only (`1` `M4-8`, `51` `M6-9` Wave 2 + `P2-c2a76fe3`) | `candidate/journeys.ts`, `rewrite-task-history.ts`, `m6-9/run.ts`, `diagnostics-window.test.ts`, `M7-2` |
| **B** (`programmatic batched`) | **64** | `64` rewrite-only batched scenarios (`6` cohesive batches) | `harness/scripts/electron/m7-1-track3/{partition,scenarios,evidence,run}.ts` |
| **C** (`macOS-native / M8-5 / escalation`) | **20** | `20` `m85-source-reference` (`11` programmatic+M8-5, `9` M8-5 hands-on) | Main-process tests / M6-9 + M8-5 owner test account |
| **Total Non-Green `parity`** | **147** | `11` paired, `116` rewrite-only, `20` `m85-source-reference` | **0** missing, **0** duplicates, **0** extra |

---

## 2. Complete `147`-Row Partition

### 2.1 Bucket A — Existing Runners (`63` rows)

- **A1 — `M7-8` Paired c15+Rewrite (`11` rows, `paired-c15-and-rewrite`):**
  `electron.search.{clear, obsolete-publication, text}`, `electron.list.{complete, reopen}`, `electron.editor.{reopen, recurrence-create, recurrence-edit, recurrence-skip}`, `electron.dependency.{initial-selection, picker}`. (`M7-2` 16-check suite cross-checks core Electron paths alongside these journeys.)
- **A2 — `M4-8` Rewrite-Only (`1` row, `rewrite-only`):**
  `electron.editor.history` (`harness/scripts/electron/rewrite-task-history.ts`, `harness/scenarios/m48-electron-task-history.json`).
- **A3 — `M6-9` Wave 2 + `P2-c2a76fe3` Rewrite-Only (`51` rows, `rewrite-only`):**
  - `attachments` (`8`): `batch`, `files`, `jira`, `label`, `link`, `navigation`, `paste-image`, `remove`
  - `batch` (`2`): `edit`, `edit-reload`
  - `dependency` (`1`): `delete`
  - `discovery` (`5`): `copy-show`, `directory`, `lookup`, `not-found-recovery`, `retry-dismiss`
  - `editor` (`4`): `copy`, `move`, `revert`, `transfer-result`
  - `import` (`6`): `apply`, `choose`, `close-missing`, `preview`, `refusal-recovery`, `report-keyboard`
  - `list` (`1`): `row-actions`
  - `profiles` (`6`): `delete-disabled`, `delete-empty`, `delete-with-tasks`, `external-deletion`, `menu`, `switch`
  - `snapshots` (`4`): `create`, `list`, `preview`, `restore`
  - `diagnostics` (`14`): `activity`, `auth`, `clients`, `errors`, `latency`, `live-pause`, `operations`, `profile`, `profiles`, `refresh-backoff`, `scheduler`, `sessions`, `storage`, `window`

### 2.2 Bucket B — Track 3 Programmatic Batched Scenarios (`64` rows, `6` batches)

| Batch Id | Rows | Covered Ledger Capabilities (`row.id`) |
| --- | ---: | --- |
| `m71-t3-signin-and-window` | 13 | `electron.signin.{compatibility, compatibility-check-again, credential-epoch, failures, form, restore-ui, signout}`, `electron.window.{appearance, compact, compact-editor, compact-nav, mode-persistence, preload-boundary}` |
| `m71-t3-quick-add-and-list` | 15 | `electron.quick-add.{add-edit, create, initial-dependencies, open, parse-preview, refusal, retain-draft}`, `electron.list.{empty, planning-views, priority-groups, projects, row-metadata, scroll-whole-rows, select-editor, task-id-copy}` |
| `m71-t3-filters-and-search` | 9 | `electron.filters.{advanced, date-calendar, inbox-status, project-tag, ready-blocked, retained-on-failure}`, `electron.search.{failure, focus-shortcut, prefix}` |
| `m71-t3-editor-fields` | 10 | `electron.editor.{cancel, close, conflict-projection, date-picker, details, energy-estimate, priority, project, tags, title-description}` |
| `m71-t3-dependencies-graph-drag` | 12 | `electron.dependency.{batch, drag, drag-alternatives, follow-up, graph-diagram, graph-list, graph-mermaid, graph-search, metadata, picker-refresh, picker-shortcut, refusals}` |
| `m71-t3-live-sse-sync` | 5 | `electron.live.{external-write, manual-reconnect, offline-reconnect, reconnect-id, restore-boundary}` |

### 2.3 Bucket C — `electron.native.*` Parity Audit (`20` rows)

- **Programmatic + M8-5 Hands-On (`11` rows):**
  `electron.native.{attachment-open, clipboard-copy, clipboard-paste, file-chooser, menu-diagnostics, navigation-guard, notification-click, notification-failure, notification-restore, safe-storage, snapshot-reveal}`
- **M8-5 Hands-On Stock-Main Only (`9` rows):**
  `electron.native.{menu-compact, menu-edit, menu-quick-add, menu-show, menu-theme, menu-view, menu-window, session-draft-persistence, window-lifecycle}`

---

## 3. Concrete L3 Escalation Candidates (`TRACK3_L3_ESCALATIONS`)

| Escalation | Rows | Concrete Tension / Decision Needed |
| --- | --- | --- |
| `L3-ESC-01` | All `20` `electron.native.*` parity rows | `policy = parity` requires `candidate.scenario === row.scenario` + `kind: "differential"` under `inventory.ts:116-120`, while RW-2 `expect` specifies `d9a9ef9a` source reference + M8-5 hands-on verification (verification host strips stock menus/`safeStorage`). Decide whether M8-5 source-reference citations satisfy `candidate` or stock-main rows move to `approved-difference`. |
| `L3-ESC-02` | `electron.native.attachment-open` | RW-2 row 2 embeds an owner-approved addition absent in `d9a9ef9a`: `.md`/`.MD` attachments open in Obsidian (`md.obsidian`) when installed. Recommend reclassifying to `approved-difference` (matching `tray` and `notification-show`). |
| `L3-ESC-03` | `electron.native.menu-{compact, edit, quick-add, show, theme, view, window}` | `P2-c2a76fe3` wired `Window > Diagnostics` (`Cmd/Ctrl+Shift+D`) in `app-menu.ts`; `electron.diagnostics.live-pause` uses `Cmd/Ctrl+Shift+L` in Diagnostics while `menu-theme` cites `Cmd/Ctrl+Shift+L` for appearance toggle in main. Clarify shortcut scoping and pre-M8-5 menu bar completeness. |
| `L3-ESC-04` | `electron.native.session-draft-persistence` | RW-2 moved stock `state.json` cursor persistence (`cursor-persistence`) to `approved-difference`; confirm whether Quick add draft restart persistence stays `parity` or becomes `approved-difference`. |
| `L3-ESC-05` | `electron.search.clear`, `electron.list.empty` | `apps/electron/src/search/task-search.tsx:376-388` already clears Search on `Escape` on `main`. Rendering both the toolbar `Clear search` button and the `EmptyState` `Clear search` CTA on zero search results matches `electron.list.empty` & `task-spotlight.test.tsx:183`; drivers should use scoped/indexed selection (or selective fixtures) rather than mutating `apps/electron/src/` (policy remains `parity`). |

---

## 4. `track3-evidence.json` Emitter Contract

`harness/scripts/electron/m7-1-track3/evidence.ts` emits sorted `electron.*`-keyed evidence fragments matching `harness/ledger/evidence.json` formatting and `merge-evidence.ts`:
- Enforces `electron.*` namespace, `policy === "parity"`, non-empty citations, and `withEvidence(row, entry)` (`inventory.ts:112-121`).
- Holds rewrite-only receipts in `pendingCandidateRows` instead of emitting invalid `rewrite`-only differential JSON; paired `candidateCitation` + `rewriteCitation` emit full `{ candidate, rewrite: { kind: "differential", result: "green" } }`.

---

## 5. Verified `M5-8` Wave 1 Oracle Sweep Runbook (`f5461cb68`)

Audited `harness/scripts/position-batch.ts`, `harness/scripts/m63-oracle.ts`, `harness/src/position-runners.ts`, `harness/src/position-scenarios.ts`, `harness/src/position-recipes.ts`, and `harness/scenarios/http-m53-quick-add.json` (unchanged between `62d14683` and `f5461cb68`).

**Prerequisites before running on the next `PORT 14310` lease:**
- Hold an exclusive `14310` lease and confirm `lsof -i :14310` is empty.
- Ensure `<OUT>` parent exists and each target subdir (`<OUT>/batch-dry`, `<OUT>/batch-w1`, `<OUT>/batch-all`, `<OUT>/http-m53`) **does NOT exist** beforehand (`position-batch.ts` creates `<folder>` `0o700` and refuses existing dirs; `m63-oracle.ts` uses `flag: "wx"`).
- Note on `m56-pair`: avoid running right across local midnight (23:59 -> 00:00) because `ranInPlanningDay` checks UTC/local planning day rollovers.

### 5.1 Ready-to-Run Sweep Commands

```bash
# 1. Dry-run check across all 24 position-comparing Scenarios (verifies runner wiring without launching):
bun harness/scripts/position-batch.ts <C15_BIN> <RW_BIN> <RECEIPT> <OUT>/batch-dry --dry --allow-missing

# 2. Wave 1 wired 5-Scenario Oracle sweep (m52, cli-m53, http-m54, cli-m54, cli-m56):
bun harness/scripts/position-batch.ts <C15_BIN> <RW_BIN> <RECEIPT> <OUT>/batch-w1 \
  --only m52-cli-legacy-search,cli-m53-quick-add,http-m54-series-occurrences,cli-m54-set-recurrence,cli-m56-review-export-obsidian

# 3. Full 22/24 wired position-batch sweep (skips m51 & m55 which have kind:"none" in position-runners.ts):
bun harness/scripts/position-batch.ts <C15_BIN> <RW_BIN> <RECEIPT> <OUT>/batch-all --allow-missing
```

### 5.2 Blocker Discovered for `http-m53-quick-add` via `m63-oracle.ts`

Running `bun harness/scripts/m63-oracle.ts <C15_BIN> <RW_BIN> <RECEIPT> <REPO>/harness/scenarios/http-m53-quick-add.json <OUT>/http-m53` **will fail on step 1 (`list-before`) on `f5461cb68`** due to a credential/profile mismatch:
- `harness/scenarios/http-m53-quick-add.json` requests `/profiles/default/tasks` and `/profiles/default/quick-add/parse` with bearer alias `"m53-reader"`.
- `harness/scripts/m63-oracle.ts` initializes profile `"m63-a"` (`provisionM63` only issues token aliases `["writer", "reader", "other", "unscoped"]`), so `m63-driver.ts` throws `Unknown credential alias "m53-reader"`.

**Exact Remediation (small out-of-fence addition to `harness/src/position-recipes.ts` before running `http-m53-quick-add`):**
Register `"http-m53-quick-add"` in `recipes` (`harness/src/position-recipes.ts`) with:
- `profile: "default"`
- `tokens: [reader("m53-reader", "m53-reader", "default")]`
- `session: "none"`
Then execute via `recipe-oracle.ts` instead of `m63-oracle.ts`:
```bash
bun harness/scripts/recipe-oracle.ts <C15_BIN> <RW_BIN> <RECEIPT> <REPO>/harness/scenarios/http-m53-quick-add.json <OUT>/http-m53
```

---

## 6. Observed Port-Free Verification (`surfaces/wave6-m71-track3-electron-and-m58`)

- `pnpm exec biome check harness/scripts/electron/m7-1-track3 harness/test/m71-track3-electron.test.ts` — passed (`5` files checked, `0` errors)
- `bun scripts/check-structure.ts` — passed (`9 workspaces, harness, 3014 tracked files`)
- `pnpm typecheck` (`pnpm -r typecheck && tsc --noEmit -p tsconfig.scripts.json`) — passed (`0` errors)
- `pnpm --filter @todo/harness test:port-free test/m71-track3-electron.test.ts test/port-free-membership.test.ts test/ledger.test.ts test/surface-coverage.test.ts` — passed (`4/4` files, `28/28` tests, including `m71-track3-electron.test.ts` `5/5`, `port-free-membership.test.ts` `3/3`, `ledger.test.ts` `14/14`, `surface-coverage.test.ts` `6/6`; note harness suites require Bun's `--bun` runtime per `harness/package.json` because `scenario-runner.ts` reaches `bun:sqlite` via `audit-steps.ts`)
- `bun harness/scripts/electron/m7-1-track3/run.ts --audit` — exited `0` (`nonGreenParityRows: 147`, `classifiedRows: 147`, `missing: []`, `extra: []`, `duplicateIds: []`)
