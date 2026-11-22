# M5-6 canonical Scenario, opposed Oracle and Ledger credit

SURFACES wrote the harness side of M5-6 (Task `6ca62e8c-0be4-43aa-9055-a4c6279fd482`): one canonical Scenario for CLI Review, Export and Obsidian sync, its classifier, three Task Version witness specs, an opposed Oracle run on both compiled builds, and the Ledger credit that run supports. The product report is [M5-6.md](M5-6.md).

## The Scenario

[cli-m56-review-export-obsidian.json](../../harness/scenarios/cli-m56-review-export-obsidian.json) has 48 CLI steps. The first 41 are the approved outline, in order:

- the empty baseline: `empty-review-weekly`, `empty-export`, `obsidian-empty`;
- the setup writes: `add-late`, `add-due`, `add-scheduled`, `add-weekend`, `add-afterweek`, `add-fresh`, `add-closed`, `complete-closed`, `add-deleted`, `delete-task`;
- `pre-list`, `pre-history`;
- `review-{daily,weekly}-{md,table,json}`;
- `export-all`, `-today`, `-weekly`, `-project`, `-wrong-case-project`, `-id`, `-jira-table`, `-jira-to-file`, `-project-to-file`, `-invalid-scope`, `-missing-exact`, `-empty-id`;
- `obsidian-dependent`, `-existing-first`, `-existing-again`, `-empty-vault`, `-absolute-file`, `-relative-escape`;
- `post-list`, `post-history`.

The step ids `add-weekend` and `add-afterweek` are lowercase because a Scenario id may not contain capitals. Those 41 steps make 16 private-file observations: eight steps, each with the file before and after.

Seven steps follow, so no earlier expectation moved:

- The Version 2 block, which the Ledger's Task Version rows ask for: `version-two-edit` brings the Fresh Inbox Task to Version 2, `version-two-review-daily`, `version-two-review-weekly` and `version-two-export` read it again as JSON, and `version-two-confirm` writes with `--expected-version 2`.
- The defaults, which the command rows ask for: `review-daily-default-format` runs `review daily` with no `--format`, and `export-all-defaults` runs `export` with no `--scope`, `--template`, `--format` or `--output`. Both print Markdown. The Review keeps its Scheduled rows in Task id order. The export lists Tasks in planning order, with `Depends on:` naming plain ids.

The file is 48 steps, 1,677 expectations, 32 captures, 40 normalizations and 258 literal Ledger witnesses. Its formatted SHA-256 is recorded in the run tables below.

### Replayable on any day

D and the Honolulu due instant are run-time values. No tracked expectation names a calendar day, an instant, an absolute path or the clock time 23:55. A test scans the file for each.

- The caller derives the days with `derivePlanning(now, zone)` ([m56-planning.ts](../../harness/src/m56-planning.ts)): D-1, D, D+6, D+7, the due input `D 23:55 -10:00[Pacific/Honolulu]`, and its stored form D+1 09:55:00Z with and without milliseconds. It refuses to start with fewer than ten minutes left in D, or with fewer than ten minutes before the due instant.
- The first step reports them as `/planning/*`, each a capture the registry checks equals the caller's own value. Every argv slot and expectation that shows a day or the instant binds to those captures. Markdown `due:` labels are `bytes` expectations whose only literal text is the label.
- The driver ([m56-driver.ts](../../harness/src/m56-driver.ts)) records the time zone, start and end of every process. It throws unless the whole process lay inside Planning day D, in the run's zone, and ended before the due instant. A run that crosses midnight fails; it cannot match. It also proves the receipt clock and every note stamp lie inside the process interval, that a JSON export file is its own stdout, and that a refused destination stays absent.
- The harness sessions pass no `TZ` to the CLI children, so the CLI uses the host zone. The caller derives D with `Intl` on the same host and the host zone, America/Bogota (-05:00), is recorded in every run. The CLI child's own view of its zone is not observable cheaply. A wrong zone fails the day-bound expectations on both builds, so it cannot match.
- `m56-scenario.test.ts` replays the Scenario with the real driver and registry against a model CLI on three days and zones: Bogota on 2026-11-21, Madrid on the leap day 2028-02-26, and Kiritimati, a UTC day ahead. Both builds pass, and `runOracle` returns `matched` with 258 witnessed differences and no unexpected one. The same test fails when the CLI believes it is another day, when a process crosses midnight (an `incomplete` Oracle), when Markdown rows or the default export leave their order, when a Mermaid node takes the wrong rank, and when a stamp lies outside its interval.

