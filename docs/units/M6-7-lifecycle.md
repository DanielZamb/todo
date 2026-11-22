# M6-7 Part (c): the `todo-server` lifecycle verbs

Task `rw-m6-7`, PLATFORM worker, branch `platform/m6-7-lifecycle`, from `platform/m6-7-scheduler` `30b75385` (the accepted offer of part (a)), with main `a0355341` merged in at `6fbe0fcd`. The comparison target is candidate 15 at `d9a9ef9a`, read with `git show d9a9ef9a:<path>`. **No candidate 15 binary was run** (the owner's pause), so every candidate 15 witness below is "source only, unproven by execution". **The real `launchctl` was never run by anything in this part, on purpose:** every installer test runs against a fake `launchctl` that is alone on PATH, in a scratch HOME. A report cannot cite the commit that holds it, so its own SHA is in the hand-off message.

| Commit | What |
| --- | --- |
| `14102003dc71419847c1d4c9c57b05af5e36945a` | c1: `@todo/contract/lifecycle`, the words the server binary and its callers share |
| `7fe2576d99ebb3b533613139e001cf0780e2eaac` | c1b: one sample path string in c1's test, which `check-structure` refused (a miss of mine: I had not run it on c1) |
| `72f8771a6f8f71f0b9d066bd8c290b85a285c338` | c2: the lifecycle module (`apps/server/src/lifecycle/`) and its injected-runner fixture |
| `6fbe0fcd35ce9f57cf08ec2457a7750841a6056e` | the merge of main `a0355341` (`git merge-tree` rc 0 first; no conflict) |
| `e2f06145c6210eb3dd6d6392d82203dd88abc84d` | c2b: a fix of c2 found by the first compiled run (fix round 1 of 3): `bootstrap` builds one launchctl call per look |
| `bfb18b542ff40d616d15beabc6a883b4def5718f` | c3: the command line, `main.ts` dispatch before the Engine, the fake `launchctl`, its helper and every test of it |
| `fa40bd71c310e5d881f9cbd86d5be3a8d9370839` | c3b: two gaps in c3's tests (a mutant's survivor; the flush of every call log) |

## Status

| What | State |
| --- | --- |
| `todo-server --version`, `status`, `install`, `uninstall` and the usage errors, in candidate 15's order and words | Done on the committed tree; "Tests and mutants". |
| Candidate 15's `lifecycle.ts` by launchctl calls, plist and refusals | Done, against a fake launchctl only. The real launchd has not been exercised: unproven by execution. |
| The label, and a c15-shaped plist | `com.todo.server`; a c15-shaped plist stays byte for byte through install, uninstall and status, in all three required cases. |
| Mutants | **Free:** 10 contract (K1 to K10), 12 for the fake and its helper (H1 to H5, F1 to F7), 19 for the command line, the verbs and the port rule (C1 to C5, R1 to R9, S1, P1 to P3, L1) and 3 source-only importer mutants (SM1 to SM3): all red. **Compiled:** R1, R2 and X1 to X19, 21 rows: 20 red in W3, **X16 survived**, and after c3b X16 is red too (21 of 21). Three of the kills are by effect (X1, X9, X19). |
| Full packaged suite on the head | Green on `fa40bd71c310e5d881f9cbd86d5be3a8d9370839`: `suite.ts all`, rc 0, **69 files, 323 passed, 0 failed, 0 skipped, bad-runs 0**, "census clean: no process group or listener left", 18:44:30 to 18:48:52 -05, under `lockf`. Part (a)'s suite on its offered head was 66 files and 315 tests; this part adds three files and eight tests (1 + 2 + 5), and main's merge added no packaged file. |
| Gate | The L2's: `pnpm check` and the clean-clone gate. Not run by this worker. |
| Fix rounds | **1 of 3 used** on a gate: window W1 (red), fixed in c2b; see "Fix round 1". Two test gaps found by my own mutants (X16 and the call mirror), one structure-check miss (c1b) and a crash in my own window script (below) are corrections, not rounds. |
| Builds of `fa40bd71` | server `7967ad30399f65c16bdce32d2533db31ff98adea7fabe15e61b6c4c43515df31`, CLI `8c2a3bb8979b37ffcbb5b29c2599b63b37200b05a40158fdbe4b35ae139d96e5`, engine `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff` (the engine of every earlier part), the lifecycle fixture `d34811f9c88c10924c1b0997e5518f2c1b13ac114d71b6e69bd467a950247dc2` (the same bytes in W2 and the last window) and the reminders job `039c398e33faf384d833a0e3a9334c3bbe18006b0555f7653f96a6657592ab85`. All deleted after the run. |

