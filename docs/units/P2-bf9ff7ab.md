# P2 bf9ff7ab: CLI `profile list`, `profile delete`, and `lookup` (`C05`)

Branch `surfaces/p2-bf9ff7ab-cli-profiles-lookup` from `main` (`01af4f8e87deeb450ff4223ffe2ebff5ddbdcdd4`). Implementation commit: `d2a2fc87a5971b78da48b25407abbd6df253f8f5` (tree `340b91c0af8792f952b1fc1ecc2aca088ae64e3e`).

## Proof level

**Logic passes.** All strictly lease-free, zero-compile checks passed (`biome check .`, `check-structure.ts`, workspace `typecheck`, `@todo/cli` unit/projection tests, `test:port-free`, and 8/8 isolated Vitest mutants).

Packaged CLI binary compilation (`read-only-home.test.ts`, 25 tests skipped in `@todo/cli`), full `pnpm check`, `gate-clean-clone.sh`, and paired candidate 15 differential execution against compiled binaries remain deferred under the §10 disk batch hold.

## Summary of changes

| File | Role | Lines |
| --- | --- | --- |
| `apps/cli/src/error-shape.ts` | Add `ProfileDeleteDetails` (`{ visible_task_count }`) to `CliErrorDetails` matching candidate 15 (`presentation.ts:196`) | 114 |
| `apps/cli/src/profile-shape.ts` | Define frozen candidate 15 shapes (`Profile15`, `ProfileSummary15`, `LookupMatch15`, `LookupResponse15`, `ProfileListResponse15`, `ProfileDeletionReport15`), text formatters, and `profileGuides` | 186 |
| `apps/cli/src/profile-commands.ts` | Implement `profile list`, `profile delete`, and `lookup` routed through `@todo/client-core` (`api.reads.{profiles,deleteProfile,lookup}`) with `profileDeleteFailure` | 181 |
| `apps/cli/src/command-names.ts` | Register `profile.list`, `profile.delete`, and `lookup` | 36 |
| `apps/cli/src/program.ts` | Mount `profileCommands(host)` in `cliCommandTree` | 317 |
| `apps/cli/src/reference.ts` | Spread `profileGuides`; register `lookup`, `profile`, `profile list`, and `profile delete` schemas; set `needsCredential` and `profile delete` Snapshot concurrency note | 495 |
| `harness/fixtures/interaction-producers/census.tsv` | Claim the three `C05` rows (`profile.list`, `profile.delete`, `lookup`) via `commandNames` | — |
| `harness/test/interaction-producers.test.ts` | Lower `pinnedGaps` from `178` to `175` | — |
| `apps/cli/test/{command-categories,read-only,frame,schema-golden}.test.ts` | Verify command categories, read-only rules, help/manual index, and pinned JSON Schema digests | — |
| `apps/cli/test/{projection-error,failure-scenarios,failure-goldens}.ts` | Pin `ProfileDeleteDetails` membership and `profile_not_empty` JSON error serialization | — |
| `apps/cli/test/projection-profiles.test.ts` | Pin candidate 15 field order, grown-struct stripping at every nesting depth, and Markdown/table rendering | — |
| `apps/cli/test/profile-commands.test.ts` | Unit tests for `--prefix` validation before credential/connect, name/id resolution, refusal mapping, and `operation_position` lifting | — |

## Parity notes (`d9a9ef9a` and `P1 f9e70b82`)

- **Routing & credentials**: All three commands open an unscoped client (`profile: null`) after reading the selected credential (`selectedSession(local.database, cfg).read()`). `profile list` calls `api.reads.profiles({ query: projects ? { include_projects: "true" } : {} })`; `lookup` calls `api.reads.lookup({ query: { prefix } })`; `profile delete <name>` resolves `<name>` by `id` or `name` via `api.reads.profiles({ query: {} })`, forwards non-empty unlisted names to `api.reads.deleteProfile` so the server applies owner auth (403 -> exit 3 `auth_required`) before `not_found` (404), and handles empty `""` names locally after credential check with exit 3 `not_found`.
- **Flags & `argv.ts`**: `"profile"` was already in `commandGroups` and `"--prefix"` was already in `valueFlags`. `lookup` requires `--prefix <hex-prefix>` (`Flag.String("prefix")`, no default) and validates `1..36` hex/hyphen characters (`LookupQuery15`) before session read or server connection. `--projects`, `--with-tasks`, and `--dry-run` are boolean flags.
- **Read-only boundary (`P1 f9e70b82`)**: `readOnlyInvocation` stays `["config get", "config show", "man", "schema"]` because runtime `profile` and `lookup` commands read credentials and connect to the server; help, `man`, and `schema` invocations remain read-only.
- **Output & refusals**: `profile list` and `profile list --projects` omit `operation_position`; `lookup` preserves original `--prefix` case in JSON and quotes `--profile` / `--credential-profile` / `--` delimiter in Markdown and table output. `profile delete` lifts `operation_position` first on live JSON and omits it on `--dry-run` and Markdown/table. HTTP 422 `ProfileDeleteError` (`profile_not_empty`, `last_profile`) maps to exit 2 with `details: { visible_task_count }`; HTTP 404 `ProfileNotFound` maps to exit 3 `not_found` (`"Profile not found; run todo profile list"`); HTTP 401/403 maps to exit 3 `auth_required`.

