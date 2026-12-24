# M9 tasks and the Windows parity audit, 2026-12-24

| | |
| --- | --- |
| Branch | `t3/m9-windows-parity-audit`, in a worktree on a Windows host. Nothing is pushed |
| Base | `66e05b36` (`origin/main`) |
| Head | the commit that holds this report; its parent is `ceb7a112`, the last code change |
| Result | 13 of 15 tasks implemented: 11 done, 2 waiting for a budget measurement on the Mac. 2 skipped, both need macOS |
| Not run | `scripts/gate-clean-clone.sh` and the packaged suite need macOS. **By the repository's rule no commit here counts until that gate passes** |

## 1. For the owner: a test changed the real Todo config

`apps/cli/test/read-only.test.ts` isolates the CLI by setting `HOME`. Windows reads `USERPROFILE`, so the test ran `todo config set write-mode direct` against the owner's own config on this machine, three times (01:38, 01:56 and 02:00, 2026-12-24). `write-mode` is now `direct`; the earlier value is unknown, and the file may not have existed before. `db.path` was kept. The first run also left `.first_run_disclaimer_seen` there. No Task data was touched, and this code only stores and shows the setting.

To put it back: `todo config get write-mode`, then `todo config set write-mode automatic` (the default) or the earlier value. It was not repaired from here, because the repository forbids agents that folder.

It cannot happen the same way again: child environments set both names, and `scripts/check-structure.ts` refuses `HOME` without `USERPROFILE`.

## 2. Decisions and checks for the Mac

1. **Run the gate** on the head. The packaged suite is the only run of the compiled Store and server fixtures. That includes the new expectation in `apps/server/test/fixtures/authority-provisioning.ts` for `cb47cbfa`, which has never been executed.
2. **The gate's manifest changed** (`3fdb071d`): `scripts/packaged/tests.json` has a `host` list for the 26 test files that only the operating system gates. Without it the gate refuses this branch at its first step. The 76 packaged files, 66 variables and 47 builds are unchanged. Please review it as a gate change.
3. **ADR-0031 is proposed, not accepted**: what "private" means on Windows. On Windows the server, the CLI and the desktop app must be updated together.
4. **`7187b405` is the owner's own commit** `8d667d99` (ADR-0030), cherry-picked because the audit needs it. The owner's local `main` on this machine (`106ec97e`) is 10 commits ahead of `origin/main`: this ADR and unrelated web work.
5. **Differential Scenario `http-m62-import`** will see a new `/body/snapshot_id` at its apply steps (`e44a0b7d`). It needs an approved difference in the Ledger.
6. **Two changes against candidate 15**: `todo graph` without an id succeeds, where candidate 15 refuses it. A second `todo init` keeps exit 3 and `auth_required`, but its message now names `todo login` and `todo profile create`.
7. **`cb47cbfa`** had been deferred as M8-4-PLAT-02 to keep `cli.command.init` parity. Recheck that row (`harness/ledger/data/cli-commands.tsv:28`).
8. **Measure the 20 ms budgets** for `9995e1ae` and `f3c93e6d` on the quiet host.

Commit notes: `6b86f463`, `0bd0e76b`, `ea5bbc24` and `bb56a035` fail `check-structure` on their own (fixed by `1ceda51a`), and the commits from `807d325d` up to `3fdb071d` fail the gate's manifest check. `96e11743` also holds the `reset-passphrase` macOS message, which its text does not mention.

## 3. Windows parity matrix

