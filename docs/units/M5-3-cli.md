# M5-3 Quick add CLI activation

`todo add --parse Buy oat milk 2031-02-10 p1 @Groceries '#errands'` joins the unquoted words and submits a Quick add read for the selected Profile. The CLI sends its request instant and time zone using the existing Add Interaction. It builds one ordinary Create from the returned draft. Explicit Priority, Project, Due and Scheduled flags replace draft values, including an empty Project or date flag. Explicit Tags append to the draft Tags. The CLI renders the ordinary Add result.

The Parse request maps the typed 422 to `invalid_args` and keeps the parser's message. Established scope and transport errors apply to other responses. A lost Parse response reports `server_required` with `Could not reach the Todo server.` A lost submitted Create response reports `write_outcome_unknown`. The CLI submits Create once.

The title-or-parse rule and the empty or oversized text check run before discovery. For an Add with a still-deferred Recurrence, the CLI checks explicit fields, Dependencies and Attachments before it refuses Recurrence. Empty parse text still wins over that refusal. The positional title route uses the same preflight and Create as before. The `--parse` help remains available. Recurrence belongs to M5-4 and Purge belongs to M6-3.

## Package identities

| Artifact | Source | SHA-256 |
| --- | --- | --- |
| Candidate 15 CLI | `d9a9ef9a8f7f1c49ba309025d33016471389669f` | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` |
| Candidate 15 server | `d9a9ef9a8f7f1c49ba309025d33016471389669f` | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Integrated rewrite server | `0956cf8ca9df8733e944e958d981466f248eee9d` | `12ae1cb2b4b08cb49110e34a00eade9f9749372b2f69856d52c8d3d25ac9972b` |
| Rewrite Engine | `0956cf8ca9df8733e944e958d981466f248eee9d` | `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` |
| Pre-activation CLI | `0956cf8ca9df8733e944e958d981466f248eee9d` | `b22cf50995511c0aedcf83e18052c85a2d487b3d21744f77be9e97f5ce81b3ae` |
| First activated CLI | `d8eb9342f821550880861b511e52e1bf6b9235a1` | `da157be075816e85b17677a4061e468151c9fbff649a649481c4c25ddf690c9f` |
| Replacement CLI | `04b50de00851a0dc0fef4c0668d107896135e4a3` | `480b94d9818a417041679fa4a236c1df47b206888c5b96e091066675af090b43` |

The work starts at the exact integrated ref. The merge that gated `reads.quickAdd`, `13806221fa0dc2c2c4d6b235ba1f484203e46233`, is an ancestor. Both activated CLI builds use the same integrated server and Engine bytes. The runner verifies the server's reported build, the CLI's `--version` bytes, and the entire served OpenAPI document against the checked-in contract. The served document SHA-256 is `e4970299b5bc2fe8d542ccfb69ac94ee25816a368ba9cbfebbe296253c631e20`. Its contract fingerprint is `57f8acea7191a61a5297644ae05a784551b594bf28cbeba552d26e9aa65d083d`.

## Stock CLI comparison

[cli-m53-quick-add.json](../../harness/scenarios/cli-m53-quick-add.json) has SHA-256 `870506057a2053ac2d842044e6f0a8c0cfafbd00ed59a0c1f8acc19ff461be5e`. Each build runs public `init` and `login` in its own scratch HOME, against its own owned server, using an inert passphrase and a separately named credential Profile. The runner saves setup separately in the log.

Both serial replacement pairs matched all 17 steps per build, with 12 literal Version witnesses and zero unexpected or unwitnessed differences. The only normalizations are 13 specific `generated_at` receipt clocks. Four created Task ids bind into raw Show table bytes. Four creation clocks bind to their own `updated_at`. The 12 Version witnesses require `entity_version: 1` and `row_version: 1` on candidate 15 and `version: 1` on the rewrite, with the opposite fields absent. Every other unbound field is compared exactly.

The first Add uses unquoted words and parses dates, Priority, Project and a deduplicated Tag. The next parsed Adds show explicit overrides, date and Project clears, additive Tags and the default Priority. The last Add uses a literal multi-word title whose date and Priority words remain in the title. Their exact Operation log positions are `initial:3` through `initial:6`. Nine invalid commands between the first two Adds leave their positions adjacent. The literal failures cover the title rule, empty and oversized parse text, whitespace, metadata-only text, duplicate Priority, an invalid hour and duplicate Dependencies. The duplicate Priority takes precedence over an explicitly invalid date.

Each replacement pair also records actual Markdown stdout from a successful parsed Add. A JSON Show supplies its id and timestamps for an exact byte check. The Add writes one `TaskCreated` at sequence 7. An invalid parsed Add exits 2 with empty stdout and exact Markdown stderr. Raw JSON, terminal bytes, exits and signals from the CLI remain in the per-build receipts. The four packets are in the worker's ignored `.scratch/evidence/M5-3-CLI/` directory.

| Raw receipt | SHA-256 |
| --- | --- |
| `replacement-pair-1-candidate-raw.json` | `b47470fa6818ae4ec2f78275d95c414f3bb275b94c2aa7b1d3cc58283d413e6d` |
| `replacement-pair-1-rewrite-raw.json` | `c88feac6e954e15de26c827cd0d19d0d61527011deddd153494d6e234b27bc04` |
| `replacement-pair-2-candidate-raw.json` | `15f67e28a637270d10afebdceaa8258659d851de1a83937d77d99f1fee8b8cb8` |
| `replacement-pair-2-rewrite-raw.json` | `989f1c3c6eb176d7db716847118008f3cf1104f362e5bd993a019b7a98112843` |

The paired results and setup logs are `replacement-pair-{1,2}.{json,log}`. Earlier genuine comparison packets for the first activated CLI have the `original-pair-` prefix. The complete M5-3 HTTP comparison is recorded separately. [Quick add HTTP comparison](M5-3-scenario.md)

## Packaged failures and writes

The pre-activation run passed public setup on the integrated server. Its grouped Add exited 2 with `not_yet_available`. A public List was empty, and the targeted activation assertion failed as intended. The original receipt is `targeted-red.log`.

L2's round-one review found that a valid parsed Add with Recurrence reached discovery. The worker's reproduction used an inert saved Session and an owned recording socket. The first activated CLI reached the socket and exited 1 with `invalid_response`. The replacement exits 2 with `Recurrence is not available in this build (M5-4)`. The socket records zero discovery calls, and no database is created. The proof also covers the empty text and duplicate Dependency precedence. See `deferred-round1-red.log` and `deferred-round1-fixed.log`.

The transport proof uses the compiled replacement CLI, the integrated server and a loopback proxy with a private fixture Session. It checks the actual bearer, selected scope, grouped text, clock and `Pacific/Kiritimati` zone. Parse and Create share the Add Trace and Action and have distinct Request ids. The Create payload shows the draft Tags before the explicit Tag input. Known 401, 403, 404 and 500 replies and a malformed 422 retain their established CLI errors.

The interrupted Parse records one Parse and zero Creates. The Task List stays empty. In the Create case the proxy waits for the real server to commit and return 200 before it interrupts the response body. The command reports the ambiguous outcome. The proxy records one Create, and public List and History show one new Task and one `TaskCreated`. The live Task has `version: 1`. Its raw History snapshot has `entity_version: 1` and `row_version: 1`. See `transport-replacement.log`.

L2 repeated the named Recurrence case on the replacement and observed exit 2, zero discovery and no database. L2's separate stock lifecycle exercised dates, explicit overrides and one `TaskCreated`. Both L2 runs released their groups and listener.

## Rule removals and gates

Each of the nine isolated variants compiled successfully and failed its intended assertion with proof exit 1. The build receipts in `mutants/` include the source and binary SHA-256 values. Each closed mutant and its Bun temporary was removed after the holder check.

| Rule removal | Observation |
| --- | --- |
| `quick-add-recurrence-preflight` | Discovery returned `invalid_response`, exit 1, in place of the M5-4 refusal. |
| `quick-add-422` | The exact parser message survived, but the CLI emitted `update_failed` instead of `invalid_args`. |
| `quick-add-read-interruption` | The interrupted Parse emitted `write_outcome_unknown`. |
| `quick-add-create-retry` | The proxy counted two Create dispatches after the lost reply. |
| `quick-add-tag-order` | The Create payload put the explicit raw Tag first. |
| `quick-add-clock` | The Parse clock fell outside the invocation window. |
| `quick-add-zone` | The Parse payload sent UTC in place of the requested zone. |
| `quick-add-override` | The two date clears restored the draft dates and failed the comparison. |
| `quick-add-parse-first` | The invalid explicit date displaced the parser's `Use one priority` message. |

The packaged CLI regression suite and the author's locked `pnpm check` exited 0. The logs are `packaged-regression.log` and `locked-check.log`. One early Oracle repeat hit a readiness race in the proof runner. It was stopped, its groups and listener ended, and the scratch root was removed with the bounded helper. The runner now yields while awaiting the readiness line even if the listener has already bound. Both replacement pairs completed with that fix.

## Replay

Set `TMPDIR` to the Darwin user temp directory. Use `pnpm install --offline --frozen-lockfile` for each build. Run `sh scripts/disk-guard.sh batch` immediately before each install, compile and proof batch. Build the candidate 15 CLI and server from the pinned source using that checkout's `scripts/compile.ts`. Set `TODO_BUILD_ID` to the full candidate source SHA. The [candidate build helper](../../harness/src/candidate15-build.ts) has the same clone, install and build commands.

Use `pnpm compile` on the integrated rewrite ref for the server and Engine. Compile `apps/cli/src/main.ts` with `scripts/compile.ts` at the replacement source ref. Set `TODO_BUILD_ID` to the full replacement SHA and supply the integrated server and Engine beside it. Pass the package directories to the runner below. It runs the five Node sandbox controls, uses port 0, and stops each owned process group before it releases the scratch HOME.

```sh
pnpm --dir "$PWD" exec bun harness/scripts/m53-cli-activation.ts \
  "$candidate_bin" "$rewrite_bin" "$cli_build" "$server_build" "$contract"