Published JSON Schema SHA-256 digests (`schemaOutput(name, false)` without `generated_at`):

| Name | SHA-256 |
| --- | --- |
| `lookup` | `9c23a51e75affaf7dad34e9323240168bf1b6f76ff3d7a15cd2ee14060368168` |
| `profile` | `343789308cf13f0fd22b31346a94c6acbec182282361019f7bd4a09bca0212ba` |
| `profile delete` | `773fca19d4f4f71a478d59cf22d3fdb8070f7cb9af0cf49153ec8868a5ff648a` |
| `profile list` | `891944503f8746cf901a3779717e3bb02c7b65699b864b803ee78ef30c9c7985` |
| `error` | `27443dfc90c16a486c2fd5ddb46cb0746d7aca1d28c859404bb5f93adffd6d64` |

## Verification results

| Check | Result |
| --- | --- |
| `pnpm exec biome check .` | Passed (0 errors; 1,412 files) |
| `bun scripts/check-structure.ts` | Passed (`check-structure ok: 9 workspaces, harness, 2425 tracked files`) |
| `pnpm typecheck` | Passed (10 workspace projects + root scripts) |
| `pnpm --filter @todo/cli test` | Passed (`24 passed \| 1 skipped (25)`, `449 passed \| 25 skipped (474)`; `read-only-home.test.ts` skipped without compiled binary) |
| `pnpm test:port-free` | Passed (`97/97` files, `1344/1344` tests; `interaction-producers.test.ts` with `pinnedGaps = 175`) |

### Isolated Vitest mutants (8/8 killed)

| ID | File | Mutation | Result |
| --- | --- | --- | --- |
| `M1` | `apps/cli/src/profile-commands.ts` | Bypass `LookupQuery15` prefix check | Killed (`rc=1`) |
| `M2` | `apps/cli/src/profile-shape.ts` | Always emit `--credential-profile` in `lookupOutput` | Killed (`rc=1`) |
| `M3` | `apps/cli/src/profile-shape.ts` | Drop `match.task_id.startsWith("-")` `--` delimiter branch in `lookupOutput` | Killed (`rc=1`) |
| `M4` | `apps/cli/src/profile-shape.ts` | Replace `"No Projects"` with `""` in `directoryOutput` | Killed (`rc=1`) |
| `M5` | `apps/cli/src/profile-commands.ts` | Emit `operation_position` on `--dry-run` in `profile delete` JSON | Killed (`rc=1`) |
| `M6` | `apps/cli/src/profile-commands.ts` | Omit `operation_position` on live apply in `profile delete` JSON | Killed (`rc=1`) |
| `M7` | `apps/cli/src/profile-commands.ts` | Bypass `ProfileDeleteError` decoding in `profileDeleteFailure` | Killed (`rc=1`) |
| `M8` | `apps/cli/src/profile-commands.ts` | Resolve `profile delete <name>` by `id` only (drop `name` match) | Killed (`rc=1`) |

## L2 SURFACES integration review (§9)

- **`$server-core-structure`: PASS.** All production files stay under 600 lines (`command-names.ts` 36, `error-shape.ts` 114, `profile-commands.ts` 181, `profile-shape.ts` 186, `program.ts` 317, `reference.ts` 495), all discovery and Profile mutations route cleanly through `@todo/client-core` with `profile: null`, and zero `/Users/` machine paths exist anywhere in the diff. Minor non-blocking hygiene note: wrap `openDiscoveryScope` callers with `try { ... } finally { client.signOut(); }` during stack integration to match `scopedTask` / `withOwnerSnapshot`.
- **`$post-implementation-review`: PASS.** Matches candidate 15 (`d9a9ef9a:apps/cli/src/main.ts:2326-2441` and `help.ts:806-845`): adds `ProfileDeleteDetails` to `CliErrorDetails`, validates `LookupQuery15` before session read or connect, lifts `operation_position` only on live JSON `profile delete` (omitting it on `--dry-run`, Markdown/table, `profile list`, and `lookup`), pins all five published schema digests, claims all three `C05` rows lowering `pinnedGaps` `178 -> 175`, and kills `8/8` isolated Vitest mutants. Expected shared CLI registration/census overlap with `offer-p2-3c6f1786`, `offer-p2-90cc3111`, and `offer-p2-b335e62e` will be reconciled cleanly during post-hold stack assembly; packaged CLI binary checks (`read-only-home.test.ts`), differential `c15` runs, and `scripts/gate-clean-clone.sh` remain held under the §10 disk batch hold.
