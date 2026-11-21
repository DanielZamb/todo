# M5-4 CLI recurrence activation

The CLI starts from `c5fe8dc5c207f1cb6785a0972c6a61f6b59a7f4c`. The base includes ordinary Quick add, the three stock Series operations, and the `tasks.setRecurrence` extension at `507448791d52d11d64dbfc41b8b077ad84e4c75f`. The request-path commit is `89566d364e800f828dd2a13a160117078e6857f7`, tree `984045c680716760a03150a0764bac5c643bf9b7`. [Platform contract and proof](M5-4.md)

## Command routing

Literal and parsed Add with a nonempty recurrence rule use `tasks.createSeries`. An omitted or empty recurrence flag uses `tasks.create`. The CLI checks the title-or-parse rule and parse text first. The existing preflight retains explicit field, Dependency, and Attachment checks. Explicit flags override the Quick add draft, and explicit Tags append to draft Tags.

In independent review round 1, candidate 15 reported a missing title for `--parse p1` before checking the recurrence flag or duplicate Dependencies. The request-path proof build inherited the earlier deferral's preflight order and reported the recurrence or Dependency error first. Parsed Add now completes the Quick add read before it checks the write flags. The packaged test checks both mixed-invalid cases, plus valid parse text with duplicate Dependencies, and verifies that each has one Parse request and zero writes.

The corrected request commit is `21cabf47e8947cf0a51d82b6a1fe83d4235a8a04`. L2 reran the unchanged four-case caller against candidate 15 and the corrected CLI. The four outcomes matched and the Lists stayed empty. The red receipt SHA-256 is `cd2123fc39276d9b6e26db5d0d8d880c9317093d5e62f06f4e34808a1953c28e`. The corrected receipt SHA-256 is `d9a78b5fa45bb79f252796d865c02831a920fd5b65e60ea07c25145a9923a583`. The independent rerun cleared 25 groups, two ports, and both roots.

Edit with an omitted recurrence flag uses `tasks.edit`, including on an Occurrence. Any explicit recurrence flag uses `tasks.setRecurrence` with the expected Version and the full edit patch. An empty argv element sends null, even as a repeated detach. A nonempty flag must decode as a rule. The server resolves the Series associated with the selected Task, including an existing tombstoned Series. This matches candidate 15's ordinary Edit. History uses the existing raw History read. Purge remains deferred. [CLI dispatch](../../apps/cli/src/task-writes.ts)

A stale write returns the current Version. A lost response after dispatch returns `write_outcome_unknown`. A following authorized Show and History establish the outcome. The CLI dispatches the write once.

## Request-path proof

The worker's receipts and rerunnable probe source are under `.scratch/evidence/M5-4-CLI/`. Builds use Bun 1.4.4 and frozen, offline dependencies. Each live run verifies product identities and the §5 controls before running the compiled products in private homes. The rewrite uses SQLite Engine 3.54.1.

| Run | Exit | Receipt |
| --- | --- | --- |
| Baseline compile | 0 | `base-compile.log`, `base.json` |
| Pre-fix CLI and early typed caller | 0 | `prefixed.log`, `prefixed-public-caller.json`, `public-caller.ts` |
| Locked `pnpm check` on the committed request path | 0 | `write-check.log` |
| Locked `pnpm check` after the precedence fix | 0 | `precedence-check.log` |
| Stable packaged recurrence and preflight | 0 each | `write-stable.log`, `write-deferred.log` |
| Packaged detach-route mutant | Build 0, proof 1 | `detach-mutant-build.log`, `detach-mutant.log` |

At 17:32:50 -05 the baseline CLI returned exit 2 and `not_yet_available` for a Version 1 attach. Its History still contained one committed Create at sequence 3. An independent typed client on the same private server attached the rule, received a 409 on a stale write, and read the current Version 2 through Show. It discarded the reply to a subsequent committed PATCH. The client reported `write_outcome_unknown` after one dispatch. Authorized Show read Version 3 and the same Occurrence, and History showed three committed entries and one rejection. Nine groups, one listener on port 49652, and the scratch root cleared. The server exited 0.

