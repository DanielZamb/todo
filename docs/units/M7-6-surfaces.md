# M7-6 SURFACES Structure Audit & Primitive Review (`P2 8b1644c1`)

Audited all SURFACES workspaces across Wave 8 (`origin/main@d15054fc` through `surfaces/wave8-staging`) and executed the approved structural splits, runtime cycle removal, CSS single-concern header update, and mechanical structure rules per `ADR-0001..0026`.

---

## 1. Inventory & Five-Dimension Audit Summary

- **SURFACES post-refactor inventory:** **`385` code files + `47` CSS stylesheets** (`packages/client-core/src`: `40` code; `apps/cli/src`: `75` code; `apps/electron/src`: `239` code + `47` CSS; `apps/electron/desktop`: `31` code), plus `scripts/surfaces-structure-rule.ts` (`348` lines) and `apps/cli/test/surfaces-structure-rule.test.ts` (`214` lines).
- **Grab-bag filenames & cycles:** **`0`** grab-bag filenames (`helpers`, `utils`, `misc`, `common`) across all SURFACES workspaces; **`0`** runtime value import cycles after extracting `apps/cli/src/diagnostics-scope.ts`.
- **Files `> 600` lines (`ADR-0013`):** **`0`** code files `> 600` lines (`task-editor.tsx` split from `678` -> `591` lines). Only `5` single-concern Electron CSS stylesheets exceed `600` lines, and all `5` now carry an explicit line-1 single-concern rationale comment (`attachments.css` `721`, `series-dialog.css` `876`, `batch-edit-panel.css` `622`, `batch-dialogs.css` `792`, `graph-rail.css` `605`).

| Dimension | Finding | Verdict |
| --- | --- | --- |
| 1. One coherent job per file (`ADR-0013` rule 1) | `0` grab-bag filenames across `client-core`, `cli`, and `electron`. Extracted `apps/cli/src/diagnostics-scope.ts` (`184` lines) to break the sole SURFACES runtime import cycle between `diagnostics-commands.ts` and `profiler-commands.ts`. Split `task-editor.tsx` into `task-editor-header.tsx`, `task-editor-sections.tsx`, and `use-task-editor-actions.ts`. | **PASS** |
| 2. Client isolation & write boundary (`ADR-0008`, `ADR-0017`, `ADR-0025`) | `packages/client-core/src/` has `0` UI/Node/desktop imports and `0` bare DOM globals (`window.`, `document.`, `localStorage`, `sessionStorage`), enforced with `"types": []`. `apps/electron/src/` non-test source has `0` Electron/Node/Bun/Store/Sync imports and accesses desktop IPC only via `desktop/bridge.ts` and `desktop/http-host.ts`. `apps/cli/src/` delegates solely through `@todo/client-core` with `0` SQLite/Store/Sync/UI imports. | **PASS** |
| 3. Thin CLI handlers & UI components (`ADR-0013` rule 3) | CLI command modules parse Effect CLI args/flags, call `@todo/client-core` scopes/commands, and format JSON/MD/table output without duplicating domain/server rules. Electron views dispatch intents through `DesktopSession` and keep View Version CAS semantics (`P1-6886134b`). | **PASS** |
| 4. Size inspection (`> 600` lines, `ADR-0013` rule 4) | `0` SURFACES code files exceed `600` lines (`task-editor.tsx` `591`, `workspace.tsx` `586`, `ipc.ts` `595`, `profiler-commands.ts` `533`). All `5` CSS files `> 600` lines represent one cohesive component/panel stylesheet with a line-1 concern header (`graph-rail.css` updated in Wave 8 with zero CSS rule changes). | **PASS** |
| 5. Mechanical structure rules (`ADR-0001`, `0013`, `0017`, `0025`) | Added `scripts/surfaces-structure-rule.ts` enforcing 4 zero-false-positive boundary and acyclicity checks in `scripts/check-structure.ts`; declined tool-enforced line limits per `ADR-0013`. | **PASS** |

---

## 2. SURFACES Primitive Review Matrix (`ADR-0001..0026`)

