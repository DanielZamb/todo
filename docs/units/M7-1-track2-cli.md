# M7-1 Track 2: Consolidated Compiled CLI Differential Batches (`1,078` Rows + `P2 e1e1341a`)

Track 2 compiles no binaries and owns zero Ledger or runtime files; it pairs compiled candidate 15 (`d9a9ef9a`) `<c15-bin-dir>/todo` against compiled rewrite `<rewrite-bin-dir>/todo` inside isolated scratch sandboxes (`harness/scripts/m7-1/cli/harness-exec.ts`) over all **1,078** non-green, non-server `cli.*` `parity` rows from `loadInventory()`.

## Dynamic Partition Coverage (`1,078 / 1,078`)
| Batch Runner | Prefix Filter | Inventory Count | Scope & Assertions |
| --- | --- | ---: | --- |
| `flag-matrix.ts` | `cli.flag.*` | `905` | Cached `<cmd> --help` / root global flag surface across all 59 commands + paired live probes (`--version`, `--completions bash`, `list --format json`, `--help --format json`) |
| `argv-refusals.ts` | `cli.argv.*` (`13`) + `cli.refused-flag.*` (`64`) | `77` | All 13 CLI argv edge cases (`dash-leading-string`, `help-alias`, `option-delimiter`, `ready-blocked-false`, `unknown-short`, `wizard-json`, etc.) + all 64 refused legacy flag exit-`2` / `invalid_args` pairs |
| `commands-and-help.ts` | `cli.command.*` | `45` | Paired execution & help/JSON parity across all 45 non-green parity commands + full `P2 e1e1341a` `--help` & `todo schema <cmd>` diff audit |
| `errors-and-exit.ts` | `cli.error.*`, `cli.exit.*`, `cli.warning.*`, `cli.diagnostics.*`, `cli.provisioning.*`, `cli.routing.*`, `cli.version-conflict-intent` | `41` | Exit-code (`1`/`2`/`3`/`4`), `ErrorResponse.code`, `occ_conflict` `details.current_version`, `contract-rulings.tsv`, and `todo schema error` parity |
| `task-version-parity.ts` | `cli.task-version.*` | `10` | Paired `add`/`edit` -> `todo history <id> --format json` integer `version` equality + History schema Version parity across all 10 History pointer rows |

## `P2 e1e1341a` Escalation Taxonomy (`diff-classifier.ts`)
- `exact-byte-match`: Identical SHA-256 bytes between compiled c15 and rewrite.
- `volatile-only-match`: Differences limited to timestamps (`generated_at`) or trailing whitespace/line endings.
- `approved-difference-candidate`:
  - `help-global-flag-layout` / `help-prose-wording`: Reworded help prose or deferred global-flag pointers (`todo --help` / `todo man index`, aligned with `P2 98645661`).
  - `schema-metadata-only` / `schema-def-alias-equivalent`: JSON Schema structurally equivalent when ignoring `$comment`/`description`/`title`/`generated_at` or `$defs` naming aliases.
- `regression`: Non-zero/mismatched exit codes, invalid JSON, missing local flags in help, or JSON Schema property/type/required drift.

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
pnpm --filter @todo/harness exec bun --bun ./node_modules/vitest/vitest.mjs run --project port-free test/m71-cli-batches.test.ts test/port-free-membership.test.ts
```

## Current Status
- Step 1 authoring complete on `surfaces/wave6-m71-track2-cli-batches`; awaiting `TEST/VERIFY GO` before running Vitest, `tsc`, or compiled binary comparisons.
