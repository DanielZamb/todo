# P1 8d9ecfdd: a detached server survives a closed stderr, and a SIGTERM right after the ready line is always handled

**The product survives an unguarded stderr write today only because `main.ts` is still inside its top-level `await`,
which is fragile safety, and the guard removes the fragility.**

**Fix round 1 found a second, older defect that the guard made much easier to hit.** The server installed its SIGTERM
handler after it wrote the ready line, so a client that signalled at once could hit the default action and end the
server by the signal (exit code null). With the stderr guard in both threads that happened in 10 of 30 stops of
`server-recording-startup`; on the parent it happened in none of 30. The handler is now installed before the endpoint
is published and the ready line is written, and the same A/B shows 0 of 65 stops on the fix.

Task `8d9ecfdd-87c3-4f66-8203-67e74f7a232e` (`rw-p2-server-stderr-epipe`, raised to P1 by the L3), PLATFORM worker,
branch `platform/p1-8d9ecfdd-server-stderr-epipe` from main `27ba53d7993c4e2ec3cf94b539eb3d86c74fe4d0`. It lands
before or with P3 128d243b, whose new `warning:` line would hit the same stream. The L3 ruled (15:23) that the
shutdown fix belongs to this unit and gets no separate Task.

## Status and corrected severity

Done on the worker's side: one guard, a handler registered early, two packaged cases, all proven on compiled binaries.
Fix rounds used: 1 of 3. The L2's `pnpm check` and clean-clone gate on the final head are not part of this report.