### Order that follows random Task ids

Both builds order Review rows within a group by Task id, and Mermaid nodes by Task id. The ids differ per build, so no literal text can express it. [scenario-bytes.ts](../../harness/src/scenario-bytes.ts) extends the `bytes` expectation, with all row and node text staying literal in the Scenario:

- `{"sorted": [{"key": <binding>, "parts": [...]}, ...]}` joins its items in ascending code-unit order of each key's bound string.
- `{"rank": <binding>, "among": [<bindings>...]}` is a key's index in the sorted keys of its own set.

Load rejects a repeated key in a block or an `among` list, a key bound at a later step, a key not listed in that step's `capture`, and a rank key outside its set. At run time a key that is not a string, or two equal key values, are `binding` failures; a swapped key or a wrong rank is an `assertion` failure. Seven expectations use it: the Markdown reviews (daily and weekly), the daily default, and the note's Mermaid block in four forms (the default note, the first write to `Plan.md`, and its before and after on the second).

Both builds' comparators, cited from source:

| Build | Rows in a Review group | Mermaid nodes and edges |
| --- | --- | --- |
| Candidate 15 `d9a9ef9a` | code units, `packages/domain/src/presentation.ts:370` | `localeCompare`, `packages/domain/src/graph-mermaid.ts:15`, `:22`, `:30-31` |
| Rewrite | code units, `packages/domain/src/queries/review-tasks.ts:27` | `localeCompare`, `packages/domain/src/graph/mermaid.ts:17`, `:27-28` |

The Scenario sorts by code units. The two orders agree on canonical lowercase UUIDs: the hyphens sit at the same offsets in every id, so the first difference is always a hex digit, and `0-9` sorts before `a-f` in both. [m56-id-order.test.ts](../../harness/test/m56-id-order.test.ts) proves it in Bun, the compiled runtime, over all 256 digit pairs and 3,000 random UUIDs.

Tests that read `bytes` expectations, all passing with the extension, plus the full suite: `oracle-task-id.test.ts`, `oracle.test.ts`, `m61-attachments.test.ts`, `m62-bulk.test.ts`, and the Scenarios `cli-m53-quick-add.json` and `http-m62-import.json` they run.

## The classifier

[oracle-m56-steps.ts](../../harness/src/oracle-m56-steps.ts) lists the 48 steps: argv, bound slots, output mode, exit and driver metadata. [oracle-m56.ts](../../harness/src/oracle-m56.ts) classifies against it. A rule applies only to a step that matches its plan exactly: same argv, same bindings, same expected exit, same surface. A test changes each of those and finds every rule refused. Hooks in `oracle-volatility.ts` are three lines beside the M5-4 ones.

