# M7-1 Track 1: Rewrite-Only SURFACES Ledger Evidence & Prefix-Safe Merger

Branch `surfaces/wave6-m71-track1-rewrite-only` rebased onto `f5461cb68e5614d362c77e07fdf5cf0838cf0ddc` (PLATFORM Offer 7).

## Status

Verified port-free on `f5461cb68e5614d362c77e07fdf5cf0838cf0ddc` (strictly off port `14310`; zero live compiled CLI executions):

- `182` non-green rewrite-only non-server SURFACES rows audited dynamically from `loadInventory()` and `harness/ledger/evidence.json` at `f5461cb6`:
  - **`179/182` verified green** in `harness/scripts/m7-1/track1-evidence.json` (`173` `cli.*` `approved-difference` + `3` `cli.*` `dropped` [`absence`] + `3` `electron.*` `approved-difference`).
  - **`3/182` held unimplemented on `f5461cb6`** and **excluded** from `track1-evidence.json` (`electron.native.cursor-persistence`, `electron.native.menu-settings`, `electron.native.tray`) — escalated below to L2/L3 so zero fake evidence is emitted.
- Prefix-safe merger (`harness/scripts/m7-1/merge-evidence.ts --dry-run`) preserves all `124` PLATFORM Offer 7 `http.*`/`sse.*`/`cli.server.*` closures in `harness/ledger/evidence.json` (`235` existing + `179` Track 1 = `414` total green rewrite rows after dry-run merge) with `0` modifications to tracked ledger files.

## Escalation: 3 Blocked `electron.native.*` Rows on `62d14683`

These 3 rows (originally approved in `RW-2` / `RW-1`) do not have matching implementation in `apps/electron` or `packages/client-core` at `62d14683` and are held out of `track1-evidence.json`:

| Capability ID | Policy / Ruling | Observed Code Gap at `62d14683` |
| --- | --- | --- |
| `electron.native.cursor-persistence` | `approved-difference` (`RW-2` row 5) | `packages/client-core/src/profile-sync.ts` holds `cursor` only in memory (`Last-Event-ID` reconnects); `apps/electron/desktop/main.ts` has no on-disk Patch Cursor or materialized view persistence across app restarts. |
| `electron.native.menu-settings` | `approved-difference` (`RW-2` row 11) | `apps/electron/desktop/app-menu.ts` registers `Window > Diagnostics` (`CommandOrControl+Shift+D`) with no `Todo > Settings` item, no `CommandOrControl+,`, and no separate Settings `BrowserWindow`; `apps/electron/src/shell/shell.tsx` toggles inline Settings. |
| `electron.native.tray` | `approved-difference` (`RW-2` row 24) | `apps/electron/desktop/` does not import `Tray` from `electron`, creates no menu bar tray icon, and implements no standalone menu bar Quick add composer window. |

## Track 1 Coverage Breakdown (`182` Rows)

### 1. CLI `approved-difference` (`173` Rows — Verified Green)