**Severity of the stderr write, corrected.** My first note said the server "DIES 36 ms after the write". That was true
of a plain Bun script and **false for the compiled server**. The packaged mutant (the parent's source, no listener)
showed:

- the compiled server **keeps serving** after the stderr write: the 500 control, health, a read, a write and "child
  still running" all passed;
- it **exits 1 instead of 0** at SIGTERM, and that exit code is the only thing the mutant turns red.

So "keeps serving" holds even unguarded, for this trigger. "Exits 0 on a normal shutdown" does not. The reason is below:
`main.ts` sits inside `await Effect.runPromiseExit(...)` for as long as it serves.

## What changed

| File | Change |
| --- | --- |
| `apps/server/src/main.ts` | `process.stderr.on("error", () => undefined)` as the first statement inside `if (!runRecorderWorker()) {`, with a comment. The server's thread only. |
| `apps/server/src/lifetime.ts` | `listenForStop()` replaces `waitForStop()`: it installs SIGTERM and SIGINT listeners at once and remembers the first signal in a promise. It runs, under `Effect.acquireRelease`, before the endpoint is published and before the ready line; the server awaits the promise at the end. |
| `apps/server/test/packaged-closed-stderr.test.ts` | Two cases: the stderr one, and the SIGTERM stress case. |
| `apps/server/test/fixtures/detached-process.ts` | `launchDetachedServer`: the CLI's spawn, readiness through the provisioning socket, `closeStderr()`, `stop()`. |
| `apps/server/test/fixtures/stop-on-ready.ts` | `stopOnReady`: starts the server and sends SIGTERM on the first byte of its stdout. |
| `scripts/packaged/tests.json` | Entry `server-closed-stderr` (`outer`), reading the existing `TODO_HTTP_TEST_SERVER`. |

The stderr writers are untouched. No wire, op_log or CLI change, no `apps/cli` or `harness` edit, no new variable or
build in the manifest. Covering Scenarios: none (the L2 confirms with SURFACES).

### The guard ignores every stderr error

It is not limited to EPIPE. stderr is a diagnostic channel: whatever fails on it (EPIPE, EBADF, EIO, ENOSPC), losing a
line must never stop a serving server or change its exit code. Nothing is logged, because stderr is the only place the
server could log. **The recorder's worker thread writes no stderr and is untouched**: `main.ts` is also the worker's
entry (`new Worker(this.entry)` in the recorder queue), and the guard sits inside the branch that the worker does not
take. In the first version the guard ran before `runRecorderWorker()`, so it also ran in the worker; this report said
the worker was untouched, which was wrong until `afa8d1c8`. stdout (`lifetime.ts:155`) is `/dev/null` in the CLI's
start, so it needs nothing.

Veto option that was not taken: ignore EPIPE only and rethrow the rest. That would turn a full log disk into a dead
server.

### The handler is installed before anything announces readiness

`listenForStop()` runs before `endpoint.resolve(...)` (the CLI discovers the server through that endpoint, so it is the
first moment anyone can signal) and before the ready line. A SIGTERM during startup, before that point, keeps the
default action. The first signal removes both listeners, as `waitForStop` did, so a second SIGTERM during a slow
shutdown still ends the process at once. Not chosen: `process.exit()` or `exitCode = 0` (they do not touch a death by
signal, and could cut stdout); `once` for the stderr listener (a second error would then be unhandled).

## The writers

No `Effect.log*` and no `console.*` exist in any `src` of `apps/server` or `packages/*`. The stderr writers are:

| Writer | When |
| --- | --- |
| `apps/server/src/main.ts` `failed()` | startup failure; the CLI still reads the pipe, unless it is already gone |
| `apps/server/src/lifetime.ts` `todo-server: recording unavailable`, right after the ready line | startup, **right after the ready line** |
| `apps/server/src/lifetime.ts` the same line, from a promise callback | serve time, when the recorder's startup receipt is not `stored` |
| `packages/store/src/sqlite/store.ts` Purge-journal `error:` | serve time, after a Purge commits and its journal write fails |
| P3 128d243b's `warning:` line | not in this tree yet |

**The race at the first writer.** It follows the ready line and the endpoint's resolution in the same turn, and the CLI
destroys its end of the pipe as soon as it has the endpoint. Whether the line lands before or after the destroy is a
race the CLI can win. Unguarded, the loser exits 1 at shutdown; with the guard the race is harmless.

## How the server is started

`apps/cli/src/server-host.ts:39-50` (SURFACES' file, read only) spawns `todo-server` detached with
`stdio: ["ignore", "ignore", "pipe"]` and destroys `child.stderr` once the server is up. After that, and after the
short-lived CLI exits, every on-demand server has no stderr reader at all.

## The stderr probe: plain Bun 1.4.4, not the product; the Bun mechanism unproven

Plain Bun scripts, run as a detached child with `["ignore", "ignore", "pipe"]` and `child.stderr.destroy()` after
ready; Bun.serve on a **unix socket only**; no product binary, no port. Each row was run as the script and as the same
script compiled with `bun build --compile`. The write is `process.stderr.write` with no listener.

| Entry module | Where the write is made | Result |
| --- | --- | --- |
| finished loading (no top-level `await`) | timer; inside a request (it answered 200); promise callback; worker-message promise; with Bun.serve alive; with a Worker alive | **the process stops 3 to 55 ms later, exit 1, SIGTERM never handled.** 7 of 7, script and compiled |
| **still inside a top-level `await`** (what `main.ts` is while it serves) | timer; inside a request; promise callback; worker-message promise; with Bun.serve and a Worker alive | **keeps serving**: timers keep running (7 to 20 beats), the unix-socket ping answers 200 after the write, SIGTERM is handled, **exit 1**. 5 of 5, script and compiled |
| finished loading, with `process.stderr.on("error", ...)` | timer | keeps serving (4 to 15 beats), SIGTERM handled, **exit 0** (first probe, plain script) |

The write returns `false`, EPIPE arrives as an unhandled `error` event on `process.stderr`, and what the process does
next depends on the entry module's top-level `await`: pending, it keeps going and records exit 1; finished, it stops at
once. The compiled mutant run below matches the second row. I report the observed behaviour only; **why Bun does this
is unproven**, and so is any other Bun version.

The guard is right for two reasons: the exit code, and its independence from the shape of `main.ts`. A later change
that ended the top-level `await` early would turn an unguarded server into one that dies on its first stderr line.

## Fix round 1: the SIGTERM race

**What the L2 saw.** On the offer (main plus `bae2ae68`), the full suite was red: `server-recording-startup` "keeps
startup successful when foreign bytes occupy the recorder file" failed at `packaged-process.ts:96`,
`assert.equal(end.code, 0)`, `null !== 0`; the clean clone also reported `server-packaged-feed` 2/1. Two subset runs in
isolation were green.

**What the report said.** The failing case took 126.8 ms in all, so the helper's 5 s SIGKILL did not fire: the server
did not linger, it ended by a signal about 30 ms after the SIGTERM. The helper asserts the exit code before the signal,
so the signal's name is never printed.

**The mechanism.** `lifetime.ts` wrote the ready line (`:155` before the fix) and installed the SIGTERM handler only at
the last `yield*` (`:172`). A client that signals on seeing the ready line, as `launchServer().stop()` does, can arrive
in between, and with no listener the default action ends the process by SIGTERM: exit code null.

**My model, and where it was wrong.** A plain Bun model (an entry that a Worker re-enters, a worker whose open fails
after 30 ms, a unix-socket Bun.serve, the handler after the ready line; 14 busy processes on 10 cores, 600 interleaved
rounds per variant) reproduced a signal exit without the guard (7 of 600) and with it (12 and 10 of 600). It measured
a **shorter** ready-to-handler window with the guard, and I concluded that the guard did not widen the window. **That
conclusion was wrong for the product**: the A/B below shows the old head with the guard failing 10 of 30 startup stops,
the parent none of 30. The model has no Effect and no real worker, so it could not carry that part over. The "1 to 2
percent of loaded runs" in the message of commit `afa8d1c8` is **that model's number**, not a product measurement; the
product measurement is the table below. (An earlier comparison in the model, `out-A.json`, ran `main` after its load
had ended, and is not used.)

### The A/B in the product (window 15:29:51 to 15:37:02, rc 0)

The real gated files, under the profile and the same five controls, interleaved in a rotating order over 15 rounds,
four server binaries built beforehand, a patched copy of the helper in the tree logging each stop's exit code and
signal. Same test files for every build (HEAD's); only `apps/server/src` differs.

| Build | Source | sha256 of the server |
| --- | --- | --- |
| P | parent `27ba53d7`: no guard, handler after the ready line | `58039e30da6324da4553524aa6f34c3b759935bd1f18064c31f993ea678e6673` |
| H | old head `bae2ae68`: guard before the thread check (both threads), handler after the ready line | `269d4a82b6157dbbe09b0f47cf6fcca5a92fcf4d32df4dbdd3dbbddabce1108e` |
| F | the fix `afa8d1c8` | `96fe76c8858efa192b6916f0360b88169707fe352999004f4fefd5658961b32c` |
| L | F with the registration moved back after the ready line (the mutant of the fix) | `73dc043f4e5dca1459cbc46ff5377e5b87542e4c5f826b2ec841c26f82ed9dca` |

Stops logged by the helper, exit code / signal:

| Case | P | H | F |
| --- | --- | --- | --- |
| `server-recording-startup`, 30 starts | 30 x `0/null`, 30 of 30 passed | 20 x `0/null`, **10 x `null/SIGTERM`**, 10 of 30 failed | 30 x `0/null`, 30 of 30 passed |
| `server-packaged-feed`, 5 calls | 35 x `0/null`, 15 of 15 cases passed | 27 x `0/null`, **2 x `null/SIGTERM`**, 2 of 15 cases failed | 35 x `0/null`, 15 of 15 passed |
| stderr case (keeps serving, exit 0), 15 calls | failed 15 of 15 (exit 1, by design: no guard) | passed 15 of 15 | passed 15 of 15 |
| stress case (40 starts per call, 15 calls = 600 starts) | failed 15 of 15 | failed 15 of 15 | **passed 15 of 15, 0 of 600 bad** |

The mutant L (guard on the main thread, handler after the ready line) was run on the stress case only: **failed 15 of
15 calls**, 12 to 18 bad starts of 40 each (the first six: 16, 15, 17, 17, 18, 12). For the bad starts of the other
builds I kept the first calls: P 9, 8, 15 of 40; H 13, 16, 14 of 40. The stress case prints `code: null` for each bad
start but elides the signal name, so for it I have counts per call, not signal names.

What the A/B shows:

- **The race is old.** P also fails the stress case in about a quarter of its starts, because the stress signals on the
  first byte and the handler is installed late.
- **The guard made it likely.** With the usual helper (parse the line, then SIGTERM), P hit it in 0 of 65 stops and H in
  12 of 59. This confirms the L2's suspicion that the stderr guard mattered. The stress counts point the same way (P
  about 27 percent of starts, H 36, L 40) but are small samples.
- **Which half of the guard widened the window is not isolated.** No build ran the startup file with the main-thread
  guard and the late handler (L ran only the stress case), so I cannot say whether the main thread's early stream
  creation, the worker's, or both did it. 3b moves the guard off the worker for correctness and does not claim to be the
  cure.
- **F closes it whatever the guard does**: 0 bad stops in 65 usual-helper stops and 0 of 600 stress starts, and the
  stress case fails the mutant in every call.

### The stress case

`stops cleanly on a SIGTERM sent at the first byte of the ready line, every time`: 40 starts, 8 at a time (that is the
only load, no spinners), each with a foreign recorder file so that the server also writes `recording unavailable`; each
must end `{ code: 0, signal: null }` inside 2 s. It took **2401 ms** in the full suite (the stderr case 393 ms), inside
the bound of 10 s. A race this narrow is caught only now and then in general; the measured fact is that on the mutant it
went red in 15 of 15 calls. It is a regression net, not a proof that no window remains.

## Candidate 15 (source only, `d9a9ef9a`)

No stderr guard: no `EPIPE`, `SIGPIPE` or stderr `error` handler in `apps/server/src`, `apps/cli/src` or
`apps/electron/src`; its entry is `BunRuntime.runMain`. It never needed one. Its server was a launchd LaunchAgent
(`apps/server/src/lifecycle.ts`: `install`, `uninstall`, `status`), and nothing spawned it: the only `spawn(` calls are
`dscl`, an Electron attachment helper and `launchctl`. Its stderr was launchd's log file, and there was no client that
signalled on a ready line. The detached pipe the CLI closes is new in the rewrite, so there is nothing to carry over.
Parity is outcome (L3 12:30): the rewrite's server must keep serving and exit 0, as c15's did.

## The stderr test

`apps/server/test/packaged-closed-stderr.test.ts`, first case, runs the compiled `todo-server` the way the CLI starts
it (`launchDetachedServer`: detached, `["ignore", "ignore", "pipe"]`, the CLI's environment, `TODO_PORT` 0). Because
stdout is ignored, readiness is the provisioning socket answering the endpoint, as for client-core. Then:

1. the parent destroys the stderr pipe (what the CLI does);
2. init a Profile, sign in, create a Task, Delete it, store a Snapshot (the server makes its private folder);
3. the **forced serve-time line**: a directory at `snapshots/purged.json`, then `POST .../purge`. The Purge commits,
   its journal write fails, and the Store writes `todo-store: error: Purge committed, purged-id journal pending` to a
   stderr nobody reads. Same fault as `packaged-snapshots-purge.test.ts`;
4. **positive control**: the next write is refused `500 InternalError "Storage operation failed"`, because the journal
   is marked pending just before the stderr write, so the write ran;
5. the server keeps serving: `/health`, a read, the fault cleared, a write (which heals the journal), and the child has
   neither exited nor been signalled;
6. SIGTERM, then exactly `{ code: 0, signal: null }`.

## Proof

### First window (guard only), 14:46:15 to 14:55 -05, on `1b3f07b5`

| Run | Time (-05) | Result |
| --- | --- | --- |
| G, subset `server-closed-stderr` | 14:46:28 to 14:46:38 | rc 0, passed=1; server `f76066b6b9210a8dfcb6503f298c087225252999ae60f78dfa4f3c5647c79db8` |
| R = the mutant (listener and comment removed; `git diff 27ba53d7… -- apps/server/src` was 0 lines, so the tree equals the parent's `src`) | 14:47:12 to 14:47:21 | **rc 13, passed=0 failed=1**; mutant server `47f3825dfa3151ed59ebfe6cedd514b0f6dd4a2637f7a7bca9b013efa66288c5`. Red on the exit-code assertion `expected { code: 1, signal: null } to deeply equal { code: 0, signal: null }`; every assertion before it passed |
| C, full `suite.ts all` on the clean head | 14:48:22 to 14:51:27 | rc 0, TOTAL passed=284 failed=0 skipped=0 bad-runs=0, files=56, census clean |

That window did not catch the SIGTERM race: all three runs were green, and the offer's gate was red afterwards.

### Fix round 1 window, 15:29:51 to 15:40:44 -05, on `7cccf452`

| Run | Time (-05) | Result |
| --- | --- | --- |
| (1) A/B/C/L, 15 rounds (above) | 15:29:51 to 15:37:02 | rc 0 |
| (2) full `suite.ts all` on the clean head | 15:37:13 to 15:40:33 | **rc 0, TOTAL passed=285 failed=0 skipped=0 bad-runs=0, files=56, census clean** |

Census at 15:40:44: `lsof` on 14310 rc 1, the lock free, no process of mine left (the owner's server, pid 605,
untouched). The helper patch lives outside git history; it was restored with `git checkout` and `git status` was empty
before (2) started and after.

Checks run as their own calls, with no port, each rc 0: `suite.ts check` (56 files, 55 variables, 36 builds), `biome
check` on the changed files, the `apps/server` typecheck, `scripts/check-structure.ts`.

Evidence, local and git-ignored: `.scratch/evidence/` (both full-suite outputs, the A/B driver output, the mutant's JSON
report), `.scratch/ab/` (the driver, the variant builder, `results-*.json`), `.scratch/packaged/logs`,
`.scratch/probe/` (p1 and p2: the stderr probes; p3: the worker-shutdown model).

**§6 note.** The stderr probes (p1, p2) ran from a scratchpad outside the workspace and without `--no-install`; every
import in them is a `node:` builtin, no package specifier was resolved, no `node_modules`, `package.json` or lockfile was
created, and no network activity was observed. The L3 accepted this exposure report at 14:56. The p3 model and the A/B
driver and variant builder ran inside the worktree's `.scratch/` with `bun --no-install`; the variant builder's
compiles are the repo's own `scripts/compile.ts` on workspace sources, as in every build, and the subset runner's build
stage is the L2's tool.

## Commits

| Commit | What |
| --- | --- |
| `251a1b66bd145164e24f826946ba726e14aed65f` | the packaged test, the fixture, the manifest entry (red on its parent) |
| `1b3f07b5b0afc8cad6c5a99518e952cb53efa3ae` | the guard |
| `59eec5a555d53a406adfa23e900a9cdacf3150ce` | comment-only: the comments said "exits 1 within milliseconds"; corrected after the mutant run |
| `bae2ae68fc7c184d66a0872e2ddfbd261e67ec56` | the first report |
| `afa8d1c8d5c8689a9efc52555ba534e66ae32f51` | fix round 1: `listenForStop()` before the endpoint and the ready line; the guard moved inside the `runRecorderWorker()` branch |
| `7cccf452fdf2d481b270b770d79d4b5a246793e1` | fix round 1: the stress case and `stop-on-ready.ts` |
| this report | docs only |

## Process notes

- Fix rounds: 1 of 3 (the SIGTERM race). The comment-only commit corrects a statement of mine, not a failing gate.
- Friction log: no `todo` CLI error and no workaround of a missing CLI capability (workers do not run the CLI).
- Beyond the plan: the comment-only commit and fix round 1 (announced to the L2 before each, accepted; the L3 ruled
  the shutdown fix is part of this unit).
- Builds of the four A/B variants wrote each variant's `apps/server/src` into the tree, compiled it, and restored it with
  `git checkout`; the tree was clean afterwards (`git status` empty).
- Two corrections of mine, both found by the product and not by a model: the compiled server does not die on the stderr
  write (my first probe), and the stderr guard does widen the SIGTERM window (my worker-shutdown model).
- A shared-fixture note, not done: `packaged-process.ts` asserts the exit code before the signal, so a signal exit
  prints `null !== 0` with no signal name. Asserting the signal first (or printing it) would have named the race at once.

## Unproven

- **Why Bun** keeps going when the entry module is inside a top-level `await` and stops when it is not: observed, not
  explained. Any other Bun version is untried.
- **Which half of the guard** (main thread or worker thread) widened the SIGTERM window: not isolated, and why a stream
  created early would widen it is not explained.
- A real `todo` CLI starting a real server on demand and then triggering a stderr line (the tests mirror the CLI's spawn
  options; `server-host.ts` has no test that pins them, so a change there is not caught here).
- The writer at the promise callback on the compiled server itself (covered by the plain-Bun probe's promise-callback
  shape, not forced through the product).
- P3 128d243b's `warning:` line, which is not in the tree.
- That no window remains: a SIGTERM before `listenForStop()` runs, during startup, still takes the default action by
  design, and the stress case is a regression net.
- The clean-clone gate and `pnpm check` on the final head (the L2's).

Proof levels (§8): **logic passes** is shown, through the compiled server, with a mutant that goes red (the stderr case)
and an interleaved A/B on four builds (the SIGTERM case). **Looks right in a capture** does not apply. **Used for real**
is not shown.