| Class | Path | At step | What proves it |
| --- | --- | --- | --- |
| Normalized | `/output/value/generated_at` | each of the 37 JSON-output steps | an RFC 3339 UTC instant; the driver proves it lies in the process interval |
| Normalized | `/m56/files/defaultNote/after/parts/lastSynced` | `obsidian-dependent` | an instant; the driver proves it lies in the interval and is not past the receipt clock |
| Normalized | `/m56/files/existingNote/after/parts/lastSynced` | `obsidian-existing-again` | the same |
| Normalized | `/output/value/task/updated_at` | `version-two-confirm` | an instant; no later reply shows it |
| Captured | `/planning/{before,today,weekEnd,afterWeek,honoluluInput,honoluluStored,honoluluStoredMs}` | `empty-review-weekly` | equal to the caller's derived value |
| Captured | `/fixture/root`, `/fixture/refusedDestination` | `empty-review-weekly` | the canonical root the session owns, and that root plus the literal `private-note.md` |
| Captured | `/output/value/task/id`, `.../created_at` | each of the 8 Add steps | a UUID, an instant |
| Captured | `/output/value/task/updated_at` | `complete-closed`, `delete-task`, `version-two-edit` | an instant |
| Captured | `/m56/exportScope` | `add-due` | `id:` plus that receipt's own Task id |
| Captured | `/output/value/entries/0/actor` | `pre-history` | 32 lowercase hexadecimal characters |
| Captured | the `lastSynced` stamp | `obsidian-empty`, `obsidian-existing-first` | an instant; the next sync's note shows it |
| Tied | `updated_at` to `created_at`; `completed_at` and `deleted_at` to `updated_at`; `/m56/day` to `/planning/today` | Add, Done, Remove, first step | equality inside one reply |

Everything else, including every Task title, status, priority, Project, Tag, order, count, byte of Markdown, table row and file boundary, is a literal expectation. Absolute paths appear in expectations as the captured root plus literal `/vault/Todo/CLI Tasks.md` or `/vault/Plan.md`.

### Three Task Version witness specs

Each row also needs a Task at Version 2 and a write with `--expected-version 2`, which the Version 2 block shows; the stale refusal is compared separately in the M4-2 and M1-9 rows. `taskVersionCli` gained an optional argv prefix so `["review","daily"]`, `["review","weekly"]` and `["export"]` match the command, never a neighbour. Each row witnesses `/output/value/tasks/0` through `/6`, for JSON output with exit 0, and an index applies only when the step also expects more Tasks than that index.

| Row | Prefix |
| --- | --- |
| `cli.task-version.review-daily.tasks.item` | `review daily` |
| `cli.task-version.review-weekly.tasks.item` | `review weekly` |
| `cli.task-version.export.tasks.item` | `export` |

`cli.task-version.list.tasks.item` gained a second arm for `pre-list` and `post-list`: indices 2 to 6, only when the step id is exactly one of those, its argv is exactly the M5-6 JSON List argv, it expects exit 0 and seven Tasks. The existing arm is unchanged and M5-2's refusal of index 2 still holds.

## Parity defect found by the Oracle: the Done receipt

The first canonical comparison of the stock outputs showed that candidate 15's `done` reply carries `depends_on`, `blocks`, `ready`, `blocked` and `remaining_energy`, and the rewrite's did not. No earlier Scenario had a Dependency in the Profile when it closed a Task.

Candidate 15's rule at `d9a9ef9a`: `readTasks` (`packages/domain/src/commands.ts:266`) builds the Profile graph and passes it on when `graph.edges.length` is non-zero (`:309`). `filterTaskRecords` decorates every record from it (`task-filters.ts:164-172`) and `taskView` copies the five fields (`presentation.ts:54-60`). `edit`, `done`, `cancel` and `reopen` print that view of the Task as the Store stands after the mutation, from a read made after `mutateTask` (`apps/cli/src/main.ts:1554`, `:1600-1601`). `add` prints the raw create result (`backend-command.ts:66-82`) and `rm` the raw Task (`main.ts:1583-1585`), so neither carries the facts, and a Profile with no Dependency shows none. The rewrite's read paths already have this rule, in `enrichTaskListRows` (`list-tasks.ts:89-112`).

The reproduction was the archived stock run on a compiled rewrite built from `ec91035d`, whose `apps/cli`, `packages/client-core`, `domain`, `contract`, `store` and `apps/server` are unchanged at the fix's parent. The packaged caller's new literal assertion, run on that binary, failed on the Done receipt with every field `undefined` (`red-done-receipt.log`, SHA-256 `1e3685f012adae199db36a37365a4363597206650e7ec1f11e88331b550de30f`, exit 1, at `task-cli-planning.ts:161`).

