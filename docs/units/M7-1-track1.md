# M7-1 Track 1: Rewrite-Only SURFACES Ledger Evidence & Prefix-Safe Merger

Branch `surfaces/wave6-l3-batch1-ledger-and-m85` (incorporating `decision:L3-2026-11-25-surfaces-wave6-esc-batch1` and `decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema` on base `07fdff010a4c68a8e638c277940b2a5c27ad0d8a`).

## Status

Verified port-free (strictly off port `14310`; zero live compiled CLI or Electron executions):

- `184` non-green rewrite-only non-server SURFACES rows audited dynamically from `loadInventory()` and `harness/ledger/evidence.json`:
  - **`181/184` verified green** in `harness/scripts/m7-1/track1-evidence.json` (`174` `cli.*` `approved-difference` including `cli.command.schema` + `3` `cli.*` `dropped` [`absence`] + `4` `electron.*` `approved-difference` including `electron.native.attachment-open`).
  - **`3/184` held unimplemented for Wave 7 Task `107ff633`** and **excluded** from `track1-evidence.json` (`electron.native.cursor-persistence`, `electron.native.menu-settings`, `electron.native.tray`) — zero fake evidence emitted.
- Prefix-safe merger (`harness/scripts/m7-1/merge-evidence.ts --dry-run`) preserves all `124` PLATFORM Offer 7 `http.*`/`sse.*`/`cli.server.*` closures in `harness/ledger/evidence.json` (`235` existing + `181` Track 1 = `416` green rewrite rows; `421` when combined with `harness/scripts/electron/m7-1-track3/bucket-c-evidence.json`) with `0` modifications to `harness/ledger/evidence.json`.

## Escalation: 3 Blocked `electron.native.*` Rows (Wave 7 Task `107ff633`)

These 3 rows (originally approved in `RW-2` / `RW-1`) do not yet have matching desktop-main implementation in `apps/electron` or `packages/client-core` and remain held out of `track1-evidence.json` for Wave 7 Task `107ff633`:

| Capability ID | Policy / Ruling | Observed Code Gap |
| --- | --- | --- |
| `electron.native.cursor-persistence` | `approved-difference` (`RW-2` row 5) | `packages/client-core/src/profile-sync.ts` holds `cursor` only in memory (`Last-Event-ID` reconnects); `apps/electron/desktop/main.ts` has no on-disk Patch Cursor or materialized view persistence across app restarts. |
| `electron.native.menu-settings` | `approved-difference` (`RW-2` row 11) | `apps/electron/desktop/app-menu.ts` registers `Window > Diagnostics` (`CommandOrControl+Shift+D`) with no `Todo > Settings` item, no `CommandOrControl+,`, and no separate Settings `BrowserWindow`; `apps/electron/src/shell/shell.tsx` toggles inline Settings. |
| `electron.native.tray` | `approved-difference` (`RW-2` row 24) | `apps/electron/desktop/` does not import `Tray` from `electron`, creates no menu bar tray icon, and implements no standalone menu bar Quick add composer window. |

## Track 1 Coverage Breakdown (`184` Rows)

### 1. CLI `approved-difference` (`174` Rows — Verified Green)

| Group | Count | Capability IDs / Scenario | Primary Citations |
| --- | ---: | --- | --- |
| CLI UX, flags, auth, schema & recovery | 13 | `cli.argv.list-all-hint`, `cli.argv.wrong-flag-hints`, `cli.command.{batch-edit,import,list,man,schema,show,todo,whoami}`, `cli.error.auth_required`, `cli.flag.edit.desc`, `cli.flag.list.status` | `decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema`, `docs/units/P2-{087733d4,98645661,30f7543f,461b5b5b,b88b70e6,4a65ad41}.md`, `apps/cli/src/reference.ts` (JSON Schema 2020-12 discovery), `apps/cli/test/{schema-golden,list-input,help-and-hints,field-selection,bulk-commands,task-show-prefix,edit-append-desc,auth-recovery,whoami,read-only-home,frame}.test.ts` |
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

### 3. Electron `approved-difference` (`4` Verified Green / `3` Held for Wave 7 `107ff633`)

