# P2 1652f2ba (Final 6 M6-9 Producers): `I03`, `I18`, `I22`, `I26`

Claims the final 6 `M6-9` Electron renderer interaction producers on top of `line/surfaces@eac7b77e`, lowering `pinnedGaps` in `harness/fixtures/interaction-producers/census.tsv` from `20` to `14` (`pinnedExcluded = 2` unchanged).

## Implemented Producers

1. **`I03 discoveryShow`** (`apps/electron/src/shell/profile-lifecycle-interactions.ts`, `apps/electron/src/shell/use-discovery-show.ts`, `apps/electron/src/App.tsx`, `apps/electron/src/shell/profile-lifecycle-dialogs.tsx`)
   - Cross-profile discovery opens record a one-shot `I03 discoveryShow` handle in `useCrossProfileDiscoveryShow`, switch Profiles via `session.choose`, and settle in `useLayoutEffect` after `root.current?.getBoundingClientRect()` (`completed` when the destination Profile renders with the discovered Task; `failed` when absent or Profile load fails; `superseded` on manual switch, sign-out, unavailable state, or unmount).
   - Same-profile discovery opens commit cleanly once through `useLocalDiscoveryShow` without double-firing.
2. **`I18 openAttachment` & `I18 revealAttachment`** (`apps/electron/desktop/desktop-shell-paths.ts`, `apps/electron/desktop/{bridge,ipc,preload,main}.ts`, `apps/electron/src/tasks/{attachment-interactions,use-attachment-desktop,attachment-row,attachments-panel,dependency-dialog,task-editor}.tsx`)
   - For `file`/`image`, enforces `realpathSync`, segment-by-segment `lstatSync` symlink rejection, `relative(canonicalRoot, realTarget)` strict containment inside `<dirname(resolve(database))>/attachments`, `..` traversal refusal, executable POSIX bit refusal, and bundle/script/executable extension refusal (`.app`, `.bundle`, `.pkg`, `.command`, `.sh`, `.bash`, `.zsh`, `.scpt`, `.applescript`, `.workflow`, `.action`, `.osascript`, `.exe`, `.bat`, `.cmd`, `.msi`, `.dmg`, `.jar`, `.py`, `.rb`, `.pl`, `.js`, `.mjs`, `.cjs`, `.ts`, `.webloc`, `.inetloc`, `.url`, `.terminal`, `.osa`, `.dylib`).
   - For `link`, validates credential-free `http:`/`https:` URLs via `openExternal` and keeps `revealAttachment` disabled and refused.
   - Read-only safe (`!canWrite` still permits Open/Reveal when not missing), marks missing or `not_found` files disabled with `"Missing file"`, handles Electron `openPath` non-empty error strings, and stubs all OS shell calls in scratch/test/headless runs (`isHeadlessOrTestShellEnv`).
3. **`I26 revealSnapshot`** (`apps/electron/src/shell/{snapshot-interactions,use-snapshot-reveal,snapshot-state,snapshot-dialogs,snapshot-settings,workspace-settings}.ts*`)
   - Derives and pins `<canonicalSnapshotsRoot>/<uuid>.sqlite` strictly in the main process (`resolveContainedSnapshotPath`), rejecting invalid UUIDs, JSON manifests, WAL sidecars, symlinks, and outside-root paths.
   - Read-only safe `Reveal` controls on `SnapshotListView` and `SnapshotDetailCard` fenced by one-shot interaction handles, generation resets, and unmount `"superseded"` cleanup.
4. **`I22 dependencyDrag` & `I22 dependencyDrop`** (`apps/electron/src/tasks/{dependency-drag-interactions,dependency-drag,use-dependency-drag,row-props,task-row,task-row-actions,task-list,task-list.css}`)
   - Follows Candidate 15 `ADR-0017`: dragged source blocks drop target via `addDependency(drawnTarget.id, sourceId, drawnTarget.version)` — always carrying the drop target's drawn View `Version` via `useTaskListWrites` (`tasks.depend`).
   - Refuses self-drop, duplicate edges, direct reverse 2-cycles, read-only/pending/unknown rows, and foreign/mismatched `DataTransfer` payloads.
   - Provides pointer HTML5 DnD (`navigateOnDragDrop: false`) and full keyboard parity in `SharedRowMenu` / `SharedRowMenuItems` plus a polite `role="status"` drag banner with `@ui-sdk/react/button` `Cancel drag` (`Escape` cancels).
   - Preserves `P1 569ddbd0` `TaskRow` memoization (`sameRowProps` compares `canDrag`, `dragging`, `dropTarget`, and `latestCallback`-stable drag handlers so only dragged source and hovered target rows invalidate).