The fix is `taskWithGraphFacts` in client-core, which calls the domain's own `enrichTaskListRows`, and `receiptView` in the CLI, which uses it only when the receipt's cut holds the write: its copy of the Task has the reply's Version, and when the reply names a position in the cut's generation, the cut is at or past it. Otherwise the receipt stays plain. The write path is unchanged: the receipt reuses the one `writeReceiptCut` read and its two attempts within one second.

The L3 ruled that a degraded receipt now also omits the five facts, under the same approved difference `cli.series.enrichment-unavailable`. The fixed line is `enrichment_unavailable: recurrence and graph facts omitted (server <status>)`, or `(server unavailable)` with no status. The Ledger row, the three packaged witnesses and the current-behaviour sentences in the M5-4 reports use it. The two M5-4 sentences that describe what recorded runs printed keep the old text `recurrence omitted`, so a search for that phrase finds them and only them; each M5-4 report says the wording changed on 2026-11-21.

## Mutants and exit codes

Each mutant ran alone in the worktree, changed one rule, ran the focused test files, and was restored with its hash checked. Every record has the source and mutated SHA-256, the exit code and the failing assertions, under `.scratch/evidence/M5-6/harness-work/`.

| Record | Rule | Runs | Exit 1 |
| --- | --- | ---: | ---: |
| `mutants-sorted-bytes.jsonl` | the sorted and rank language | 11 | 10, and one first run at exit 0 |
| `mutants-witness-specs.jsonl` | the Review, Export and List witness specs | 14 | 14 |
| `mutants-done-receipt.jsonl` | the graph facts and the cut-holds-write rule | 11 | 11 |
| `mutants-m56-harness.jsonl` | planning, driver, steps, classifier, default steps | 33 | 31, and two first runs at exit 0 |
| `mutants-leak-fix.jsonl` | the on-demand runner's server stop and its ownership checks | 5 | 5 |

Three first runs survived and a test was strengthened for each: a sorted key that nothing else mentions, a final-instant stamp check, and a too-short or too-long hexadecimal actor. Each is red in the record's later row.

## The Oracle runs

### Builds and conditions

| Build | Source | todo SHA-256 | todo-server SHA-256 |
| --- | --- | --- | --- |
| Candidate 15 | `d9a9ef9a8f7f1c49ba309025d33016471389669f`, the archived independent build | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Rewrite, fix build | a fresh `git clone --no-hardlinks` at `143cf7ace9c1ff3fc8323cbb1986b433d731e148`, compiled offline from a clean tree. Apps and packages are identical at the head the runs used (`5c4ed2fd`). | `d74ea981ec0b82574c685eee834122b871f8e655f1f361c2ad8bc0f63c3b7b23` | `36cc06b7d490c0861a462026981930b73b66f08099bdfb1882d2f7b6e736013f` |
| Rewrite, pre-fix | the archived `ec91035d1fbf58db73765c325462eaae8543aa54` build, whose product source equals the fix's parent | `44b28a8670ab913f75a756d976cb1c35f326dd5d3c4b7ccda2bb058a028e749e` | `025f1e0b1a3c94c7689ac13773a31e341d1fda1dc1f23f896b6a7c53b6c09452` |

The engine library is `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` in both rewrite builds. Every run was under the §5 profile with its five controls, which both runners proved before the first command, in disjoint scratch Stores and vaults, serially, with candidate 15 first. Setup per build was the public `init` and `login` with the passphrase on stdin, then the Scenario. The host zone was America/Bogota, -05:00, with `TZ` unset, and the Planning day was 2026-11-22. The caller refused to start unless ten minutes remained in the day.

### Runs

The Scenario's formatted SHA-256 is `73ad5cd84908a87f8fb28fe3c717e0527d4ac9698af6b1ba64d3467d5c253038` for every run below except the first, which used `30442380f395380736628a9d074183b4b42830c9df8700c04ee65dfaff30ea87`, the 48-step file before the note-order correction.

