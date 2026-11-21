# M4-2 CLI Task Version Scenario

Run `harness/scenarios/m4-2-cli-task-versions.json` on each packaged CLI with its own scratch HOME and database. Before comparison, initialize the `task-core` Profile and log in through that build's CLI with the passphrase on stdin. Retain the setup receipts separately.

| CLI step | Required result |
| --- | --- |
| Add | Create an open Task titled `Task core fixture` at Version 1 and position `initial:3`. Bind its id and creation time. Its first update time equals its creation time. |
| Edit | Set the bound Task's title to `Task core edited` with expected Version 1. The reply contains Version 2 at `initial:4`. Bind its update time. |
| Stale Edit | Submit Version 1 again with the title `Must not replace`. Exit 4 with `occ_conflict`, `current_version: 2`, and the literal message `stale Version; retry with --expected-version 2`. The latest Task retains its id, edited title and both earlier times. |
| Done | Pass the literal `--expected-version 2`. Exit 0 with a done Task at Version 3 and position `initial:6`. Its completion and update times are equal. |

The CLI Driver retains stdout and stderr bytes, exit code and signal. Each JSON step checks empty stderr and the full expected Task fields, including an empty attachments array. The Oracle compares the parsed output structurally. Each of the four Task paths has three separate, literal Ledger witnesses for the two candidate Version fields and the rewrite's `version`. A wrong Version or a retained alias fails.

Each step has one normalized pointer, `/output/value/generated_at`. Candidate 15 reads the receipt clock after the command returns in `apps/cli/src/main.ts` and passes it to the presenter. A stale Edit renders a fresh error time even though the latest Task came from the earlier successful Edit. The central registry validates each response time as an RFC 3339 UTC instant and scopes it to the command, JSON format and outcome. Task ids and times are bound on their own build. The Done receipt also exercises a same-step equality whose JSON key sorts before its capture.

The protected replay used the original packaged stdout of both builds. The first draft failed at Edit's missing `/output/value/task/attachments`. With the corrected CLI packets all four steps passed on each side, with 12 literal Version differences and zero unexplained or unwitnessed differences. Nine altered results failed, including two malformed clocks, a wrong title, a different completion time and absent attachments. The focused suite passed 22 cases. All 13 source mutants exited 1 at their selected assertions. The private receipts include each source SHA-256 and exit. No compiled mutant was retained.

The canonical Scenario has SHA-256 `aba735d20f6f5fac1603361efc571e21f859cd395282fa42ca670ee372ae295c`. The original candidate/rewrite packet hashes are `9ea61c79af9763cb1d8920faf59bd45fc9d750901fd15a4377ceff0ce45c01be` and `4eb5f658cf0283dec84f6e6f8c8db707d902aa1d5962d77c2a31d3f3c71d80c7`. The corrected packet hashes are `80f4bddbc5f62d79c8a1d76d49d8c335fe1bc1bccb74769fed315bd699ab22b5` and `7c2f8cc0a0edcd7c8e5bb02428f58514ff70a1b866db7c3bf205cdba733131db`. These replay receipts show Scenario logic. Ledger credit requires the canonical Oracle's two independent stock comparisons.