## Protected Diffs & Line Budgets

- `0` diff on `packages/**`, `apps/server/**`, `apps/cli/**`, `apps/electron/src/session/session.ts`, and `apps/electron/src/tasks/workspace.tsx` (`595` lines).
- Key file line counts:
  - `apps/electron/src/tasks/workspace.tsx`: `595` (`0` diff)
  - `apps/electron/src/tasks/task-editor.tsx`: `862` (`+1` line)
  - `apps/electron/src/shell/snapshot-settings.tsx`: `594` (`< 600`)
  - `apps/electron/src/tasks/attachments-panel.tsx`: `559` (`< 600`)
  - `apps/electron/desktop/desktop-shell-paths.ts`: `508`
  - `apps/electron/desktop/ipc.ts`: `482`
  - `apps/electron/src/tasks/use-dependency-drag.ts`: `378`
  - `apps/electron/src/tasks/use-attachment-desktop.ts`: `356`
  - `apps/electron/src/shell/use-snapshot-reveal.ts`: `220`
  - `apps/electron/src/shell/use-discovery-show.ts`: `167`
  - `apps/electron/src/tasks/dependency-drag.ts`: `112`
  - `apps/electron/src/tasks/dependency-drag-interactions.ts`: `6`

## Single-Fault Mutants (`14/14` Killed)

| # | Fault Injected | Killing Test | Result |
| --- | --- | --- | --- |
| 1 | Bypass `isTrustedAppFrame` on desktop shell IPC (`ipc.ts`) | `desktop-shell-paths.test.ts` | Killed |
| 2 | Drop `lstatSync` symlink rejection (`desktop-shell-paths.ts`) | `desktop-shell-paths.test.ts` | Killed |
| 3 | Replace `strictlyInside` with naive `startsWith` sibling prefix check | `desktop-shell-paths.test.ts` | Killed |
| 4 | Skip `REFUSED_EXECUTABLE_EXTENSIONS` check (`desktop-shell-paths.ts`) | `desktop-shell-paths.test.ts` | Killed |
| 5 | Allow embedded credentials in link URLs (`desktop-shell-paths.ts`) | `desktop-shell-paths.test.ts` | Killed |
| 6 | Skip `SNAPSHOT_ID_PATTERN` UUID check (`desktop-shell-paths.ts`) | `desktop-shell-paths.test.ts` | Killed |
| 7 | Ignore non-empty error string from `openPath` (`desktop-shell-paths.ts`) | `desktop-shell-paths.test.ts` | Killed |
| 8 | Reverse `dependencyDropCall` edge direction (`dependency-drag.ts`) | `final-6-producers.test.tsx` | Killed |
| 9 | Send incremented Version instead of drawn target Version (`dependency-drag.ts`) | `final-6-producers.test.tsx` | Killed |
| 10 | Allow self-drop (`sourceId === targetTask.id`) (`dependency-drag.ts`) | `final-6-producers.test.tsx` | Killed |
| 11 | Drop `canWrite` check in `rowWritable` (`dependency-drag.ts`) | `final-6-producers.test.tsx` | Killed |
| 12 | Drop missing-file guard in `canOpenAttachment` (`use-attachment-desktop.ts`) | `final-6-producers.test.tsx` | Killed |
| 13 | Drop `dispose()` cleanup in `use-discovery-show.ts` | `final-6-producers.test.tsx` | Killed |
| 14 | Skip `commitLayout` in `flushLayout` (`use-snapshot-reveal.ts`) | `final-6-producers.test.tsx` | Killed |

## Verification (Strictly Off Port `14310` & Zero-Compile)

- `pnpm exec biome check .`
- `bun scripts/check-structure.ts`
- `pnpm typecheck`
- `pnpm --filter @todo/electron test`
- `pnpm test:port-free`
