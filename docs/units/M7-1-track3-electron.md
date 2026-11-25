# M7-1 Track 3 (146 Electron `parity` Rows) & M5-8 Wave 1 Oracle Sweep Runbook

**Branch:** `surfaces/wave6-l3-batch1-ledger-and-m85`  
**Base commit:** `07fdff010a4c68a8e638c277940b2a5c27ad0d8a` (with `decision:L3-2026-11-25-surfaces-wave6-esc-batch1` & `decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema`)  
**Status:** Updated cleanly and port-free verified (`source-audit`, `track1-evidence-builder`, `merge-evidence --dry-run`, `check-structure`, `pnpm --filter @todo/harness typecheck`, `biome check`, `test:port-free`). Live port `14310` & Electron runs remain coordinator-owned. (Alongside Track 1 moving to **`181/184`** verified + `3` deferred to Wave 7 `107ff633` and Track 2 to **`1,077`** CLI parity rows.)

---

## 1. Track 3 Ledger Totals (`harness/ledger/data/electron.tsv`)

| Category | Count | Details |
| --- | ---: | --- |
| Total `electron` rows in `electron.tsv` | **155** | Full Electron capability inventory |
| `approved-difference` rows | **7** | `electron.native.{attachment-open, cursor-persistence, menu-settings, notification-show, tray}`, `electron.search.debounce`, `electron.series.rule-conflict` |
| `parity` already `green-rewrite` in `evidence.json` | **2** | `electron.editor.conflict`, `electron.editor.merge` |
| **Non-green `parity` rows (Track 3 scope)** | **146** | `155 - 7 - 2 = 146`, 100% partitioned into Buckets A / B / C below |

### Bucket Summary

| Bucket | Rows | Arm Status | Coverage Owner / Artifact |
| --- | ---: | --- | --- |
| **A** (`already-exercised`) | **63** | `11` paired c15+rewrite (`M7-8`); `52` rewrite-only (`1` `M4-8`, `51` `M6-9` Wave 2 + `P2-c2a76fe3`) | `candidate/journeys.ts`, `rewrite-task-history.ts`, `m6-9/run.ts`, `diagnostics-window.test.ts`, `M7-2` |
| **B** (`programmatic batched`) | **64** | `64` rewrite-only batched scenarios (`6` cohesive batches) | `harness/scripts/electron/m7-1-track3/{partition,scenarios,evidence,run}.ts` |
| **C** (`macOS-native / M8-5 / Wave 7`) | **19** | `19` `m85-source-reference` (`8/19` verified green in `bucket-c-evidence.json`; `11/19` held open — `4` partial code+test gaps + `7` unimplemented Wave 7 `107ff633`) | `bucket-c-evidence.json`, `docs/units/M8-5-checklist.md`, Wave 7 `107ff633` |
| **Total Non-Green `parity`** | **146** | `11` paired, `116` rewrite-only, `19` `m85-source-reference` | **0** missing, **0** duplicates, **0** extra |

---

## 2. Complete `146`-Row Partition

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

### 2.3 Bucket C — `electron.native.*` Parity Audit (`19` Rows = `12` Implemented Native + `7` Wave 7 `107ff633` Open)

Per `decision:L3-2026-11-25-surfaces-wave6-esc-batch1`, `electron.native.attachment-open` moved to Track 1 (`approved-difference`), and the remaining `19` Bucket C rows split cleanly:

#### Implemented Native `parity` Rows Audited Honestly (`12` Rows: `8` Verified / `4` Held Partial Code+Test)