## What the L3 and the L2 ruled for this part

- **The label** is `com.todo.server`, with an optional `.suffix` (`^com\.todo\.server(\.[a-z0-9-]+)?$`); logs go to `~/Library/Logs/<label>`. Candidate 15's `com.todo-cli.server` and its Application Support path are never used. `install`, `uninstall` and `status` refuse a label that is not ours before any file or launchctl access, and say why (L3 17:10, extended to `status` by the L2 at about 18:02).
- **`launchctl` is found by name on PATH** (L2 17:59, L3 18:11): an approved difference **by method**. Candidate 15 ran `/bin/launchctl` (`lifecycle.ts:34`); the outcome is the same, and a caller who controls PATH already runs code as that user. It is the only way a compiled binary can be tested with a fake first on PATH. Conditions that make it safe are in "The fake launchctl".
- **`install` refuses a program with no `libtodo-sqlite3.dylib` beside it** (ADR 0027), naming the file: a service with no Engine dies at start with exit 78 and KeepAlive would restart it for ever.
- **The install port** defaults to 4311, is 0 to 65535, and 4310 and 14310 are refused with `serve`'s message; `TODO_DB` is required and absolute with no default (the Ledger row).
- **Q2** (L3): candidate 15's plist (`KeepAlive true`) and exit 1 for a claim loser; the restart loop is recorded as known, a quieter one is a later P3.

## The rows of part (c)

c15 is `d9a9ef9a`. Rewrite paths are as of `fa40bd71`. Parity is the outcome (L3 12:30).