| Run | Rewrite | Verdict | Candidate | Rewrite | Result SHA-256 |
| --- | --- | --- | --- | --- | --- |
| `red` (00:01:07) | pre-fix | incomplete, exit 1 | failed at `obsidian-dependent` after 34 steps | failed at `complete-closed` after 11 steps | `2094867ed362f43739c71bc60e66f81afcaa0c6c239875c780fd4df1f632b550` |
| `probe1` (00:01:45) | fix | matched | 48 of 48 | 48 of 48 | `f8d27d9310dc36355e123b36706f3a9d64ab47df2015298a27c72fc347af2817` |
| `red2` (00:02:51) | pre-fix | incomplete, exit 1 | 48 of 48 | failed at `complete-closed` after 11 steps | `30c349d386a8fa50ad97fc50475101669514a7a329897a88ddee751c34e5ea9c` |
| `green1` (00:03:06) | fix | matched, exit 0 | 48 of 48 | 48 of 48 | `33e50c71f452a8842c26d8722ea5dfb60ebb6de0ae5e09403121c0b451816743` |
| `green2` (00:03:25) | fix | matched, exit 0 | 48 of 48 | 48 of 48 | `e9b73c08f8e5e7db1b8fd7c9cb544a055b87d46a475f70bd11762e2f6a79c4ce` |

Each matched run shows 258 Ledger witnesses, 289 differences bound by byte expectations, 25 captures, 10 equalities and 40 normalizations, with no unexpected difference and no unwitnessed witness. Its two builds printed different ids, instants and roots, and the same text everywhere else. The red run's rewrite failed on exactly the six facts of the Done receipt, `depends_on`, `blocks`, `ready`, `blocked` and `remaining_energy.energy` and `.unweighted`, each missing. That is the parity defect above, found by the Oracle and closed by the fix.

### What the first run found

The Scenario's first compiled run (`red`) failed on candidate 15, not on the rewrite. A note lists its Tasks in planning order, and only its Mermaid nodes follow Task id order, but the Scenario had wrapped the note's rows in a sorted block too, as it had for Review groups. The replay test could not catch it, because its model CLI is built from the Scenario's own expectations. The stock output could. The correction (`5c4ed2fd`) sorts only the Review rows, the default review and the Mermaid nodes, and a test counts the sorted blocks at each step. That test is red on the previous Scenario. `probe1`, run on the corrected but uncommitted file, matched, and its two new default steps matched candidate 15's real output on the first try, so their derived bytes needed no change. The three runs after it used the committed tree.

### Packaged compiled callers

| Caller | Build | Result | Log SHA-256 |
| --- | --- | --- | --- |
| `task-cli.ts <bin> planning`, the new Done assertion | pre-fix, 23:36 | exit 1, failing at `task-cli-planning.ts:161` with all five facts `undefined` | `1e3685f012adae199db36a37365a4363597206650e7ec1f11e88331b550de30f` |
| the same | fix | exit 0 | `7fb39c10c78d00a03369c15381e6479734d8f19d0ebe0e2c3aeffbc20eb51dbc` |
| `task-cli.ts <bin> recurrence`, including the write-enrichment witnesses for a 200, a 409 and no status | fix | exit 0, six lines `enrichment_unavailable: recurrence and graph facts omitted (server …)` | `4871c8eac6c3d71ebb87dd092e348ee8ce9d60d072eb9ebf09346f065a74c627` |

### Census

Every group each run reported ended with remaining 0 and unreaped 0, and candidate 15's listener ports 59577, 59667, 60056, 60127 and 60234 closed. Port 14310 had no listener before the first run and after the last. The owner's own server, pid 605, was never touched.