| Capability ID | Status (`bucket-c-evidence.json`) | Exact Audit Findings |
| --- | --- | --- |
| `electron.native.menu-diagnostics` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/{app-menu,diagnostics-window}.ts`; verified by `apps/electron/test/diagnostics-window.test.ts` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.menu-edit` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/app-menu.ts:41` (`{ role: "editMenu" }`); verified by `apps/electron/test/diagnostics-window.test.ts` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.menu-window` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/app-menu.ts:28-32,43-47` (`windowMenu`, `minimize`, `zoom`, `front`); verified by `apps/electron/test/diagnostics-window.test.ts` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.navigation-guard` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/{browser-policy,asset-policy,ipc}.ts`; verified by `apps/electron/test/desktop.test.ts` (`installBrowserPolicy` test) + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.notification-click` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/{notifications,main,ipc}.ts`; verified by `apps/electron/test/desktop-notifications.test.ts` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.notification-failure` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/notifications.ts`; verified by `apps/electron/test/desktop-notifications.test.ts` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.notification-restore` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/notifications.ts`; verified by `apps/electron/test/desktop-notifications.test.ts` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.snapshot-reveal` | **Verified (`8/19` Bucket C)** | `apps/electron/desktop/{desktop-shell-paths,ipc}.ts`; verified by `apps/electron/test/desktop-shell-paths.test.ts` + `docs/units/M6-9.md` + M8-5 (`docs/units/M8-5-checklist.md`) |
| `electron.native.clipboard-copy` | Held (`partial-code-and-test` gap) | `ipc.ts:468-470` / `task-id.tsx` do not reject control chars or Task ids >128 UTF-16 units; `0` unit tests for `copyText` IPC or Mermaid/Task-id clipboard copy |
| `electron.native.clipboard-paste` | Held (`partial-code-and-test` gap) | No desktop-main clipboard image IPC or explicit `onPaste` handler + passing unit test for image bytes/MIME handoff |
| `electron.native.file-chooser` | Held (`partial-code-and-test` gap) | No `dialog.showOpenDialog` multi-file IPC (`FileInput` in `attachment-compose.tsx:228` is `maxFiles=1`); `0` unit tests covering multi-file selection + cancel -> empty list |
| `electron.native.safe-storage` | Held (`partial-code-and-test` gap) | `credentials.ts` + `desktop.test.ts` cover availability/0o600/clear, but `decryptString` (`credentials.ts:58`) lacks corrupt-ciphertext restart recovery & unit test |

#### Held Unimplemented for Wave 7 Task `107ff633` (`7` Rows — `11/19` Total Bucket C Deferred Pending Wave 7 / L3 Batch #3)

- `electron.native.{menu-compact, menu-quick-add, menu-show, menu-theme, menu-view, session-draft-persistence, window-lifecycle}` (`bucketCDisposition: "wave7-107ff633-open"`).

---

## 3. L3 Escalation Rulings & Remaining Items (`TRACK3_L3_ESCALATIONS`)