| # | Behaviour | c15 | Rewrite | Verdict | Proof |
| --- | --- | --- | --- | --- | --- |
| 1 | `--version` alone prints `todo-server build=<id> contract=<id>`, exit 0, before config, service or database | `main.ts:12` | `command.ts:21`, `main.ts:78-82`, `@todo/contract/lifecycle` `formatServerVersion` | equal; the identifiers are the build's own; runs with no Engine beside it | free unit; compiled (on a copy of the binary with no Engine); mutants C2, X14, K9 |
| 2 | a first word that is not a verb: `Usage: todo-server [install\|uninstall\|status]`, exit 1 | `main.ts:18-24` | `command.ts:23-27` | text and exit equal; stderr framing differs, class "framing" | free unit; compiled (8 rows); C1, C3, C5, X15 |
| 3 | a verb with an operand: `Unexpected arguments`, exit 1, after the usage check | `main.ts:25-26` | `command.ts:28-29` | equal | same; C1, C4 |
| 4 | not macOS: `LaunchAgent lifecycle requires macOS`; no uid: `Cannot determine the current user` | `main.ts:28-37` | `lifecycle/run.ts:36-41` | equal | free unit; R2, R3 |
| 5 | the label: candidate 15 `com.todo-cli.server` or an app suffix; `status` accepted any | `lifecycle.ts:22, 60-70`, `main.ts:32` | `lifecycle/service.ts:34-38`, contract `managedServiceLabelPattern`; every verb refuses | different, class **label** (and `status` refuses where candidate 15 did not) | free unit; compiled (the c15-label test); K4, K5, R1, X2 |
| 6 | a plist at our path that is not ours is refused, never touched | `lifecycle.ts:76-86` | `lifecycle/status.ts:14-23` | equal | compiled (foreign test); fixture; X1, X19 |
| 7 | `status`: `installed` and `loaded` told apart; a missing service (113 and its message) is not an error, any other launchctl failure is | `lifecycle.ts:88-152` | `lifecycle/status.ts:29-56` | equal | fixture (`absent`, `printFails`); X7 |
| 8 | the configuration is read back from the plist with `/usr/bin/plutil`; anything that is not ours is "Invalid managed LaunchAgent configuration" | `lifecycle.ts:113-152` | `lifecycle/configuration.ts:23-43` | equal in outcome; the message is wrapped as `LaunchAgent file operation failed: ...` | fixture (`badConfiguration`) |
| 9 | the plist: run at load, kept alive, HOME/TODO_DB/TODO_PORT, both logs in the service's folder | `lifecycle.ts:188` | `lifecycle/plist.ts:19-38` | equal in structure, byte for byte after the label and logs path | fixture (the literal plist); X3, X4, X11 |
| 10 | install: absolute paths and a port; write the plist atomically (0600 in a 0700 folder); boot out a loaded service and wait (50 x 100 ms); bootstrap (retry on code 5, 50 x 100 ms); print the status | `lifecycle.ts:168-218` (the atomic write `:190-195`), `main.ts:50-66` | `lifecycle/install.ts:21-94`, `lifecycle/stop.ts:7-19` | equal; with the three differences below | fixture (`install`, `reinstall`, `busy`, `bootstrapFails`); compiled flow; X5, X6, X13, X18 |
| 11 | uninstall: boot out if loaded, remove the plist, keep the database and the logs | `lifecycle.ts:220-227` | `lifecycle/uninstall.ts:12-18` | equal | fixture; compiled flow; X9, X10 |
| 12 | install port: default 4310, 0 to 65535 | `main.ts:51` | `lifecycle/run.ts:59-63`, `config.ts:8-21`: default 4311, 4310 and 14310 refused | different, approved (ADR 0011 and `cli.defaults.port`), one new refusal | free unit; compiled; P1 to P3, R6, X12 |
| 13 | install needs `TODO_DB`, absolute | `main.ts:50-55` | `lifecycle/run.ts:56-65` | equal in outcome; the missing-value text is ours (`TODO_DB is required for install`) | free unit; compiled; R4, R5, R8 |
| 14 | install needs the compiled binary | `main.ts:56-58` | `lifecycle/run.ts:66-67`, `main.ts:35` | equal | free unit; X17 |
| 15 | install refuses a program with no Engine beside it | none | `lifecycle/install.ts:21-29` | different, rewrite only (ADR 0027) | fixture, compiled; X8 |
| 16 | launchctl is run by `/bin/launchctl`, with an injected runner for tests | `lifecycle.ts:34, 71` | `lifecycle/launchctl.ts:18-24`: by name on PATH; the runner is still injectable | different, by method | source tests; L1 |
| 17 | the status printed: one JSON line | `main.ts:42-46, 60-66` | `main.ts:24-40`, contract `ManagedServerStatus` (key order and the `installed` check) | equal | compiled; K1 to K3, K6, K7, R9, X16 |

## What stays unchanged: the CLI meets an installed service

**The CLI connects to a running service before it spawns anything.** `packages/client-core/src/discovery.ts:104` (`result = await readHealth(await discover(attempt), attempt);`) asks the database's provisioning socket first (its path is derived from the database path, `local-socket.ts:48`), and `discovery.ts:106` (`if (!(error instanceof SocketUnavailable) || !start) throw error;`) is the only way to the spawn. `apps/cli/src/server-host.ts:111-114` hands `start(signal)` to `local.connect`, and `server-host.ts:39` is the only `spawn`, reachable only through it. So a service installed for the same `TODO_DB` that answers on its socket is used, and the CLI never starts a second server beside it. The claim lock (`packages/store/src/sqlite/ownership.ts:15-32`, `BEGIN EXCLUSIVE` on `<db>.owner`, busy timeout 0) is the backstop: one server per database holds whatever starts it. **The known loop (Q2):** if the service is restarting when the CLI looks, the CLI may spawn a detached server that wins the claim; the service's next start then loses it, exits 1, and launchd restarts it at its throttle interval until the detached server ends. Recorded, not changed; a quieter loop is a later P3.

## Design

`apps/server/src/lifecycle/`, one job per file. `service.ts` (the label rule, HOME, the paths and the launchd target; the managed label rule has one owner, `@todo/contract/lifecycle`), `launchctl.ts` (the runner type, the real runner, `checked`), `plist.ts` (the bytes), `configuration.ts` (reading a plist back), `status.ts` (`installed`, `loaded`, `status`), `stop.ts` (boot out and wait), `install.ts`, `uninstall.ts`, `failure.ts` (`Refused`, which reaches stderr as written, and `io`), and `run.ts` (a verb in candidate 15's order from an explicit context, so a test names each part: platform, user, environment, home, runner, identity, executable, compiled). `apps/server/src/command.ts` decides the command from argv alone; `main.ts` dispatches after the recorder worker check and **before the Engine**. `config.ts` gains `isAllowedPort` and `parsePort` (the one owner of the port rule, used by `serve` and by `install`), and the store exports `engineSidecarName` (the one owner of the Engine's file name).

