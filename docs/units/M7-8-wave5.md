# M7-8 Wave 5: Candidate 15 Electron Driver Extension

**Branch:** `surfaces/wave5-m78-candidate-driver`  
**Base commit:** `09369754d4355054aa864a74f1d48efdf616a891`  
**Status:** Authored lease-free inside the allowed file fence; unit tests authored and static formatting verified; Vitest, typecheck, and live Candidate 15 / Rewrite parity verification are pending L2 SURFACES `TEST/VERIFY GO`.

---

## 1. Post-`09369754` Drift Audit & Out-of-Fence Renderer Findings

Audited `harness/scripts/electron/candidate/journeys.ts`, `journey-client.ts`, `projection.ts`, and `compare.ts` against post-UI-Repair-Wave `apps/electron/src/` on `09369754`:

| Journey / Surface | Post-`09369754` Audit Result | Disposition |
| --- | --- | --- |
| `complete` (Check #4) | `apps/electron/src/tasks/task-row.tsx` now renders `<button class="task-check" aria-label="Complete \| Reopen <title>">` directly on Task rows, matching candidate 15. | Unified `completeSteps()` to drive row buttons `Complete <title>` / `Reopen <title>` on both arms. |
| `search` (Check #1) | **Out-of-fence rewrite finding:** When a query returns 0 tasks (`apps/electron/src/search/task-search.tsx:403` and `:491`), the toolbar `Clear search` button and `EmptyState` CTA `Clear search` both appear with `role="button"` and `name="Clear search"`, triggering strict ambiguity in `electronDriver`. | `searchSegments` seeds two Tasks (`Inspect the scratch fixture` and `Keep ordinary rows visible`) and filters selectively on `Inspect the scratch`, proving ordinary rows vanish and return while keeping `Clear search` unambiguous (`1` match). Flagged for L2 SURFACES. |
| `search-escape` (Check #2) | **Out-of-fence rewrite finding:** `apps/electron/src/search/task-search.tsx` does not bind `Escape` on `Search tasks` to clear the search draft (`chip-editor.tsx` only cancels chip edits). | `searchEscapeSegments` exercises `{ kind: "press", key: "Escape", role: "textbox", name: "Search tasks" }` directly and checks ordinary row restoration cleanly without skipping. Flagged for L2 SURFACES. |
| `conflict`, `conflict-series`, `dependency`, `series-*` | All checked labels (`Review conflict`, `Resolve task conflict`, `Back to the Task`, `Your change`, `Save resolution`, `Recurrence`, `Add dependency`, `Depends on` / `Blocks` radios, `Create Series`, `Save Series`, `Skip Occurrence`, `.task-version`, `.task-id-record code`) remain exact on `09369754`. | Retained intact. |

---

## 2. Driver Primitives Added (`harness/src/electron/driver.ts` + `window-adapter.ts`)

Because `harness/src/electron/chromium.ts` is outside the Wave 5 file fence, `harness/src/electron/driver.ts` extends the generic `ElectronWindow` contract and Scenario input schema (preserving `onExcessProperty: "error"`), while `harness/scripts/electron/candidate/window-adapter.ts` wraps `chromiumWindow()` with CDP adapters for the candidate runner:

- **`spinbutton` (`fill` and `read`):** `electronDriver` accepts `spinbutton` alongside `textbox` and `searchbox` for `fill` and `readText` fallback (`Day of month` numeric input).
- **`select` (`combobox` / `listbox`):** New Scenario step `{ kind: "select", role, name, value }`; `selectControlOption` resolves the node via `DOM.resolveNode`, sets `HTMLSelectElement.value` via native prototype setter, and dispatches `input` + `change` events.
- **`press` (`key`, optional `role` + `name`):** New Scenario step `{ kind: "press", key, role?, name? }`; focuses the target node when provided and dispatches CDP `keyDown` / `keyUp` events (`Escape` keyCode `27`, `Enter` `13`, navigation keys).
- **`gridcell` (`click`):** Already supported by role/name `click`; verified against `@ui-sdk/core` `CalendarDay` `aria-label` format (`"Monday, December 14, 2026"`).
- **DOM Helpers (`readTaskGroups`):** `window-adapter.ts` + `run-segments.ts` add `groupCheck`, `alertCheck`, and `searchFence` segments.

---

## 3. All 6 Open `M7-8` Checks & 6 `M5-7` Series Driver Rows Covered

| Coverage Item | Journey / Primitive | Seed / Arms | Verification Literal (`compare.ts` / Segments) |
| --- | --- | --- | --- |
| Check #1: Restore ordinary rows after clearing Search | `search` | Both (`fixture` + `sibling`) | `searchSegments`: verifies both rows -> selective query hides sibling -> `Clear search` restores both. |
| Check #2: Clear Search with `Escape` | `search-escape` | Both (`fixture` + `sibling`) | `searchEscapeSegments`: `{ kind: "press", key: "Escape", role: "textbox", name: "Search tasks" }` -> `Clear search` absent + both rows restored. |
| Check #3: Fence obsolete in-flight Search result | `search-fence` | Both (`alpha` + `beta`) | `searchFenceSegments`: rapid transition `staleQuery` -> `nextQuery` (`"Beta ordinary"` then `""`) + settle check ensuring stale publication cannot win. |
| Check #4: List row `Complete` and `Reopen` on both builds | `complete` | Both (`fixture`) | `rowCompleteSteps`: clicks row `Complete <title>` -> `Reopen <title>` -> `Complete <title>`; Store v3 `TaskReopened`. |
| Check #5: Blocked completion refusal & row grouping | `blocked-complete` | Both (`blocker` P1 + `dependent` P2 `--depends-on {blocker}`) | `blockedCompleteSegments`: `groupCheck` (`P1`, `P2` + `data-blocked`) -> `Click Complete` refused (`alertCheck`: `Finish or cancel these Dependencies first`) -> complete blocker -> unblocked `groupCheck` -> complete dependent -> Store `TaskAttemptRejected 1>none rejected`. |
| Check #6: Reopen a cancelled Task through editor | `reopen-cancelled` | Both (`cancelled` + CLI `cancel`) | `reopenCancelledSegments`: opens cancelled row -> `Task actions` -> `Reopen task` -> `Complete task`; Store `TaskCancelled 1>2 committed` -> `TaskReopened 2>3 committed`. |
| Series Row 1 & Row 2 (`Repeat` select/radio + `Day of month` spinbutton) | `series-monthly-date` | Both | `seriesControlSteps`: `select` (`c15`) / `radio` (`rewrite`) `"Monthly by date"` + `fill` `spinbutton` `"Day of month"` `"15"` -> `FREQ=MONTHLY;BYMONTHDAY=15`. |
| Series Row 1 & Row 3 (`Repeat` + `Position in month` & `Day of week` selects) | `series-monthly-position` | Both | `seriesControlSteps`: `select` `combobox` `"Position in month"` `"2"` + `"Day of week"` `"WE"` -> `FREQ=MONTHLY;BYDAY=2WE`. |
| Series Row 4 (`Start date` calendar `gridcell` vs `button`) | `series-start-date` | Both | `seriesControlSteps`: `"Monday, December 14, 2026"` (`gridcell`, rewrite) vs `"14"` (`button`, c15) -> `occurrence: "2026-12-14"`. |
| Series Row 5 (Weekday toggles) | `series-save` | Both | Already implemented per side (`checkbox` `"Tue"` vs `button` `"Tue"`). |
| Series Row 6 (`Depends on -> Add...`) | `series-initial-dependency` | Rewrite-only (newly enabled on `09369754`) | `seriesControlSteps`: `Add initial dependency` -> toggle `Finish prerequisite blocker` -> `Create Series` -> `FREQ=DAILY` with `depends_on`. |

---

## 4. Verification Ledger (Pre-`TEST/VERIFY GO` Lease-Free State)

- Edited & added files remain strictly inside the allowed fence (`harness/src/electron/driver.ts`, `harness/scripts/electron/candidate/**`, `harness/test/electron-driver*.test.ts`, `harness/test/candidate-*.test.ts`, `docs/units/M7-8-wave5.md`).
- Single-file `biome check --write` applied cleanly; every production `.ts` file verified `< 600` lines (`supervisor.ts` slimmed from `607` lines to `< 470` lines by extracting `arm-store.ts`).
- Vitest (`harness/test/electron-driver*.test.ts`, `harness/test/candidate-*.test.ts`), `pnpm check`, and live parity runs intentionally deferred until L2 SURFACES issues `TEST/VERIFY GO` (port `14310` kept untouched).