| ADR | Primitive / Rule | Primary SURFACES Anchor | Status |
| --- | --- | --- | --- |
| `0001` | Effect TS monorepo & pure boundaries | `packages/client-core/tsconfig.json` (`"types": []`), `apps/cli/src/` | **COMPLIANT** |
| `0003` | Single HttpApi contract | `packages/client-core/src/http.ts`, `apps/electron/desktop/http-host.ts` | **COMPLIANT** |
| `0007` | Cursor patch sync | `packages/client-core/src/profile-sync.ts`, `patch-feed` | **COMPLIANT** |
| `0008` | Headless shared `client-core` | `packages/client-core/src/` (`40` code files; enforced by `clientCoreHeadlessRule`) | **COMPLIANT** |
| `0009` | First-class profiler | `apps/cli/src/{diagnostics-scope,diagnostics-commands,profiler-commands}.ts`, `apps/electron/src/shell/interaction.ts` | **COMPLIANT** |
| `0012`, `0024` | ui-sdk renderer & Tailwind tokens | `apps/electron/src/` (`0` CSS rule edits in Wave 8; all 5 `> 600`-line CSS files single-concern) | **COMPLIANT** |
| `0013`, `0014` | Structure rules & post-impl review | `scripts/surfaces-structure-rule.ts`, `docs/units/M7-6-surfaces.md` | **COMPLIANT** |
| `0015`, `0016` | Carried domain rules & field descriptors | `apps/electron/src/tasks/task-editor-fields.ts`, `task-details-values.tsx` | **COMPLIANT** |
| `0017` | CLI delegates through `client-core` | `apps/cli/src/` (`75` code files; enforced by `cliClientCoreRule`) | **COMPLIANT** |
| `0019` | Per-Task Version CAS | `apps/electron/src/tasks/{task-editor,series-controller,dependency-dialog}.*` | **COMPLIANT** |
| `0021`, `0022`, `0023` | Graph, Search, & Filter primitives | `packages/client-core/src/`, `apps/electron/src/{graph,search}/` | **COMPLIANT** |
| `0025`, `0026` | Auth & Electron sandbox isolation | `apps/electron/src/session/connection.ts`, `apps/electron/desktop/` (`rendererSandboxBoundaryRule`) | **COMPLIANT** |

---

## 3. Structural Refactors & Mechanical Rules Added

### Pure Splits, Cycle Removal & Stylesheet Documentation

| Item | Change | Verified Lines | Outcome |
| --- | --- | --- | --- |
| **`task-editor.tsx` split** | Extracted sticky header, conflict portal/dependency builder, and actions hook | `task-editor.tsx` (`591`), `task-editor-header.tsx` (`174`), `task-editor-sections.tsx` (`188`), `use-task-editor-actions.ts` (`433`) | Eliminated `678`-line component monolith; preserved `TaskEditor` / `useTaskEditorActions` hook order (`task-editor-controls.test.tsx`). |
| **`cli` cycle break** | Moved shared Owner diagnostics scope, snapshot reader, and error mapper out of `diagnostics-commands.ts` | `diagnostics-scope.ts` (`184`), `diagnostics-commands.ts` (`240`, re-exports compat types/fns), `profiler-commands.ts` (`533`) | Reduced SURFACES runtime relative import cycles from `1` to `0`. |
| **`graph-rail.css` header** | Prepended single-concern comment at line 1 | `graph-rail.css` (`605`, `+1` comment line, `0` CSS rule edits) | All `5` SURFACES CSS stylesheets `> 600` lines now carry line-1 concern rationales (`ADR-0013`). |

### Mechanical Structure Rules (`scripts/surfaces-structure-rule.ts`, `348` lines)

Wired into `scripts/check-structure.ts` and tested by `apps/cli/test/surfaces-structure-rule.test.ts` (`214` lines):
1. **`clientCoreHeadlessRule` / `clientCoreHeadlessViolations` (`ADR-0001 / ADR-0017`):** Rejects `react`, `react-dom`, `electron`, `@ui-sdk/*`, and `node:*` imports and bare `window.`, `document.`, `localStorage`, and `sessionStorage` references outside comments in `packages/client-core/src/`.
2. **`rendererSandboxBoundaryRule` / `rendererSandboxBoundaryViolations` (`ADR-0017 / ADR-0025`):** Rejects `electron`, `node:*`, `bun:*`, `@todo/store`, `@todo/sync`, and `bun:sqlite` imports in non-test `apps/electron/src/` files, and restricts non-type-only relative desktop imports to `apps/electron/desktop/bridge.ts` and `apps/electron/desktop/http-host.ts`.
3. **`cliClientCoreRule` / `cliClientCoreViolations` (`ADR-0017`):** Rejects `electron`, `react`, `react-dom`, `@ui-sdk/*`, `@todo/store`, `@todo/sync`, and `bun:sqlite` imports in non-test `apps/cli/src/` files.
4. **`surfacesAcyclicRule` / `surfacesAcyclicViolations` (`ADR-0013`):** Enforces zero runtime (non-type-only) relative import cycles across non-test code in `packages/client-core/src/`, `apps/cli/src/`, `apps/electron/src/`, and `apps/electron/desktop/`.

---

## 4. Verification Evidence

- **Structure & full repo gate (`pnpm check`):** `biome check .`, `bun scripts/check-structure.ts`, `openapi:check`, `pnpm typecheck`, and `pnpm test` (`exit 0`).
- **Workspace typechecks & tests:** `@todo/electron` (`155/155` files, `1,113/1,113` tests), `@todo/cli` (incl. `test/surfaces-structure-rule.test.ts`), `@todo/client-core`, and `tsconfig.scripts.json` (`exit 0`).
- **Clean-Clone Gate (`scripts/gate-clean-clone.sh`):** Verified on `surfaces/offer-wave8-final` (`exit 0`).