**`@todo/contract/lifecycle`** (a non-HTTP subpath beside `./provisioning`; `openapi:check` rc 0, so `CONTRACT_ID` and the OpenAPI pin did not move): `managedServiceLabel`, `managedServiceLabelPattern`, `isManagedServiceLabel`, `ManagedServerConfiguration` {executable, database, port}, `ManagedServerStatus` {build, contract, label, path, installed, loaded, configuration} (key order is candidate 15's; it decodes only a managed label, absolute paths, a port 0 to 65535 and an `installed` that agrees with `configuration`), `ServerVersion`, `formatServerVersion` and `parseServerVersion`. SURFACES accepted it unchanged at 18:02.

## The fake launchctl, and how the real one is never reached

`apps/server/test/fixtures/fake-launchctl.sh` is a POSIX shell script that uses builtins only and deletes nothing. It answers `print`, `bootstrap` and `bootout` about **one throwaway service** (label `com.todo.server.t<name>`, in one scratch HOME), keeps its state in numbers in plain files, appends every call to `calls.log`, and answers 64 and logs `UNEXPECTED` for any other verb, any target, plist or domain that is not its own, and any label that is not a throwaway one. `apps/server/test/fixtures/fake-launchctl.ts` builds the child's environment **from nothing, never from `process.env`**: PATH is exactly the fake's folder, HOME and TMPDIR are inside the user temp folder, and only the `TODO_*` variables the test names are passed; it **throws before spawning** if any of that does not hold. `provenFake` runs `status` first, and **nothing is installed unless the fake logged exactly that one `print`**. A source test holds that no absolute launchctl path appears in `apps/server/src` and that `main.ts` alone imports the real `launchctl` value (a fixture or test that imports it is red: SM1 to SM3, source-only, never compiled). No check names, stats or lists the real `~/Library`, `/bin` or a `which launchctl`.

- **The helper proves itself.** A helper that spreads `process.env` (H1), that lets PATH carry another entry (H2), that lets HOME be anywhere (H3), that lets a non-`TODO_` variable pass (H4, H5) is red in the helper's own test, before any process is spawned. The fake's rules are each a mutant too (F1 to F7).
- **Samplers.** Each compiled window ran a bounded process sampler (`ps -ax -o pid=,ppid=,comm=` every 0.25 s) and the final count is in "Evidence".
- **The X2 limit, stated plainly.** Mutant X2 makes candidate 15's label a managed label, so the compiled server sends it to the **fake**, never to the real launchctl. The calls mirror copies a fake's log when a test reads it, and a test that fails early never read it, so in W3 "no call naming `com.todo-cli.server` was seen" means "none observed", not "none made". What bounds the risk is the fake itself (any target that is not its own is answered 64 and logged: F1, F2) and PATH holding the fake alone (H1, H2). Commit c3b flushes every fake's whole log in each test's `finally`, so a failing test is read too; that applies to the last window.

## Differences from candidate 15

1. **launchctl by name on PATH, not `/bin/launchctl`** (class: method). The outcome is the same, and a caller who controls PATH already runs code as that user; without it a compiled binary cannot be tested with a fake. The environment helper, the source rule and the importer rule are what make it safe.
2. **The label and `status`** (class: label). `com.todo.server`, never candidate 15's; `status` refuses a label that is not ours where candidate 15 accepted any, so its output always decodes under the contract.
3. **The Engine check on install** (rewrite only, ADR 0027).
4. **The port**: default 4311 (ADR 0011, `cli.defaults.port`), 4310 and 14310 refused with `serve`'s message; **`TODO_DB`** required, with its own text when missing.
5. **stderr framing** (class: framing). The text and exit code 1 are candidate 15's; the line is `todo-server: <message>`, the rewrite's own (`main.ts:17-22`), where candidate 15's failure goes through `BunRuntime.runMain`, which logs the failure with `Effect.logError(cause)` (the default logger's ERROR line carrying the pretty-printed cause) and exits by `defaultTeardown`, whose default failure code is 1 (`Runtime.ts` of effect 4.0.5, read from source). The exact log framing of candidate 15 is unproven by execution.
6. **A refusal says what it is.** Candidate 15 wrapped every file error as "LaunchAgent file operation failed" with the cause hidden in a chain; a refusal (the foreign plist, an install that cannot work, a label that is not ours) now reaches stderr as itself.
7. **The retry is per call.** `bootstrap` builds one launchctl call at each look (`Effect.suspend`): candidate 15's retry depended on the runner being lazy.