| Group | Count | Capability IDs / Scenario | Primary Citations |
| --- | ---: | --- | --- |
| CLI UX, flags, auth & recovery | 12 | `cli.argv.list-all-hint`, `cli.argv.wrong-flag-hints`, `cli.command.{batch-edit,import,list,man,show,todo,whoami}`, `cli.error.auth_required`, `cli.flag.edit.desc`, `cli.flag.list.status` | `docs/units/P2-{087733d4,98645661,30f7543f,461b5b5b,b88b70e6,4a65ad41}.md`, `apps/cli/test/{list-input,help-and-hints,field-selection,bulk-commands,task-show-prefix,edit-append-desc,auth-recovery,whoami,read-only-home,frame}.test.ts` |
| Defaults, dependencies, provisioning & errors | 6 | `cli.defaults.{database,port}`, `cli.dependency.advice-wording`, `cli.error.{server_required,write_outcome_unknown}`, `cli.provisioning.transport` | `docs/units/{M4-1,M5-5,M6-6-reset}.md`, `packages/domain/src/graph/dependency-warnings.ts`, `packages/client-core/src/failures.ts`, `packages/client-core/test/provisioning.test.ts`, `apps/cli/test/{server-input,frame,socket,reset-passphrase,task-dependencies}.test.ts`, `apps/cli/test/packaged/supervisor.ts` |
| Config `write-mode` | 1 | `cli.routing.config-write-mode` | `docs/units/M4-1.md`, `apps/cli/src/config.ts`, `apps/cli/test/packaged/supervisor.ts`, `harness/test/m71-track1-rewrite-only.test.ts`, `harness/scripts/m7-1/track1-proof.ts` |
| Compatibility `--direct` flags | 59 | `cli.flag.<cmd>.direct` across all 59 routed CLI commands (`add` .. `whoami`) | `docs/units/M4-1.md`, `apps/cli/src/{argv,program}.ts`, `apps/cli/test/frame.test.ts`, `apps/cli/test/packaged/supervisor.ts`, `harness/test/m71-track1-rewrite-only.test.ts`, `harness/scripts/m7-1/track1-proof.ts` |
| Compatibility `--require-server` flags | 59 | `cli.flag.<cmd>.require-server` across all 59 routed CLI commands (`add` .. `whoami`) | `docs/units/M4-1.md`, `apps/cli/src/{argv,program}.ts`, `apps/cli/test/frame.test.ts`, `apps/cli/test/packaged/supervisor.ts`, `harness/test/m71-track1-rewrite-only.test.ts`, `harness/scripts/m7-1/track1-proof.ts` |
| Single `version` in Task error responses | 11 | `cli.task-error-version.{cancel.latest,depend.blockers,depend.latest,done.blockers,done.latest,edit.latest,reopen.done-dependents,reopen.latest,revert.blockers,revert.done-dependents,undepend.latest}` | `docs/units/{M4-2,M5-5,M6-3-cli}.md`, `apps/cli/src/error-shape.ts`, `apps/cli/test/{frame,projection-error,task-dependencies}.test.ts`, `harness/test/task-version-witness.test.ts`, `harness/scripts/m7-1/track1-proof.ts` |
| Single `version` in CLI Task payloads & schemas | 25 | `cli.task-version.{attach,detach,label-attachment,cancel,reopen,rm,show,list,catalog,graph}` (`live evidence`, `10` rows), `cli.task-version.batch-depend.*` (`2`), `cli.task-version.import.*` (`2`), `cli.task-version.copy.*` (`4`), `cli.task-version.move.*` (`4`), `cli.task-version.error.*` (`3`) | `docs/units/{M4-2,M5-5,M6-1,M6-2,M6-3-cli}.md`, `apps/cli/src/{output-shapes,error-shape,attachment-shape,catalog-shape,dependency-shape,bulk-shape,remove-shape,transfer-schema}.ts`, `apps/cli/test/{frame,schema-golden,projection-task,projection-error,projection-catalog,projection-dependencies,projection-attachments,projection-bulk,projection-transfer}.test.ts`, `apps/cli/test/packaged/task-cli-wire.ts`, `harness/scripts/m7-1/track1-proof.ts` |

Routed 59 CLI commands covered for both `.direct` and `.require-server`: `add`, `attach`, `attach-many`, `batch-depend`, `batch-edit`, `cancel`, `catalog`, `config`, `config-get`, `config-set`, `config-show`, `copy`, `depend`, `detach`, `diagnostics`, `diagnostics-compare`, `diagnostics-export`, `diagnostics-import`, `diagnostics-runs`, `diagnostics-show`, `done`, `edit`, `export`, `graph`, `history`, `import`, `init`, `label-attachment`, `list`, `login`, `logout`, `lookup`, `man`, `move`, `parse`, `profile`, `profile-delete`, `profile-list`, `reopen`, `reset-passphrase`, `revert`, `review`, `review-daily`, `review-weekly`, `rm`, `schema`, `show`, `snapshot`, `snapshot-create`, `snapshot-list`, `snapshot-prune`, `snapshot-restore`, `snapshot-show`, `sync`, `sync-obsidian`, `todo`, `top`, `undepend`, `whoami`.

### 2. CLI `dropped` (`3` Rows — Verified Absent, `kind: "absence"`)

