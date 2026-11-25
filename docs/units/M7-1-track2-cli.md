# M7-1 Track 2: Consolidated Compiled CLI Differential Batches (`1,077` Rows + `P2 e1e1341a`)

Track 2 compiles no binaries and owns zero Ledger or runtime files; it pairs compiled candidate 15 (`d9a9ef9a`) `<c15-bin-dir>/todo` against compiled rewrite `<rewrite-bin-dir>/todo` inside isolated scratch sandboxes (`harness/scripts/m7-1/cli/harness-exec.ts`) over all **1,077** non-green, non-server `cli.*` `parity` rows from `loadInventory()` (after `decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema` moved `cli.command.schema` to `approved-difference` in Track 1).

## Dynamic Partition Coverage (`1,077 / 1,077`)
| Batch Runner | Prefix Filter | Inventory Count | Scope & Assertions |
| --- | --- | ---: | --- |
| `flag-matrix.ts` | `cli.flag.*` | `905` | Cached `<cmd> --help` / root global flag surface across all 59 commands + paired live probes (`--version`, `--completions bash`, `list --format json`, `--help --format json`) |
| `argv-refusals.ts` | `cli.argv.*` (`13`) + `cli.refused-flag.*` (`64`) | `77` | All 13 CLI argv edge cases (`dash-leading-string`, `help-alias`, `option-delimiter`, `ready-blocked-false`, `unknown-short`, `wizard-json`, etc.) + all 64 refused legacy flag exit-`2` / `invalid_args` pairs |
| `commands-and-help.ts` | `cli.command.*` | `44` | Paired execution & help/JSON parity across all 44 non-green parity commands + full `P2 e1e1341a` `--help` & `todo schema <cmd>` diff audit (`46` commands total) |
| `errors-and-exit.ts` | `cli.error.*`, `cli.exit.*`, `cli.warning.*`, `cli.diagnostics.*`, `cli.provisioning.*`, `cli.routing.*`, `cli.version-conflict-intent` | `41` | Exit-code (`1`/`2`/`3`/`4`), `ErrorResponse.code`, `occ_conflict` `details.current_version`, `contract-rulings.tsv`, and `todo schema error` parity |
| `task-version-parity.ts` | `cli.task-version.*` | `10` | Paired `add`/`edit` -> `todo history <id> --format json` integer `version` equality + History schema Version parity across all 10 History pointer rows |

## `P2 e1e1341a` Escalation Taxonomy (`diff-classifier.ts`)
- `exact-byte-match`: Identical SHA-256 bytes between compiled c15 and rewrite.
- `volatile-only-match`: Differences limited to timestamps (`generated_at`) or trailing whitespace/line endings.
- `approved-difference-candidate`:
  - `help-global-flag-layout` / `help-prose-wording`: Reworded help prose or deferred global-flag pointers (`todo --help` / `todo man index`, aligned with `P2 98645661`).
  - `schema-metadata-only` / `schema-def-alias-equivalent`: JSON Schema structurally equivalent when ignoring `$comment`/`description`/`title`/`generated_at` or `$defs` naming aliases.
- `regression`: Non-zero/mismatched exit codes, invalid JSON, missing local flags in help, or JSON Schema property/type/required drift (`32` `schema-semantic-drift` rows covered by `decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema` -> `cli.command.schema`).

## Evidence Fragment Contract (`track2-evidence.json`)
- Generated solely for passing non-server `cli.*` `parity` rows with `{ candidate: { scenario: row.scenario, citation }, rewrite: { scenario: row.scenario, citation, result: "green", kind: "differential" } }`, validated row-by-row via `withEvidence()` from `harness/ledger/inventory.ts`.

## Lease-Time Invocation Commands (Placeholders Only)
Run only under L2 SURFACES 14310 lease (zero hardcoded machine paths):
```sh
bun harness/scripts/m7-1/cli/run.ts <c15-bin-dir> <rewrite-bin-dir> <out-dir> --batch all
bun harness/scripts/m7-1/cli/run.ts <c15-bin-dir> <rewrite-bin-dir> <out-dir> --batch commands-and-help
```
Port-free verification suite:
```sh
pnpm --filter @todo/harness test:port-free test/m71-cli-batches.test.ts test/port-free-membership.test.ts
```

## Wave 6 Live Verification & Merge Status (`surfaces/wave6-staging` on `f5461cb68`)
- Isolated `c/` and `r/` database subdirectories (`24d3670a`, keeping AF_UNIX socket path under macOS limits) fixed `diagnostics-runs` DB collision; compiled CLI fixes (`458a03eb` + `de176f6b`) landed cleanly on `apps/cli/`.
- Live `--batch all` run (`r5` into `.scratch/evidence/m71-track2-wave6-r5/`) exited `0` against `f5461cb68` (`949363d6` binaries):
  - **`1,077 / 1,077` passed** (`flag-matrix 905/905`, `argv-refusals 77/77`, `commands-and-help 44/44`, `errors-and-exit 41/41`, `task-version-parity 10/10`, `fragmentCount: 1077`).
  - `summary.json` sha256 `54f800ca788a3c278b5eb4ea20451472dd02edfc3311b619288d06cdc05318cd`; `track2-evidence.json` sha256 `4a7851c1112c17c069ae5954eee3132f79528b7bd0f14645471991001371635e`.
  - `P2 e1e1341a` audit (`46` commands): `92/92` `--help` checks classified `approved-difference-candidate`, **`0` `--help` regressions**, and `32` `schema-semantic-drift` entries governed by `decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema`.
- Merged `.scratch/evidence/m71-track2-wave6-r5/track2-evidence.json` (`1,077` entries) into `harness/ledger/evidence.json` (`0` open non-server `cli.*` Ledger rows remaining; `HOME_TODO_ABSENT`, `PORT_14310_FREE`). `P2 e1e1341a` `todo` Task stays open until L3 merges `surfaces/offer-wave6`.