## Fix round 1 (of 3): window W1

W1 was the first compiled run: `server-packaged-server-cli` 2 of 2 and `server-packaged-server-lifecycle` 5 of 5 passed; `server-lifecycle-runtime` was red. An uncompiled probe of the same fixture source (injected runner, scratch files only, no port, no Todo binary) found two causes. (1) My fixture kept `first.calls` by reference and later steps clear that list: fixed with copies. (2) **A latent bug in c2's `install.ts`**: `bootstrap` built its `service.run([...])` effect once, so `Effect.retry` re-ran the same effect, and a runner that answers eagerly replays its first answer for ever (code 5 until the 50 looks ran out). The real runner is `Effect.tryPromise`, which is lazy, so production would have retried correctly, **but only because of that**: the bug is exposed by an eager runner. Fixed in c2b with `Effect.suspend`; mutant X18 (the bootstrap built once) is red and is the proof. W2 then passed 8 of 8.

## Tests and mutants

New manifest entries: build `lifecycle-runtime`; variable `TODO_LIFECYCLE_FIXTURE` (with `binDir` and the sidecar, because the fixture imports `@todo/store`); files `server-lifecycle-runtime`, `server-packaged-server-cli` and `server-packaged-server-lifecycle` (outer). 66 to 69 files, 63 to 64 variables, 44 to 45 builds. Each compiled run is `subset.ts all` under the section 5 profile (controls 1 to 5 passed in every run, with node), wrapped in `lockf`; one fixture or server binary was on disk at a time; mutant files are held in memory and written back, with each file's sha256 before and after in the log.