The census found a harness defect. After the five rewrite runs, five detached `todo-server` processes were left, one per on-demand session, in groups of their own. Each had started inside a run window from this worktree's build paths, with its working directory in a removed `todo-on-demand-session-*` root and a loopback port still open. The run that found it was the first one (`red`), and the five accumulated across `red`, `probe1`, `red2`, `green1` and `green2`. They were started by the CLI on demand and so by these runs. They were stopped by process group, and `ps` and the five ports confirmed it. The cause and its fix are in the next section.

## Credited rows

Credit counts only from the two matched runs above, `green1` and `green2`, which include the two default steps. The rows follow commit `431f2ad8`: the Scenario id cell of each row becomes `cli-m56-review-export-obsidian`, and `evidence.json` gets a candidate and a rewrite entry citing this report and both result hashes.

| Rows | Policy | What the runs showed |
| --- | --- | --- |
| `cli.command.review`, `review-daily`, `review-weekly`, `export`, `sync`, `sync-obsidian` | parity | Markdown, table and JSON reviews with their groups and order; every export scope, both Jira outputs, a JSON file; the Obsidian sync to the default note, to an existing note twice, and its refusals; the Markdown defaults with no `--format` and no `--scope`, `--template`, `--format` or `--output` |
| `cli.flag.export.scope` | parity | all, today, weekly, an exact Project, an exact id, an unknown scope refused with exit 2, an empty id refused, and a missing exact id with exit 3 |
| `cli.flag.export.output` | parity | `./export.md` and `./export.json` written, the JSON file byte-equal to its stdout |
| `cli.flag.sync-obsidian.vault` | parity | `./vault` resolved, an empty `--vault` refused with exit 2, a `--file` outside it refused |
| `cli.flag.sync-obsidian.file` | parity | `Plan.md` written twice, an absolute path and `../private-note.md` refused with the private destination left absent |
| `cli.task-version.review-daily.tasks.item`, `review-weekly.tasks.item`, `export.tasks.item` | approved difference | seven Tasks at `tasks/0` to `tasks/6`, each with `entity_version` 1 and `row_version` on candidate 15 and `version` at the same number on the rewrite, then the Version 2 block and a write with `--expected-version 2` |
| `cli.series.enrichment-unavailable` | approved difference | its rewrite citation is refreshed to the packaged `recurrence` run on the current text |

Not credited, with the reason:

- `cli.flag.*.format`, `.profile` and `.credential-profile` for these commands: each row's text also requires refusing a duplicate selector or format, or running with the selector omitted, and this Scenario runs neither.
- `cli.flag.export.template`: the row also requires that JSON keeps its data shape with a template, which no step runs.
- `cli.task-version.list.tasks.item`: its seven-Task witness arm is in place and tested, but the Version 2 block does not run `list` afterwards, so the row's "edit to Version 2 and then write with 2" is not shown for List. It stays with M5-2.
- `cli-argv.tsv` has no row for these commands.

The Scenario id cell and the evidence entries are in the credit commit.

## The cleanup leak in the on-demand runner

The Oracle runs found a harness defect. The census after the first batch showed five detached `todo-server` processes, one per rewrite session (`red`, `probe1`, `red2`, `green1`, `green2`).

`withOnDemandCliRunner` stops a CLI session's detached groups through the launch file descriptor each command inherits. The rewrite CLI starts its server with `siblingServer`, whose `stdio` is `["ignore", "ignore", "pipe"]`, so the server inherits no descriptor and the runner never saw it. The earlier lifecycle test only used a fixture that inherits the descriptor on purpose. The leaked servers ran on after their scratch roots were removed.

The fix is harness-side and the product CLI's spawn is unchanged ([session-servers.ts](../../harness/src/cli/session-servers.ts)):