pnpm --dir "$PWD" exec bun apps/cli/test/packaged/task-cli.ts \
  "$rewrite_bin" "$rewrite_bin/todo" quick-add-transport
pnpm --dir "$PWD" exec bun apps/cli/test/packaged/task-cli.ts \
  "$rewrite_bin" "$rewrite_bin/todo" deferred
```

Run `apps/cli/test/packaged/build-task-mutant.ts <rule>` through the same Bun command for a rule removal. It restores the source after compilation. For an Oracle replay, supply the mutant build id as `cli_build` and append the absolute `m42-mutant` path. For a packaged replay, supply that path in place of `$rewrite_bin/todo`. Record the mutant's hash and exit. Check the closed file and its Bun temporary with `lsof` before removing each by its literal path.

To replay the activation red, pass the integrated ref's pre-activation CLI as the override and its source SHA as `cli_build`. Check the first rewrite step for exit 2 and the temporary M5-3 message.

## Independent review

On the original stock CLI `d8eb9342`, the L2 caller observed one socket discovery and `invalid_response`, exit 1, for a valid parsed Add with Recurrence. The identical caller on `04b50de0` observed zero discoveries, exit 2 and `not_yet_available` naming M5-4. It also checked that the database was absent after the refusal. A separate stock run on port 60885 exercised parsed Add, a refusal, a positional title, Show, raw History and logout. It observed the intended dates, explicit Project and Priority, both Tags and exactly one TaskCreated at sequence 3. All 11 groups from that run were empty.

L2 replayed the 68 original command outputs from the two replacement pairs through the integrated Oracle and checked the 16 accompanying terminal outputs separately. Each pair matched 17 steps per build and 12 Version witnesses. The four Show commands used the Task ids returned by their own Adds. The raw table bytes, exit codes and stderr matched. The four homes were gone and the receipts recorded 108 empty groups.

The first classifier accepted an unrelated Add flag in this Scenario. An independent negative test reproduced it. The integrated classifier restricts the 13 receipt clocks to the observed command arguments, credential selection and expected exit for each named step. Both retained pairs produced the same comparisons after the restriction. The clean-clone gate also passed on worker head `75a8aa270ca6acc70582e06a2e72af0a45daaf87`. Gate group 5108 and the other 22 groups were empty after the clone was removed.

## Proof levels and ownership

- Looks right in a capture. Raw JSON, table output and Markdown come from the actual packaged commands.
- Logic passes. The Scenario compares the full JSON structure, the terminal assertions check bytes, and the transport assertions count actual dispatches and verify public History.
- Used for real. The compiled ordinary commands created and read Tasks with authorized private Sessions in scratch homes. Owner use and paired timing are outside this slice.

The existing Add Interaction and Spans cover Parse and Create through their shared Trace. This change adds no Span names, Budget rows, dependencies, domain files or CLI friction entries. L2 owns the independent clean-clone gate, review verdicts, merge and plan updates.
