# P1 8d9ecfdd: a detached server survives a closed stderr

**The product survives an unguarded stderr write today only because `main.ts` is still inside its top-level `await`,
which is fragile safety, and the guard removes the fragility.**

Task `8d9ecfdd-87c3-4f66-8203-67e74f7a232e` (`rw-p2-server-stderr-epipe`, raised to P1 by the L3), PLATFORM worker,
branch `platform/p1-8d9ecfdd-server-stderr-epipe` from main `27ba53d7993c4e2ec3cf94b539eb3d86c74fe4d0`. It lands
before or with P3 128d243b, whose new `warning:` line would hit the same stream.

## Status and corrected severity

Done on the worker's side: one guard, one packaged test, both proven on compiled binaries. The L2's `pnpm check` and
clean-clone gate on the final head are not part of this report.

**Severity, corrected.** My first note said the server "DIES 36 ms after the write". That was true of a plain Bun
script and **false for the compiled server**. The packaged mutant (the parent's source, no listener) showed:

- the compiled server **keeps serving** after the stderr write: the 500 control, health, a read, a write and
  "child still running" all passed;
- it **exits 1 instead of 0** at SIGTERM, and that exit code is the only thing the mutant turns red.

So "keeps serving" holds even unguarded, for this trigger, today. "Exits 0 on a normal shutdown" does not. The reason
is below: `main.ts` sits inside `await Effect.runPromiseExit(...)` for as long as it serves.

## What changed

| File | Change |
| --- | --- |
| `apps/server/src/main.ts` | `process.stderr.on("error", () => undefined)` after the imports and before `runRecorderWorker()`, with a comment. |
| `apps/server/test/packaged-closed-stderr.test.ts` | The packaged test (below). |
| `apps/server/test/fixtures/detached-process.ts` | `launchDetachedServer`: the CLI's spawn, readiness through the provisioning socket, `closeStderr()`, `stop()`. |
| `scripts/packaged/tests.json` | Entry `server-closed-stderr` (`outer`), reading the existing `TODO_HTTP_TEST_SERVER`. |

The writers are untouched. No wire, op_log or CLI change, no `apps/cli` or `harness` edit, no new variable or build in
the manifest. Covering Scenarios: none (the L2 confirms with SURFACES).

### The guard ignores every stderr error

It is not limited to EPIPE. stderr is a diagnostic channel: whatever fails on it (EPIPE, EBADF, EIO, ENOSPC), losing
a line must never stop a serving server or change its exit code. Nothing is logged, because stderr is the only place
the server could log. The recorder's worker thread writes no stderr and is untouched. stdout (`lifetime.ts:155`) is
`/dev/null` in the CLI's start, so it needs nothing.

Veto option that was not taken: ignore EPIPE only and rethrow the rest. That would turn a full log disk into a dead
server.

## The writers

No `Effect.log*` and no `console.*` exist in any `src` of `apps/server` or `packages/*`. The stderr writers are:

| Writer | When |
| --- | --- |
| `apps/server/src/main.ts:12` `failed()` | startup failure; the CLI still reads the pipe, unless it is already gone |
| `apps/server/src/lifetime.ts:165` `todo-server: recording unavailable` | **right after the ready line** |
| `apps/server/src/lifetime.ts:169` the same line, from a promise callback | serve time, when the recorder's startup receipt is not `stored` |
| `packages/store/src/sqlite/store.ts:430` Purge-journal `error:` | serve time, after a Purge commits and its journal write fails |
| P3 128d243b's `warning:` line | not in this tree yet |

**The `lifetime.ts:165` race.** That write follows the ready line and the endpoint's resolution in the same turn, and
the CLI destroys its end of the pipe as soon as it has the endpoint. Whether the line lands before or after the
destroy is a race the CLI can win. Unguarded, the loser exits 1 at shutdown; with the guard the race is harmless.

## How the server is started

`apps/cli/src/server-host.ts:39-50` (SURFACES' file, read only) spawns `todo-server` detached with
`stdio: ["ignore", "ignore", "pipe"]` and destroys `child.stderr` once the server is up. After that, and after the
short-lived CLI exits, every on-demand server has no stderr reader at all.

## The probe: plain Bun 1.4.4, not the product; the Bun mechanism unproven

Plain Bun scripts, run as a detached child with `["ignore", "ignore", "pipe"]` and `child.stderr.destroy()` after
ready; Bun.serve on a **unix socket only**; no product binary, no port. Each row was run as the script and as the
same script compiled with `bun build --compile`. The write is `process.stderr.write` with no listener.

| Entry module | Where the write is made | Result |
| --- | --- | --- |
| finished loading (no top-level `await`) | timer; inside a request (it answered 200); promise callback (the `lifetime.ts:169` shape); worker-message promise; with Bun.serve alive; with a Worker alive | **the process stops 3 to 55 ms later, exit 1, SIGTERM never handled.** 7 of 7, script and compiled |
| **still inside a top-level `await`** (what `main.ts` is while it serves) | timer; inside a request; promise callback; worker-message promise; with Bun.serve and a Worker alive | **keeps serving**: timers keep running (7 to 20 beats), the unix-socket ping answers 200 after the write, SIGTERM is handled, **exit 1**. 5 of 5, script and compiled |
| finished loading, with `process.stderr.on("error", ...)` | timer | keeps serving (4 to 15 beats), SIGTERM handled, **exit 0** (first probe, plain script) |

What this shows: the write returns `false`, EPIPE arrives as an unhandled `error` event on `process.stderr`, and what
the process does next depends on the entry module's top-level `await`: pending, it keeps going and records exit 1;
finished, it stops at once. The compiled mutant run below matches the second row exactly. I report the observed
behaviour only; **why Bun does this is unproven**, and so is any other Bun version.

The consequence for the design: the guard is right for two reasons, the exit code, and its independence from the shape
of `main.ts`. A later change that ended the top-level `await` early (a `void` instead of an `await`, a restructure
into a returned promise) would turn an unguarded server into one that dies on its first stderr line.

Probe sources are local evidence (`.scratch/probe/p1` and `p2`, git-ignored). **§6 note:** the probes ran from a
scratchpad outside the workspace and without `--no-install`; every import in every probe file is a `node:` builtin
(`node:fs`, `node:path`, `node:child_process`, `node:worker_threads`), no package specifier was resolved, no
`node_modules`, `package.json` or lockfile was created, and no network activity was observed. The two
`bun build --compile` runs bundled two modules, no package. The L3 accepted this exposure report at 14:56.

## Candidate 15 (source only, `d9a9ef9a`)

No stderr guard: no `EPIPE`, `SIGPIPE` or stderr `error` handler in `apps/server/src`, `apps/cli/src` or
`apps/electron/src`; its entry is `BunRuntime.runMain`. It never needed one. Its server was a launchd LaunchAgent
(`apps/server/src/lifecycle.ts`: `install`, `uninstall`, `status`), and nothing spawned it: the only `spawn(` calls are
`dscl`, an Electron attachment helper and `launchctl`. Its stderr was launchd's log file. Its writers were
`apps/server/src/database-endpoint.ts:187` (a JSON line), and `Effect.logError` at `scheduler.ts:29` and
`task-search-cache-hygiene.ts:26`. The detached pipe the CLI closes is new in the rewrite, so there is nothing to
carry over. Parity is outcome (L3 12:30): the rewrite's server must keep serving and exit 0, as c15's did.

## The packaged test

`apps/server/test/packaged-closed-stderr.test.ts` runs the compiled `todo-server` the way the CLI starts it
(`launchDetachedServer`: detached, `["ignore", "ignore", "pipe"]`, the CLI's environment, `TODO_PORT` 0). Because
stdout is ignored, readiness is the provisioning socket answering the endpoint, as for client-core. Then:

1. the parent destroys the stderr pipe (what the CLI does);
2. init a Profile, sign in, create a Task, Delete it, store a Snapshot (the server makes its private folder);
3. the **forced serve-time line**: a directory at `snapshots/purged.json`, then `POST .../purge`. The Purge commits,
   its journal write fails, and the Store writes `todo-store: error: Purge committed, purged-id journal pending` to a
   stderr nobody reads (`store.ts:430`). Same fault as `packaged-snapshots-purge.test.ts`;
4. **positive control**: the next write is refused `500 InternalError "Storage operation failed"`, because the journal
   is marked pending just before the stderr write, so the write ran;
5. the server keeps serving: `/health`, a read, the fault cleared, a write (which heals the journal), and the child
   has neither exited nor been signalled;
6. SIGTERM, then exactly `{ code: 0, signal: null }`.

## Proof

All runs under the L2's START and the 14310 lease (14:46:15 to 14:55 -05), `lockf -k -t 0` on every run, on build
`1b3f07b5b0afc8cad6c5a99518e952cb53efa3ae` (the guard commit; the commits after it change comments only).

| Run | Time (-05) | Result |
| --- | --- | --- |
| **G**, subset `server-closed-stderr` on the head | 14:46:28 to 14:46:38 | rc 0, passed=1 failed=0 skipped=0, census clean. Server `f76066b6b9210a8dfcb6503f298c087225252999ae60f78dfa4f3c5647c79db8`; the bundle holds the guard and the build id is the head SHA |
| **R = the mutant**: the listener and its comment removed; `git diff 27ba53d7… -- apps/server/src` was 0 lines, so the tree **equals the parent's `src`** | 14:47:12 to 14:47:21 | **rc 13, passed=0 failed=1.** Mutant server `47f3825dfa3151ed59ebfe6cedd514b0f6dd4a2637f7a7bca9b013efa66288c5`. The failure is the exit-code assertion: `expected { code: 1, signal: null } to deeply equal { code: 0, signal: null }`; every assertion before it passed |
| **C**, full `suite.ts all` on the clean committed head | 14:48:22 to 14:51:27 | **rc 0**, TOTAL passed=284 failed=0 skipped=0 bad-runs=0, files=56, census clean |

R and the mutant are one run: the guard commit changes `main.ts` only, so the mutant is the parent. The test **reached
its rule**: the journal-pending 500 control passed on the mutant, so the stderr write ran before the process exited
1. The mutant binary was recorded, deleted (`lsof` rc 1, standalone `rm` of the literal path) and `main.ts` restored
with `git checkout` (rc 0, `git status` empty). End-of-window census, 14:51:35: `lsof` on 14310 rc 1, lock free, no
process of mine left (the owner's server, pid 605, untouched).

Checks run as their own calls, with no port, each rc 0: `suite.ts check` (56 files, 55 variables, 36 builds), `biome
check` on the changed files, the `apps/server` typecheck, `scripts/check-structure.ts`. The test file went in first and
is red on its parent by construction: the first commit has no guard, so it is the mutant.

Evidence, local and git-ignored: `.scratch/evidence/full-suite-14-48-22.out`,
`.scratch/evidence/r-mutant-server-closed-stderr.json`, `.scratch/packaged/logs`, `.scratch/probe/`.

## Commits

| Commit | What |
| --- | --- |
| `251a1b66bd145164e24f826946ba726e14aed65f` | the packaged test, the fixture, the manifest entry (red on its parent) |
| `1b3f07b5b0afc8cad6c5a99518e952cb53efa3ae` | the guard |
| `59eec5a555d53a406adfa23e900a9cdacf3150ce` | comment-only: the guard and test comments said "exits 1 within milliseconds"; corrected after the mutant run. Announced to the L2 before it was made, and accepted |
| this report | docs only |

## Process notes

- Fix rounds: none. The comment commit corrects a statement of mine, not a failing gate.
- Friction log: no `todo` CLI error and no workaround of a missing CLI capability (workers do not run the CLI).
- Beyond the plan: the comment-only commit (announced and approved). `git add` of the new files was needed before
  `suite.ts check` could see them, since the checker uses `git grep`.

## Unproven

- **Why Bun** keeps going when the entry module is inside a top-level `await` and stops when it is not: observed, not
  explained. Any other Bun version is untried.
- A real `todo` CLI starting a real server on demand and then triggering a stderr line (the test mirrors the CLI's
  spawn options; `server-host.ts` has no test that pins them, so a change there is not caught here).
- The `lifetime.ts:169` writer on the compiled server itself (covered by the plain-Bun probe's promise-callback shape,
  not forced through the product).
- P3 128d243b's `warning:` line, which is not in the tree.
- The clean-clone gate and `pnpm check` on the final head (the L2's).

Proof levels (§8): **logic passes** is shown, through the compiled server and with a mutant that goes red. **Looks right
in a capture** does not apply. **Used for real** is not shown.