| Capability ID | Scenario | Verification |
| --- | --- | --- |
| `cli.error.server_command_not_run` | `cli-error-server-command-not-run` | Absent from `apps/cli/src`, `packages/client-core/src`, `apps/server/src`, `packages/contract/src`; `/local` command route absent (`docs/adr/0017-cli-through-client-core.md`, `harness/test/m71-track1-rewrite-only.test.ts`, `harness/scripts/m7-1/track1-proof.ts`). |
| `cli.error.server_command_unsupported` | `cli-error-server-command-unsupported` | Absent from `apps/cli/src` and `packages/client-core/src`; `--require-server` compatibility routing dispatches via client-core/server (`docs/adr/0017-cli-through-client-core.md`, `harness/test/m71-track1-rewrite-only.test.ts`, `harness/scripts/m7-1/track1-proof.ts`). |
| `cli.error.server_unverified` | `cli-error-server-unverified` | Absent from `apps/cli/src` and `packages/client-core/src`; unreachable server produces `server_required` exit 1 (`docs/units/M1-1.md`, `harness/test/m71-track1-rewrite-only.test.ts`, `harness/scripts/m7-1/track1-proof.ts`). |

### 3. Electron `approved-difference` (`3` Verified Green / `3` Held Above)

| Capability ID | Status | Citations |
| --- | --- | --- |
| `electron.native.notification-show` | Verified green | `docs/units/P2-6f089683.md`, `docs/units/M6-9.md` (`m69-notifications` packaged scenario pass), `apps/electron/desktop/bridge.ts`, `apps/electron/test/desktop-notifications.test.ts`, `apps/electron/src/shell/notification-settings.test.tsx`, `apps/electron/src/session/session-reminders.test.ts` |
| `electron.search.debounce` | Verified green | `docs/units/M5-2.md`, `docs/units/M5-9.md`, `apps/electron/src/search/use-search-results.test.tsx`, `apps/electron/src/search/task-search-cut.test.tsx`, `apps/electron/test/search-input.test.ts`, `harness/test/m71-track1-rewrite-only.test.ts` |
| `electron.series.rule-conflict` | Verified green | `docs/units/P1-6886134b.md` (native Series conflict journey pass), `apps/electron/src/tasks/conflict-merge.ts`, `apps/electron/src/tasks/conflict-merge.test.ts`, `apps/electron/src/tasks/series-dialog-state.test.ts`, `apps/electron/src/tasks/conflict-view.test.tsx`, `harness/test/m71-track1-rewrite-only.test.ts` |

## Merge Guard & Artifacts

- `harness/scripts/m7-1/merge-evidence.ts`: deterministic fragment merger rejecting any key outside `(cli.* \ cli.server.*)` and `electron.*` and enforcing `withEvidence()` + `readLedger()`.
- `harness/scripts/m7-1/track1-evidence-builder.ts` + `track1-evidence.json`: reproducible builder (`--write`, `--check`) producing the 179-entry fragment.
- `harness/scripts/m7-1/track1-proof.ts`: standalone compiled CLI probe for `config write-mode`, compatibility routing flags, single-`version` live JSON/schema outputs, and absent legacy error codes.
- `harness/test/m71-merge-evidence.test.ts` & `harness/test/m71-track1-rewrite-only.test.ts`: port-free suites (detached from `harness/src/isolation.ts` and `@todo/*`).

## Verification Results (`f5461cb6`)

- `bun harness/scripts/m7-1/track1-evidence-builder.ts --check`: `totalTrack1: 182`, `verifiedCount: 179`, `blockedIds: 3`, `mergedGreenRewriteCount: 414`.
- `bun harness/scripts/m7-1/merge-evidence.ts --dry-run harness/scripts/m7-1/track1-evidence.json`: `addedCount: 173`, `updatedCount: 6`, `totalEntries: 456`, `greenRewriteCount: 414`; all `124` PLATFORM Offer 7 entries preserved untouched.
- `bun scripts/check-structure.ts`: `check-structure ok: 9 workspaces, harness, 3015 tracked files`.
- `pnpm typecheck`: passed across all workspaces and `tsconfig.scripts.json` (`0` errors).
- `pnpm exec biome check harness/scripts/m7-1 harness/test/m71-merge-evidence.test.ts harness/test/m71-track1-rewrite-only.test.ts`: passed (`Checked 6 files in 24ms. No fixes applied.`).
- `pnpm --filter @todo/harness test:port-free test/m71-merge-evidence.test.ts test/m71-track1-rewrite-only.test.ts test/port-free-membership.test.ts test/ledger.test.ts`: `4/4` files, `27/27` tests passed (`5` + `5` + `3` + `14`).
- Deferred to central/leased run: live compiled CLI execution of `bun harness/scripts/m7-1/track1-proof.ts --cli <todo> --server <todo-server>`.