**Free** (the package's own vitest or a source script; no port, no compiled Todo binary):

| Test | Files | Mutants |
| --- | --- | --- |
| `packages/contract/test/lifecycle.test.ts` | the status Schema, the label rule, the version line | K1 to K10: all red |
| `apps/server/test/fake-launchctl.test.ts` | the environment helper and the fake | H1 to H5 and F1 to F7: all red (F3 first survived: my "elsewhere" plist did not exist, so the file check alone refused it; the test now creates it) |
| `apps/server/test/command.test.ts`, `lifecycle-run.test.ts`, `lifecycle-source.test.ts`, `http-admission.test.ts` | argv, the verbs' order and input rules, the source rules, the port rule | C1 to C5, R1 to R9, S1, P1 to P3, L1: all red |
| the importer rule | `lifecycle-source.test.ts` | SM1 to SM3 red, SM4 (a type or helper import) green by design (never compiled). My first pattern required `lifecycle/` in the path and would have missed `./launchctl.ts`; fixed before the mutants. |

**Compiled** (`server-lifecycle-runtime`, the injected-runner fixture; `server-packaged-server-cli`, the command line on a copy of the binary with no Engine; `server-packaged-server-lifecycle`, install, status, replace and uninstall against the fake with your three c15-plist cases, a file at our path that is not ours, install beside candidate 15's plist, the Engine refusal and the input refusals): the rows below. Window W2 (G, before the mutants): 8 of 8 passed, rc 0, census clean. Window W3: G and R1, R2, X1 to X19, one at a time on `bfb18b54`; the last window reran G and X16 on `fa40bd71`. Lines are those of the test files at the commit of the run (`packaged-server-lifecycle` lines shifted by 7 after c3b added `oneLine`); the compiled binary sha256 is the first 10 hex of the fixture (`F`) or the server (`S`).

| Run | What changed | rc | First failing assertion | Binary |
| --- | --- | --- | --- | --- |
| G (W3) | none | 0 | none, census clean | F d34811f9c8, S e846a4363d |
| R1 | `status` stubbed to fail | 13 | fixture L85 (`absent`); lifecycle L65 (the proof that the fake answers: nothing is installed) | F 785869116e, S f3c0d9255b |
| R2 | the command line stubbed to serve | 13 | cli L24 (`--version`) | S cf3f82c19d |
| X1 | a plist that is not ours is not refused | 13 | fixture L79 (the fixture process exited non-zero: an effect-kill); lifecycle L209 (foreign test) | F ead22393c6, S a405b1dd65 |
| X2 | c15's label is a managed label (the contract pattern) | 13 | fixture L209 (`labels`); lifecycle L184 (the c15-label test) | F 0c891a59d4, S a265146368 |
| X3 | the plist says `KeepAlive false` | 13 | fixture L95 (`install`, the plist) | F bf47894539 |
| X4 | logs in one shared folder | 13 | fixture L95; lifecycle L101 | F 7b21cf81d8, S 47258c4be3 |
| X5 | bootstrap before boot-out | 13 | fixture L95; lifecycle L83 | F 0bd5ca4518, S 9219aa2080 |
| X6 | a bootstrap that answers 5 is not retried | 13 | fixture L136 (`busy`) | F 93925906ce |
| X7 | a print that fails is read as not loaded | 13 | fixture L173 (`printFails`) | F 96e9281806 |
| X8 | install does not look for the Engine | 13 | fixture L243 (`sidecar`); lifecycle L260 | F 25e9477d4f, S 75a27bd28c |
| X9 | uninstall removes the logs too | 13 | fixture L79 (exited non-zero: an effect-kill); lifecycle L159 | F 9768475af7, S 49d6178611 |
| X10 | uninstall does not boot the service out | 13 | fixture L183 (`uninstall`); lifecycle L143 | F b6252ef564, S 39e3e6bf6f |
| X11 | the plist is not escaped | 13 | fixture L259 (`escape`) | F 492ec4a3be |
| X12 | install takes any port | 13 | fixture L226 (`invalid`) | F 1852f164a7 |
| X13 | boot-out is not waited for | 13 | fixture L114 (`reinstall`); lifecycle L120 | F 29c47fd6c3, S 24c640adfb |
| X14 | the command line is read after the Engine is loaded | 13 | cli L24 (`--version` on a copy with no Engine) | S 0569f4f95e |
| X15 | errors carry no `todo-server:` prefix | 13 | cli L61 (usage rows); lifecycle L184 | S 082d32597a |
| X16 | the status is printed over several lines | **0, survived** | none (the test held only `}\n`) | S e30e1ca1ee |
| X16 (rerun on `fa40bd71`) | the same | 13 | lifecycle L37, inside `oneLine` | S 073a6030d3 |
| X17 | the binary is never "compiled" | 13 | lifecycle L80 (install) | S 4a84100d3c |
| X18 | the bootstrap is built once, not per look (the c2b fix) | 13 | fixture L136 (`busy`) | F 5eef1935b5 |
| X19 | a foreign plist is told only by the word Label | 13 | fixture L79 (exited non-zero: an effect-kill); lifecycle L209 | F 7e212a97f4, S f92206ff14 |

Every row's touched source files were hashed before the mutant, while it was in place and after the original was written back: equal before and after in every row, `git status` equal to its baseline.

**Three of those kills are by effect.** X1, X9 and X19 are killed by the fixture process exiting non-zero at the mutant's effect (line 79 of its test is the exit-status check), not at a named literal; so, in part (a), was M14. X16, "the status printed over several lines", **survived** W3: the compiled test held only that stdout ended in `}\n`. Commit c3b asserts stdout is exactly the JSON and its newline. X16 is a **test gap a mutant found**, not a fix round; its rerun is in the table.

## Reviews (section 9)

### server-core-structure (author)

- **One job per file.** Each file under `lifecycle/` has one job (the label and paths, the runner, the bytes, reading a plist, status, boot-out, install, uninstall, a verb in order), `command.ts` only decides the command, and `main.ts` only dispatches and frames errors. No file is near 600 lines.
- **One owner per invariant.** The label rule is in the contract and nowhere else; the port rule is `config.ts`'s (serve and install); the Engine's file name is the store's; "is this plist ours" is `installed` and every verb asks it first.
- **Commands apart from queries.** `status` and `loaded` ask; `install`, `uninstall` and `stop` change.
- **Thin adapters.** `main.ts` does no lifecycle decision; `run.ts` holds the order and nothing else.
- **Where it is not clean.** `install.ts` holds the validation, the Engine check, the atomic write and the retry in one file of about 90 lines: each is small and used only there. The plist's label line and the label rule are two places that must agree (`labelLine` and the contract's pattern).

### post-implementation-review (author)

1. **Complete: yes** for rows 1 to 17 against candidate 15 by source, with the real launchd, a real install and the owner's use unverified.
2. **Usable by a new caller: yes.** A caller learns the whole surface from `@todo/contract/lifecycle` (the status, the label, the version line) and four verbs; every refusal says what it refused; `todo-server status` before anything else is safe.
3. **Form follows function: yes.** One line of JSON per verb, the same shape for all three, so a caller does not branch.
4. **Core abstraction** (a `Service`, a runner, and a status read from two sources): **simple** yes, three concepts; **sound** yes for the label, the foreign plist, the order of boot-out and bootstrap, the retry and the wait (mutants), with the caveat that nothing here proves launchd itself accepts the plist; **instructive** yes, the refusals teach the rule; **composable** yes: SURFACES' orchestration (copy the binary and its Engine, compare `--version`, update by reinstalling the saved configuration) needs no private knowledge.

### Findings, ranked by impact

1. **Nothing here has been run against the real launchd.** It is by design, so every check is against a fake; the first real install is the owner's M8-6 cutover. Unproven by execution.
2. **The restart loop (Q2)**: a claim loser restarts for ever at launchd's throttle interval; a quieter exit and plist is a later P3.
3. **The calls mirror only saw logs a test read** until c3b: the X2 limit above.
4. **Three kills by effect** (X1, X9, X19), a fixture exit rather than a literal.
5. **The plist's label line and the label pattern agree by test, not by construction.**
6. **A tracked test fixture writes into a unit-specific path** (low priority): `flushCalls` (before it `keep`) in `apps/server/test/fixtures/fake-launchctl.ts` copies each fake's call log into the worktree's `.scratch/m67/evidence` when that folder exists. It is harmless in a clean clone, where the folder is absent, but it is a unit-specific path in tracked code. The smallest fix, later: an explicit evidence-folder variable in the manifest.

## Friction log

No `todo` CLI run and no friction entry. Corrections of mine, none harmful: c1 went in without a `check-structure` run and its sample path was refused (c1b); I stamped a message "18:09" from an earlier read instead of a fresh `date` (the L2 told me, I now read `date` just before every send); an `ps` listing printed the owner's pid 605 line to my terminal (read-only). **A stray file outside my folders:** at 18:51 an unneeded redirect in a manifest command wrote a 188-line list of my evidence file names to `/tmp/.m67-list-unused`, which is outside my worktree and the user temp folder; I did not delete it (that is outside my folders too) and I asked the L2 what to do; the L2 removed it at 18:53 after checking that no process held it. The shell guard held on every command.

## What stays SURFACES'

The orchestration module (copy the binary **and** `libtodo-sqlite3.dylib` beside it to a stable path that is not candidate 15's Application Support path, refuse a symbolic link, compare the installed and the bundled build by `--version`, update or repair by reinstalling the saved configuration, probe the port before install), the `todo` command and the Electron screen. They call `todo-server <verb>` with HOME, `TODO_SERVICE_LABEL` (omit for the default) and, for install, `TODO_DB` and `TODO_PORT`, with the other `TODO_*` stripped, and decode stdout with `ManagedServerStatus`.

## Evidence

Four compiled windows, each under `lockf` with the section 5 profile (controls 1 to 5 passed in each, with node):

| Window | Ran | Result |
| --- | --- | --- |
| W1, 18:18:39 to 18:19:09 | G on the three compiled files | red on the c2 fixture only (cli 2 of 2, lifecycle 5 of 5 passed): fix round 1, c2b |
| W2, 18:24:11 to 18:24:36 | G again, both fixes in | 8 of 8 passed, census clean |
| W3, 18:27:33 to 18:34:11 | G, R1, R2, X1 to X19 on `bfb18b54` | 20 red, X16 survived |
| last, 18:42:54 to 18:48:52 | G and X16 on `fa40bd71`, then the whole suite | G green, X16 red, suite 69 files, 323 passed, 0 failed |

**The fake-launchctl evidence.** Each window ran a bounded process sampler (`ps -ax -o pid=,ppid=,comm=` every 0.25 s) and kept every fake's call log. **The sampler is a census, not a proof**: a process that lives for less than a sample can be missed. What proves the real launchctl was not reached is the construction, not the sampler: PATH holds the fake's folder alone and the helper throws before spawning otherwise (H1 to H5), the source holds no absolute launchctl path and `main.ts` alone imports the real `launchctl` value (L1, SM1 to SM3), and the fake answers 64 and logs `UNEXPECTED` for anything that is not its own throwaway service (F1 to F7) while no log shows one.

| Window | Samples | `launchctl` lines | Sampler file sha256 |
| --- | --- | --- | --- |
| W1 | 638, 18:18:36 to 18:21:49 | 0 | `26bd4b4b…3d79` |
| W2 | 1087, 18:24:08 to 18:29:29 | 0 | `a7041d33…d24a` |
| W3 | 2080, 18:27:31 to 18:37:39 | 0 | `751c39be…b9df` |
| last | 1606, 18:42:51 to 18:50:39 | **2** | `ba2f05fa…3e58` |

**The two lines in the last window** are in samples stamped 18:48:08, verbatim `52382 52339 /bin/launchctl`, with this parent chain in the same sample: `52339 52318 sudo` <- `52318 41758 /bin/zsh` <- `41758 914 claude` <- `914 897 /Applications/T3 Code (Nightly).app/Contents/MacOS/T3 Code (Nightly)`. **It is not from these tests.** My own session's chain is `zsh` 63519 <- `claude` 82680 <- T3 914, and pid 41758 is a different session's. It belongs to **DISK-WATCH**: the L3 thread recorded at 18:49:01 that DISK-WATCH restarted Malwarebytes at its 18:48 check, a standing duty that runs `sudo launchctl`. I touched nothing. None of the tests' processes (the compiled todo-server, the fixtures, the shell fake) produced a `launchctl` line in any of the four windows.

**Call logs.** W2 (a mirror of every read): seven logs, `UNEXPECTED` 0, no line naming candidate 15's label, verbs print 15, bootstrap 2, bootout 2. W3: 22 mirrored sets, `UNEXPECTED` 0, no line naming `com.todo-cli.server`, print 157, bootstrap 20, bootout 17. Last window (c3b flushes each fake's whole log at the end of each test, and the flow test clears its log between phases, so this holds only the last phase of that test): the suite's seven logs and the G and X16 sets, `UNEXPECTED` 0, no line naming candidate 15's label, verbs print 5, bootstrap 1, bootout 1 for the suite's flush. Only throwaway labels `com.todo.server.t<name>` were ever named. **The X2 limit:** in W3 the mirror held only logs a test had read, so for X2 (c15's label made a managed label, so the compiled server sends it to the fake) "no call naming it" means "none observed"; the fake's own refusal and the helper bound the risk, and c3b closes the gap for later windows.

**A crash in my own window script, a script fault and not a code fault.** The first G attempt of the last window (18:42:54 to 18:43:23) ran G and then crashed in `w5.ts` while setting a call-log folder aside: the target name already existed from W3. No source file had been touched; I changed the suffix and reran G and X16. It is not a fix round.

The evidence (logs, per-row JSON, the saved call logs, the samplers, the proof scripts) is in `.scratch/m67/evidence/`, manifest `SHA256SUMS` of 188 entries with SHA-256 `61de3d5302f0f65b0aaa3b3fb8fc3a74c6126f2d65800bc982de7c1d05f9b461`.

## Unproven

- **The real launchd, the real `launchctl` and a real install**: never run, by design. The first is the owner's M8-6 cutover.
- **Candidate 15 side**: the lifecycle's output and the stderr framing of candidate 15 are by source only (the pause).
- **The restart loop** in the window between a service restart and a CLI spawn: reasoned from source, not provoked.
- **`pnpm check` and the clean-clone gate** on the head: the L2's.
- Nothing here is shown "used for real".

## Proof levels

**Logic passes**: free tests and mutants, and the compiled server driven against a fake launchctl in a scratch HOME. "Looks right in a capture" does not apply (no UI). "Used for real" is not shown.