The stable request test pins both Add routes and their payloads, field precedence on parsed Add, ordinary Edit on an Occurrence, and Set recurrence on both an ordinary Task and an existing Occurrence. It observes a stale Conflict, an interrupted committed PATCH, the authorized recovery read, and two literal empty-argument detaches. It asserts Version changes and raw History across the committed and rejected edits. An earlier proxy buffered SSE to the end of the stream. The proxy now passes Bootstrap chunks through before the CLI closes the stream. [Packaged proof](../../apps/cli/test/packaged/task-cli-recurrence.ts) · [Friction log](../../possible-improvements.md)

The mutant sends null through ordinary Edit. The test fails at the first detach because Version 5 still carries the Occurrence. The mutant binary SHA-256 was `eaff026456981966a3ccba350a46f12937c70766834a57eca2ce31da6c286e1d`. The last request-path run ended at 17:40:47 -05. Its batch census found 44 empty process groups, closed ports 51574, 51579, 51607, and 51611, and three absent scratch roots. The mutant and closed Bun temporaries were removed. See `write-stable-census.json`.

The fixed precedence run exited 0. The old-order mutant built with exit 0 and failed the packaged test with exit 1 at the first mixed-invalid input. Its SHA-256 was `9610094c5707cadd6961fa626e93fe90ef2ab52b7cde0253bb53562bf1cd032c`. This round ended at 17:49:59 -05. The outside census found 27 empty groups, closed ports 53516, 53519, 53549, and 53552, and two absent roots. See `precedence-stable.log`, `precedence-mutant.log`, and `precedence-census.json`.

| Stable request artifact | SHA-256 |
| --- | --- |
| CLI | `8cc5d60d65c05bf03aac98409fba2a8acb1df1558ddb7a1387a3bc42c055c801` |
| Server | `3a2e7d6705c3f4cbc7e14b2e8480f61dc1cb1958fabaf0ea5b1868dd26fa579b` |
| SQLite Engine | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |

The round 1 replacement CLI SHA-256 is `dc086a4aa5178f0b820d481c9cdab9d22137c3c73050bda28c26d8da5cf0cd50`. Its server SHA-256 is `364218edc5e4122ff32dbd53a5921199679e981df28e05a71b1b69ed796ba996`. The Engine bytes match the original request build.

## Stock comparison

The canonical `cli-m54-set-recurrence` Scenario and classifier are at `9a93be3af8d424f346cad92a2036dd0d60759e4c`. PLATFORM ran the exact clean-clone gate with exit 0. The Scenario has SHA-256 `e19bc9c83350ab3f30ce6aa13c191498681213dbf7b3fe307d9fd237be129711`. It captures all five raw History entries after seven stock CLI requests per build. The attach argument is 88 bytes and parses as the literal COUNT=2 rule. The detach steps each carry a literal empty argument.

The candidate recording in `M5-4/cli-set-recurrence-proposal` has 30 verified manifest members and manifest SHA-256 `34078be1512acab789af23ffc0ef448d04a92fc55b4118c43bae13777a782b1a`. The four-write typed client archive `M5-4/extension-client-50744879` has 21 verified members and manifest SHA-256 `f9251782a8765943e6cb85cf45d7574d3f2dc488e86dc079b013af5c92a33a71`. The live-rule successor proof uses the separate 28-member `M5-4/c15-arbitrary-successor-read` archive with manifest SHA-256 `631c5b76842093fa8bc2c82acb7228d16c68cc43d61317ff2c18e3976d748653`. [Canonical Scenario report](M5-4-scenarios.md)

The CLI needs the authorized live Series definition to render recurrence and Series id after a write. The two shipping pairs await the integrated producer and shared client-core selector. The request-path evidence supports **logic passes** for CLI dispatch, CAS, and lost replies. The full output capture, hands-on use, and rendered Budget measurement await separate proof. The existing CLI Add and Edit Interactions share their Traces with `tasks.createSeries` and `tasks.setRecurrence` and use the established Budget rows.