| Capability ID | Status | Citations |
| --- | --- | --- |
| `electron.native.attachment-open` | Verified green (`L3-ESC-02`, `decision:L3-2026-11-25-surfaces-wave6-esc-batch1`) | `docs/units/M6-9.md`, `apps/electron/desktop/desktop-shell-paths.ts`, `apps/electron/desktop/desktop-shell-opener.ts` (`OBSIDIAN_BUNDLE_ID = md.obsidian`), `apps/electron/test/desktop-shell-paths.test.ts` (`.md`/`.MD` -> `md.obsidian`, fallback, Finder Reveal, `.md` link `openExternal`, unsafe refusals), `docs/units/M8-5-checklist.md` |
| `electron.native.notification-show` | Verified green | `docs/units/P2-6f089683.md`, `docs/units/M6-9.md` (`m69-notifications` packaged scenario pass), `apps/electron/desktop/bridge.ts`, `apps/electron/test/desktop-notifications.test.ts`, `apps/electron/src/shell/notification-settings.test.tsx`, `apps/electron/src/session/session-reminders.test.ts` |
| `electron.search.debounce` | Verified green | `docs/units/M5-2.md`, `docs/units/M5-9.md`, `apps/electron/src/search/use-search-results.test.tsx`, `apps/electron/src/search/task-search-cut.test.tsx`, `apps/electron/test/search-input.test.ts`, `harness/test/m71-track1-rewrite-only.test.ts` |
| `electron.series.rule-conflict` | Verified green | `docs/units/P1-6886134b.md` (native Series conflict journey pass), `apps/electron/src/tasks/conflict-merge.ts`, `apps/electron/src/tasks/conflict-merge.test.ts`, `apps/electron/src/tasks/series-dialog-state.test.ts`, `apps/electron/src/tasks/conflict-view.test.tsx`, `harness/test/m71-track1-rewrite-only.test.ts` |

## Merge Guard & Artifacts

- `harness/scripts/m7-1/merge-evidence.ts`: deterministic fragment merger rejecting any key outside `(cli.* \ cli.server.*)` and `electron.*` and enforcing `withEvidence()` + `readLedger()`.
- `harness/scripts/m7-1/track1-evidence-builder.ts` + `track1-evidence.json`: reproducible builder (`--write`, `--check`) producing the 181-entry fragment.
- `harness/scripts/m7-1/track1-proof.ts`: standalone compiled CLI probe for `config write-mode`, compatibility routing flags, single-`version` live JSON/schema outputs, and absent legacy error codes.
- `harness/test/m71-merge-evidence.test.ts` & `harness/test/m71-track1-rewrite-only.test.ts`: port-free suites (detached from `harness/src/isolation.ts` and `@todo/*`).

## Verification Results (`surfaces/wave6-l3-batch1-ledger-and-m85`)

- `bun harness/ledger/source-audit.ts --check`: exited `0` (zero missing/extra/altered/duplicate rows or bad anchors after `electron.tsv:95` + `cli-commands.tsv:47` reclassifications).
- `bun harness/scripts/m7-1/track1-evidence-builder.ts --check`: `totalTrack1: 184`, `verifiedCount: 181`, `blockedIds: 3`, `mergedGreenRewriteCount: 416`.
- `bun harness/scripts/m7-1/merge-evidence.ts --dry-run harness/scripts/m7-1/track1-evidence.json harness/scripts/electron/m7-1-track3/bucket-c-evidence.json`: `addedCount: 180`, `updatedCount: 6`, `totalEntries: 463`, `greenRewriteCount: 421`; all `124` PLATFORM Offer 7 entries preserved untouched.
- `bun scripts/check-structure.ts` and `pnpm --filter @todo/harness typecheck`: passed (`0` errors).
- `bun --filter @todo/harness ...`: see Wave 6 merged status below.
- Deferred to central/leased run: live compiled CLI execution of `bun harness/scripts/m7-1/track1-proof.ts --cli <todo> --server <todo-server>`.

## Wave 6 Merged Status (`surfaces/wave6-staging` on `f5461cb68`)

- Merged `harness/scripts/m7-1/track1-evidence.json` (`181/184` verified green) alongside Track 2 (`1,077`), Bucket C (`8`), and Bucket A paired (`10`) into `harness/ledger/evidence.json` (`1,276` new closures -> `1,511 / 1,710` `green-rewrite`, `210/210` PLATFORM `http.*`/`sse.*`/`cli.server.*` entries preserved byte-identically vs `f5461cb68`).
- Only the `3` Wave 7 Task `107ff633` native rows (`electron.native.{cursor-persistence,menu-settings,tray}`) remain open in `selectTrack1Rows(inventory, liveEvidence)`.
- `track1-evidence-builder.ts` remains idempotent (`--check` passes pre- and post-merge).