- It finds a session's server by evidence the session owns, never by name or a `ps` pattern: the server holds the session's own database file open for as long as it runs. A database that was never created, or a server that has exited, means no holder.
- Before it signals, it re-checks that the root is the directory the run allocated: identity, canonical parent and prefix, through the existing `cleanup.childDirectory`. The database must sit directly in that root.
- It signals a group only when `verifyGroup` passes, so no group is the supervisor's or a system group and every member holds the database, and every member's working directory is the root or inside it. The check is by path segment, so `/rx` is not inside `/r`. `cleanup.root` is canonical by construction (`ownCleanup` refuses a root whose real path differs), and a test asserts that `lsof` reports the same canonical working directory.
- It stops the group with `stopGroup`, which asks ownership again before it sends SIGKILL, and repeats until nothing holds the database. It runs before the root is removed. A refusal is a `ScratchCleanupRefused` that preserves the root, like the launch census.
- `owned-groups.ts` exports the helpers it already had and moves its `ps` census into `groupMembers`, with the same code and messages. The exiting-member retry of `ownsGroup` is unchanged, and the new check has the same 200 ms retry for a member that `lsof` loses while `ps` still sees it.

[session-servers.test.ts](../../harness/test/session-servers.test.ts) has six tests that bind no control listener: the verification cases with literal pids and directories; a real detached holder stopped with group evidence `[pid, 0, 0]`, its root then removed; a foreign holder under another root left alive; a holder of the session's database working outside the root, refused and left alive; a group with a member that does not hold the database, refused and left alive; and a database outside the root, refused. [session-servers-lifecycle.test.ts](../../harness/test/session-servers-lifecycle.test.ts) runs a fake CLI whose server inherits no descriptor, with a foreign server under another root alive throughout, and asserts the server holds the session's database while it runs, is gone afterwards with its group at zero, the root is gone and the foreign server is untouched. Five source mutants are red, each with its own record row: the working-directory check, the holder-completeness check, skipping the stop, stopping without the ownership check, and accepting a database outside the root.

Two designs failed before this one, both under the lease, and the failures are why the real compiled CLI was run again:

- The first design identified the server by the Unix socket `<database>.sock`. The lifecycle test failed twice: its fixture started two servers that both bound that one path, which the product never does, and then, with one server, it passed.
- The first compiled re-run of the Oracle on that design matched, but `ps` then showed one `todo-server` left. The product's server publishes `<database>.sock` as a hard link to a socket it bound in a staged directory (`<root>/VMK-/s`), and `lsof` matches that socket by the staged name, not the published one. The unit test had held a socket at the published name, so it could not see the difference. The server was stopped by process group and the design moved to the database file, which the real server holds open (descriptors 6, 7, 8 and 9 in the leftover's `lsof`).

Receipts for the final design, all under the lease, on commit `cda8e691`'s tree with the fixture and test edits that this commit adds:

| Run | Result |
| --- | --- |
| `session-servers-lifecycle.test.ts` | exit 0, 1 test |
| `cli-lifecycle.test.ts` (the existing on-demand lifecycle) | exit 0, 2 tests |
| `process-group.test.ts` (the existing EPERM and exiting-member cases) | exit 0, 3 tests |
| Oracle on candidate 15 against the rewrite built from `9ef26d5f` (todo `b9993d519df511110789aba6fab5117c4214b6c952e43167e84d7e6553ed9d49`, server `3dd566d1132412cef00d6aeaea0827c8147b7647c36930990987ed77d837ef0f`) | `matched`, exit 0, 48 of 48 on both builds, 258 witnesses, no unexpected or unwitnessed difference, result SHA-256 `d4d156497c17ce283dce9b7953bf162cdffd96f01afba4a2c935cbe42c30d236` |

After that Oracle run, `ps` showed only the owner's own server, no `todo-server` from this worktree's paths, no `todo-on-demand-session` root in the temp folder, and no listener on 14310. The run reported 106 group stops against 105 before the fix: the extra one is the rewrite server's.

Running the full harness unit suite outside a lease also bound the 14310 control listener twice while another unit held it. Seven of its files call `proveIsolation`, and at 00:06:42 one of those runs coincided with another holder's controls. The friction log entry 29 records it with a fix.

## Structure and post-implementation review