| Escalation | Rows | Status / Decision Needed |
| --- | --- | --- |
| `L3-ESC-01` | All `19` Bucket C rows | **Ruled (`decision:L3-2026-11-25-surfaces-wave6-esc-batch1`):** `12` implemented native rows eligible for M7-1 closure via RW-2 `d9a9ef9a` source anchor in `candidate` + passing rewrite desktop-main test (`8/19` emitted in `bucket-c-evidence.json`, `4` held as partial code+test gaps awaiting Wave 7 / L3 Batch #3 confirmation); `7` held for Wave 7 Task `107ff633`. Real-OS verification tracked in `docs/units/M8-5-checklist.md`. |
| `L3-ESC-02` | `electron.native.attachment-open` | **RESOLVED (`decision:L3-2026-11-25-surfaces-wave6-esc-batch1`):** Reclassified to `approved-difference` in `harness/ledger/data/electron.tsv:95` and moved to Track 1 (`track1-evidence.json` + M8-5 real-Obsidian check in `docs/units/M8-5-checklist.md`). |
| `L3-ESC-03` | `electron.native.menu-{compact, quick-add, show, theme, view}` | **Deferred to Wave 7 `107ff633`:** `menu-edit` & `menu-window` implemented and verified in `app-menu.ts` / `diagnostics-window.test.ts`; remaining `5` stock macOS menu items and main vs Diagnostics `Cmd+Shift+L` scoping tracked in `107ff633` and `docs/units/M8-5-checklist.md`. |
| `L3-ESC-04` | `electron.native.session-draft-persistence` | **Deferred to Wave 7 `107ff633`:** Stays `parity` (`state.json` per-Profile draft persistence on restart) under Wave 7 Task `107ff633` and `docs/units/M8-5-checklist.md`. |
| `L3-ESC-05` | `electron.search.clear`, `electron.list.empty` | **Unchanged:** `apps/electron/src/search/task-search.tsx:376-388` already clears Search on `Escape` on `main`. Dual `Clear search` CTA on zero search results matches `electron.list.empty` & `task-spotlight.test.tsx:183`; drivers should use scoped/indexed selection (or selective fixtures) rather than mutating `apps/electron/src/` (policy remains `parity`). |

---

## 4. `track3-evidence.json` & `bucket-c-evidence.json` Emitter Contract

`harness/scripts/electron/m7-1-track3/evidence.ts` emits sorted `electron.*`-keyed evidence fragments matching `harness/ledger/evidence.json` formatting and `merge-evidence.ts`:
- Enforces `electron.*` namespace, `policy === "parity"`, non-empty citations, and `withEvidence(row, entry)` (`inventory.ts:112-121`).
- Holds rewrite-only receipts in `pendingCandidateRows` instead of emitting invalid `rewrite`-only differential JSON; paired `candidateCitation` + `rewriteCitation` emit full `{ candidate, rewrite: { kind: "differential", result: "green" } }`.
- `buildBucketCEvidenceFragment()` emits `harness/scripts/electron/m7-1-track3/bucket-c-evidence.json` (`8` verified native rows only, deriving `d9a9ef9a:<row.source>` directly from `electron.tsv`, leaving the `4` partial code+test gaps cleanly in `BUCKET_C_LACKING_TEST_GAPS`).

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

## 6. Observed Port-Free Verification (`surfaces/wave6-l3-batch1-ledger-and-m85`)

- `bun harness/ledger/source-audit.ts --check` — exited `0` (clean pin, `0` missing/extra/altered/duplicate rows or bad anchors)
- `bun harness/scripts/m7-1/track1-evidence-builder.ts --check` — exited `0` (`totalTrack1: 184`, `verifiedCount: 181`, `blockedIds: 3`, `mergedGreenRewriteCount: 416`)
- `bun harness/scripts/m7-1/merge-evidence.ts --dry-run harness/scripts/m7-1/track1-evidence.json harness/scripts/electron/m7-1-track3/bucket-c-evidence.json` — exited `0` (`addedCount: 183`, `updatedCount: 6`, `totalEntries: 466`, `greenRewriteCount: 424`)
- `bun harness/scripts/electron/m7-1-track3/run.ts --audit` — exited `0` (`nonGreenParityRows: 146`, `classifiedRows: 146`, `missing: []`, `extra: []`, `duplicateIds: []`, `bucketCounts: { A: 63, B: 64, C: 19 }`)
- `pnpm --filter @todo/electron test test/desktop.test.ts test/desktop-notifications.test.ts test/desktop-shell-paths.test.ts test/diagnostics-window.test.ts` — passed (`4/4` files)
- `pnpm exec biome check` — passed (`0` errors)
- `bun scripts/check-structure.ts` — passed
- `pnpm --filter @todo/harness typecheck`: passed (`0` errors)
- `pnpm --filter @todo/harness test:port-free test/m71-track3-electron.test.ts test/ledger.test.ts`: passed port-free (off port `14310`)

---

## 7. Wave 6 Live Verification & Ledger Merge Status (`surfaces/wave6-staging` on `f5461cb68`)

- **Bucket A Paired (`10/11` paired `M7-8` / `M5-7` rows closed):** Generated `harness/scripts/electron/m7-1-track3/bucket-a-paired-evidence.json` (`10` genuine c15 + rewrite `differential` entries, `0` pendingCandidateRows, `0` candidateOnlyRows) and merged into `harness/ledger/evidence.json` (`electron.dependency.initial-selection` remains rewrite-only and stays out of `evidence.json`).
- **Bucket C Native (`8/19` closed):** Merged `harness/scripts/electron/m7-1-track3/bucket-c-evidence.json` (`8` verified native rows). Together with `2` prior green parity rows (`electron.editor.{conflict,merge}`), **`20/148` Electron `parity` rows are now `green-rewrite`** (`128` `nonGreenParityRows` open in live ledger).
- **Bucket B Live Packaged Runner (`6/6` batches / `64/64` rewrite-only rows PASSED):** Executed `harness/scripts/electron/m7-1-track3/live.ts` (`34d96f94` + `7ead77cd` fixes) against `f5461cb68` (`949363d6` binaries) into `.scratch/evidence/m71-track3-wave6-r4/track3-live-report.json` (sha256 `38f0f2a848e9622927ab27397e7ea5a6bed3d9b26103ce616a7d8eb3b0500cf5`): `batchesPassed: 6`, `batchesTotal: 6`, `coveredRowCount: 64`, `mode: "rewrite-only"`, `pendingCandidateRows: 64`, `keychainEventCount: 2` (`verdict: "clean"`), `HOME_TODO_ABSENT`, `PORT_14310_FREE`.
- **Honest Non-Green Electron Accounting (`117` live-verified rewrite-only + `11` Bucket C + `3` Track 1 native):**
  - `117` live-verified rewrite-only Electron `parity` rows (`52` `M4-8`/`M6-9` + `1` `electron.dependency.initial-selection` + `64` Bucket B) stay strictly out of `harness/ledger/evidence.json` pending L3 Escalation Batch #4.
  - `14` native rows (`3` Track 1 `approved-difference` + `11` Bucket C `parity` [`4` partial code+test gaps + `7` unimplemented]) are deferred to Wave 7 Task `107ff633` (`decision:L3-2026-11-25-surfaces-wave6-esc-batch1`, `batch3`).
- **Post-Merge Ledger Totals (`harness/ledger/evidence.json`):** **`1,511 / 1,710` `green-rewrite`** (`+1,276` over `235`), `181` `planned`, `18` `c15-exercised`, `199` `open`, with all `210` PLATFORM `http.*`/`sse.*`/`cli.server.*` entries preserved byte-identically vs `f5461cb68`.