| Area | Before (the base, or the owner's ADR-0030 commit on it) | Now |
| --- | --- | --- |
| Compiled server and CLI | Did not run natively | Work: 34 checks over init, login, Tasks, import, graph, Snapshots, Restore, Attachments, restart and single-owner lock, 0 failures |
| Local transport | The pipe's name was a hash of the database path, so any account could take it first and receive the passphrase | Random name at each start, in a private file. A half-closed pipe no longer loses the reply |
| Private files (`0700`/`0600`) | Modes always read 0666 on Windows; nothing was checked | Access lists are set and checked; a data folder that another account can read is refused |
| Locks and replacing files | A killed CLI left its lock behind; replacing an open file failed | System locks that end with the process; replacement retries |
| SQLite, WAL | Loaded a `.dylib` only | Windows engine library, one owner per database |
| Attachment paths | `C:\…` refused | Accepted. `\\server` paths and types that Windows runs are refused |
| Electron | The test suite hung; the renderer ran | Runs against the compiled server. Search, dependency picker, graph and Diagnostics checked in the live app, no console errors |
| Managed server, `reset-passphrase` | Failed on `launchctl` or gave a misleading reason | Say that they need macOS |
| Owner-folder guard and harness drivers | Did not recognise Windows spellings of the owner's folders and let them through | Refused, in the Bash tool |
| Contract, client-core, sync | Passed | Pass |
| CRLF, ANSI, domain rules | Passed | Pass |

**Gaps that remain on Windows**

- No packaging or signing, no managed server, and no `reset-passphrase`.
- Electron `--scratch` mode.
- Candidate 15 binaries, so no differential runs.
- Terminal (pty) help tests, sandbox port tests, `lsof`/`ps` process tools and `remove-scratch.sh` in the user's temp folder.
- Symbolic link tests, unless the account may create links.
- The guard does not cover the PowerShell tool: `.claude/settings.json` matches Bash only.

## 4. M9 tasks

| Task | What | State |
| --- | --- | --- |
| `0dd227a3` | `todo profile create`, and what to run when an Owner exists | DONE & VERIFIED |
| `a77a0399` | Import: `--close-missing-project`, `--close-missing-prefix`, `--add-dependencies` | DONE & VERIFIED |
| `e44a0b7d` | Import report carries `snapshot_id` | DONE & VERIFIED; see 2.5 |
| `ea65c0cb` | `todo graph` for the whole Profile, `--depth`, `--critical`, and in Electron | DONE & VERIFIED |
| `c0fb11a1` | Refused access attempts: route, `todo diagnostics rejections`, Diagnostics card | DONE & VERIFIED |
| `cb47cbfa` | Owner setup and first Profile in one transaction | DONE & VERIFIED, except the packaged fixture; see 2.1 |
| `f0bd2aba` | Graph drawer shows five rows first | DONE & VERIFIED |
| `c0a9ebb5` | A long Task list draws only the rows near the screen | DONE & VERIFIED |
| `2911e321` | Compact editor bar holds the Search field | DONE & VERIFIED |
| `7c32167b` | Dependency picker lists open Tasks first | DONE & VERIFIED |
| `3bca7668` | Performance baseline on Windows | DONE for the rewrite. No candidate 15 column: its binary is macOS only |
| `9995e1ae` | Save Series, 20 ms median | PARTIAL: 71.5 to 48.9 ms here with 480 Tasks; budget not shown |
| `f3c93e6d` | Dependency toggle, 20 ms median | PARTIAL: 63.8 to 55.4 ms here, 222.8 to 67.5 ms with an empty search; with 40 Tasks no change (51.7 ms) |
| `5215ca02` | Refused-attempt rows in six Scenarios | SKIPPED: the expected rows must be read from candidate 15 |
| `eedfb9d5` | Restart step in the differential driver | SKIPPED: its sessions need `sandbox-exec` and `lsof` |
| `99ff298f`, `998e84b9` | Parked and optional | Not attempted, as asked |

Windows medians are from a laptop and are not budget receipts. All of them are in `docs/units/M5-9.md`.

**To continue `5215ca02`**: add a step like `dr-rows-auth` in `http-m65-delete-rules.json` to `http-m61-attachments`, `http-m62-import`, `http-m63-transfer`, `http-m65-delete`, `cli-m63-transfer` and `cli-rm-force`, with values read from a candidate 15 run. The two builds write different refusal rows, so values copied from the rewrite would be wrong.

**To continue `eedfb9d5`**: the step belongs in `harness/src/m63-driver.ts`, beside `m63-files`. Servers start on port 0, so a restart changes the port that `harness/src/candidate15-session.ts` closes over (`health`, `assertOwned`, `request`, `cliBytes`, `openSse`).

## 5. Checks

Each test file ran in its own process: `bun --no-install --bun <pkg>/node_modules/vitest/vitest.mjs run --root <pkg> --maxWorkers=1 --testTimeout=40000 <file>`.

| Suite | Base: pass / fail / skip | Now: pass / fail / skip | Files now |
| --- | --- | --- | --- |
| `packages/client-core` | 341 / 0 / 0 | 343 / 0 / 0 | 36 |
| `packages/contract` | 62 / 0 / 1 | 64 / 0 / 1 | 11 |
| `packages/domain` | 263 / 0 / 0, 1 file hung | 285 / 0 / 0 | 22 |
| `packages/private-files` | new | 31 / 0 / 0 | 3 |
| `packages/profiler` | 126 / 1 / 23 | 127 / 0 / 23 | 17 |
| `packages/store` | 72 / 78 / 124 | 157 / 0 / 126 | 51 |
| `packages/sync` | 31 / 0 / 0 | 31 / 0 / 0 | 6 |
| `apps/server` | 144 / 27 / 193 | 173 / 0 / 195 (note 1) | 87 |
| `apps/cli` | 542 / 271 / 55 | 834 / 0 / 58 | 74 |
| `apps/electron` | hung | 1164 / 0 / 24 | 173 |
| `harness` | hung | 1413 / 0 / 64 (note 2) | 117 |

Note 1: the full server run had one failure, the pinned count of routes, which was behind by the new route. `a00a0946` corrects it and that file passes (2 of 2). The run was not repeated whole. `apps/server/test/gate-manifest.test.ts` (6 of 6) came after it and is not counted.

Note 2: the full harness run ended with 1409 passed and 5 failed, all in `guard-tools.test.ts`. Two were a real hole: a search rooted at `/Users` reached the owner's folders on Windows. Two were macOS-only or wrongly written for Windows, and one came from the made-up home of the test runner. After `ceb7a112` that file passes, 176 of 176 with the account's own home, and so do the other guard files (234 of 234). The sum above uses that result.

Most skips are the packaged fixtures, which wait for binaries that the macOS suite builds. The rest are the macOS-only tests of section 3. Nine harness files run only under the lease of port 14310 and were not run.

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `tsc --noEmit -p .` in each of the 9 packages and apps and `harness`, `tsc -p tsconfig.scripts.json`, `tsc -b` in `apps/electron` | 0 errors |
| Biome | `biome check --diagnostic-level=error .` | 2,098 files, 0 errors |
| Structure | `bun --no-install scripts/check-structure.ts` | ok |
| OpenAPI | `bun --no-install packages/contract/scripts/openapi.ts --check` | ok |
| Gate manifest | `bun --no-install scripts/packaged/suite.ts check --root .` | 76 files, 66 variables, 47 builds |
| macOS and Linux | none | Not run. POSIX paths were kept and reviewed, not executed |