**Server-core-structure.** One job per file: `scenario-bytes.ts` owns the byte-expectation language, load checks, run-time resolution and Oracle sources, and `scenario.ts`, `scenario-runner.ts` and `oracle-rules.ts` only call it. `m56-planning.ts` is pure; `m56-driver.ts` is the process and files; `oracle-m56-steps.ts` is the plan; `oracle-m56.ts` classifies; `oracle-m56-reads.ts` holds the step predicates the witness specs share. Commands and queries stay apart: the driver reads the Planning day and the files and writes only the seed. There is one owner per invariant: the edge gate that decides when facts appear lives in the domain's `enrichTaskListRows` and nowhere else, and the CLI adds only the rule that its cut must hold the write. `session-servers.ts` has the one job of finding and stopping a session's server by evidence the session owns, and `owned-groups.ts` keeps the launch census. One file is over 600 lines: `harness/src/oracle-volatility.ts`, 757 lines (731 before M5-6; this unit added 26 in the three hooks). It holds the registration of every Scenario family, which are separate concerns, so a split is warranted. The L2 filed P2 Task `f274155c-8fa5-4a5d-917e-11e011b85098` for the split, and this unit does not do it. Every other file this unit touches is under 600 lines; the largest of the new ones are `oracle-m56-steps.ts` at 312 and `m56-driver.ts` at about 270.

**Post-implementation review.** Complete: all 41 approved steps, the Version 2 block, the two default steps and 258 witnesses, run on two compiled builds. Usable by a new caller: `derivePlanning`, `m56CliDriver` and one session field are the whole surface, and the Scenario names no day. Form follows function: the sorted block states the product's order rule as data. The abstraction's four qualities: simple, since a block is a key and its parts; sound, since a duplicate, late or uncaptured key cannot load; instructive, since each load error names the key; composable, since `rank` works inside and outside a block. Two findings were open and the L2 decided both. (1) The driver cannot read the CLI child's own time zone. Accepted as a limit: the run records the caller's host zone, the CLI and the caller share one host, and the two-zone fake-driver replay (Bogota, Madrid and Kiritimati) covers zone independence. (2) The degraded line says "graph facts" on every receipt, including the ones that never carry them (Add and Remove). Accepted per the L3's ruling of 2026-11-21 on the degraded receipt text (one fixed text every time); the L2 recorded both decisions on 2026-11-22.

## Suites the full check skipped

The non-author clean-clone gate at `8d92fcd4` and the one at `3ed11864` show the same four skip groups, all in PLATFORM packages and none in a SURFACES suite (harness, CLI, client-core, sync, domain and Electron skipped nothing). Every skip is a `describe.skipIf` or `it.skipIf` on a compiled binary, a sandbox profile or a listener that the gate's fresh clone does not have:

| Package | Skipped | Condition |
| --- | --- | --- |
| `packages/profiler` | 17 tests | `recorder.test.ts:116`, the test library path on Darwin |
| `packages/store` | 9 files, 78 tests | the `*-runtime` suites, each needing its `TODO_*_TEST_BINARY` and isolation profile |
| `packages/contract` | 1 test | `wire.test.ts:88`, a listener port pair |
| `apps/server` | 22 files, 73 tests | the `packaged-*` and `*-runtime` suites, each needing `TODO_HTTP_TEST_SERVER` or its own fixture |

PLATFORM owns those suites and its M6-3 gate runs them. For the SURFACES compiled callers, the skip does not apply: the packaged `planning` and `recurrence` callers ran for real on the fix build, with the receipts below.

## Proof levels

- **Looks right in a capture:** not applicable. M5-6's harness work has no window.
- **Logic passes:** shown. The unit suites, the 74 recorded mutant runs over the shared language, the witness specs, the receipt fix, the harness and the leak fix, the three-day replay, the packaged `planning` and `recurrence` callers on the fix build, and the opposed Oracle on both compiled builds, run twice.
- **Used for real:** not shown. Only the owner's hands-on pass at M8-5 shows it. Nothing here touched the owner's data, a real vault, or a live Task.
