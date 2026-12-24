# Harness

## Scenario files

A Scenario is a JSON file. Its `id` identifies it in the Ledger. Keep that id stable across edits. Step ids are unique within a Scenario. Both kinds of id use lowercase ASCII letters, digits, and single hyphens between groups.

| Field | Meaning |
| --- | --- |
| `id` | Scenario id. |
| `steps` | Nonempty array in execution order. |
| `steps[].id` | Step id used in results, normalization entries, and bindings. |
| `steps[].surface` | `http`, `cli`, `sse`, or `electron`. |
| `steps[].input` | JSON value passed to the registered Driver for the surface. The Driver owns the input contract. |
| `steps[].expect` | Exact checks on the observation. Each check has a `path`, a JSON `value`, and optional `bindings` that fill null slots in that value. For an array, `{ "path": "/body/tasks", "arrayLength": 1 }` checks its exact size while leaving individual entries available for other assertions. Use `[]` to collect an observation without a check. |
| `steps[].bindings` | Optional array of earlier observations to use as this step's input values. |
| `steps[].capture` | Optional array of generated scalar pointers. Each capture must feed a later binding in the same run. |
| `normalize` | Array of registered normalization entries. Each entry names a `step` and one exact `path` in its observation. |
| `differences` | Optional Ledger witnesses. Each names `row`, `ruling`, `step`, `path`, `candidate`, and `rewrite`. |

Paths are exact JSON Pointers. `/rows/1/id` picks the second row's id. Escape `~` as `~0` and `/` as `~1` in object keys. For example, `/a~1b/~01` addresses key `~1` inside key `a/b`. Array indices are decimal without leading zeros except for `0`. The empty pointer addresses the whole JSON value. The decoder rejects `*` anywhere in a pointer and rejects the empty pointer in `normalize`. The runner checks literal expectations against the original observations.

To reuse a generated value, put `null` at the destination in `input` and add a binding with `inputPath`, the earlier `step` id, and the source `path`. For example, a step with input `["show", null]` can use this binding:

```json
{ "inputPath": "/1", "step": "create-task", "path": "/id" }
```

Each binding fills one slot with one scalar from a completed step in the same run. A missing or compound source fails the consuming step before its Driver runs.

To compare an object with values returned earlier in the same run, put
`bindings` on the expectation. Each `valuePath` points to a null slot
relative to the expectation's `value`. The outer `path` still points into
the current observation. The runner resolves the bindings before it calls
the Driver and then compares the whole expected value.

```json
{
  "path": "/frame",
  "value": { "event": "reload", "data": { "generation": null, "seq": null } },
  "bindings": [
    { "valuePath": "/data/generation", "step": "restore", "path": "/body/generation" },
    { "valuePath": "/data/seq", "step": "restore", "path": "/body/operation_position/seq" }
  ]
}
```

## Run a Scenario

Call `loadScenario(file)` with a path or file URL, or `decodeScenario(document)` with parsed JSON. Both return a decoded Scenario. `runScenario(document, options)` validates the entire document and confirms every Driver is registered before acquiring the session. Invalid documents and missing registrations reject with `ScenarioValidationError`.

Pass one `withSession(use, signal)` factory and a `drivers` record keyed by surface. The factory acquires a fresh session each time, calls and awaits `use(session)` once, and releases the session before it settles. Make acquisition honor the signal. Each Driver receives `{ session, input, signal }` and returns a JSON observation. Use the signal for cancellable work and have the session own any outstanding work that needs cleanup. The runner stops waiting on the active Driver when the signal aborts, then waits for the session factory to settle.

```ts
import { cliDriver, httpDriver, loadScenario, runScenario } from "./harness/src/index.ts";

const scenario = await loadScenario("harness/fixtures/m1-3/compiled-health.json");
const result = await runScenario(scenario, {
  withSession: (use) => candidate.withSession(use),
  drivers: { cli: cliDriver(), http: httpDriver },
  signal,
});
```

In this example, `candidate` is the M1-2 runner, and `signal` is also passed to `withCandidate15Runner`. The smoke reads the build from `GET /health` and binds it into the exact `todo --version` stdout. [Compiled proof caller](scripts/scenario-candidate15-smoke.ts)

A result gives the Scenario id, the original normalization entries, and the ordered observations by step id. On an assertion failure it includes the failed step's observation and the expected and actual values at each mismatched path. A missing value has its own tag. Driver refusals, unavailable bindings, invalid normalization values, and aborts each record the relevant step when one has started. A teardown failure retains any Scenario failure that preceded it. The first failed step ends the run.

## Run the Oracle

Pass one Scenario and two build adapters to `runOracle(document, { candidate, rewrite, signal })`. Each adapter supplies its own `identity`, `withSession` factory, and Drivers. For a compiled build, record its source, version, and CLI and server SHA-256 values. For a controlled fixture, name its source. Each factory owns the fresh session and waits for teardown before it settles.

- `matched` requires two completed runs and a witness for every permitted difference the Scenario claims.
- `different` means the runs completed and the Oracle found an unexpected difference or an unwitnessed claim.
- `incomplete` reports a failure or cancellation on at least one side. Read each side's Scenario result for the step, raw observation, and failure.

The result retains each build's original observations and raw Driver evidence. For CLI JSON, the Oracle compares parsed stdout, exit status, and stderr. Raw stdout stays in evidence. For md, table, help, or exact error lines, use a `bytes` expectation at the exact UTF-8 text pointer. Its parts are literal strings and earlier `{ step, path }` bindings. Each run must match the resulting bytes, including whitespace and line endings. See the `version` step in the [protected-session Scenario](fixtures/m1-8/protected-sessions.json).

Use `capture` for generated values that the Scenario can verify elsewhere. The registry includes the health build, created Task id, public Restore Generation, the first Task and credential timestamps, and the Create sequence. The Oracle preserves both observed literals. Each later binding checks its build's own value. For the Task core Scenario, `equalsCapture` checks the second occurrence of a timestamp in the same response. `seqOffset` expresses a later sequence relative to Create, including after a rejected attempt. Use literal expectations for stable fields. The registry validates the init receipt's intrinsically unbindable UTC timestamp on each run. [Volatility registry](src/oracle-volatility.ts)

An Edit `/json/from_version` binding may name a `versionRow` and an earlier source step. The candidate uses the row's `row_version` pointer and the rewrite uses its `version` pointer. The source status, complete literal Version witnesses and positive concurrency Version must agree before the Edit is sent. `runOracle` supplies each build role. For an individual replay, pass `buildRole: "candidate"` or `buildRole: "rewrite"` to `runScenario`. [Task core Scenario](scenarios/m2-9-task-core.json)

Each `differences` entry names its actual Ledger row, exact ruling, step, pointer, and both observations. Use `{ "kind": "missing" }` for absence and `{ "kind": "value", "value": null }` for an actual null. The Ledger's witness specs own the eligible operations, pointers, and any fixed literals. The health example uses two distinct rows on the same response. A dropped route uses an HTTP `probe`, which validates the candidate's declared response and records whether the rewrite omitted the operation and returned 404. The Oracle keeps this evidence outside the public differences. [Health example](fixtures/m1-8/health-additions.json) [Ledger witness specs](ledger/witness-specs.ts)

Keep raw results in a private directory under ignored `.scratch/evidence/`. Raw stdout and HTTP observations can contain scratch credentials. A controlled match or two runs of the same build demonstrate Oracle behavior. Rewrite Parity requires the compiled candidate and rewrite on the intended Ledger Scenario.

The five apply steps of `http-m62-import` use the rewrite witness
`{"kind":"import-snapshot-id"}` for the approved addition at
`/body/snapshot_id`. It requires a UUIDv4 on the rewrite and absence on
candidate 15. The Oracle retains the actual id. Preview steps cannot use it.

## Restart an M6-3 server

Use an HTTP step with `"input": {"kind":"m63-restart"}` and
`"expect": [{"path":"/restarted","value":true}]`. The session stops its own
server, checks that its group and listener are gone, and starts the same
build on the same scratch database with port 0. It verifies health before
publishing the new endpoint. The previous and new ports are in Driver
evidence. Reopen any streams after restart, using the same names if desired.

Run the live proof on macOS with the same absolute paths as the Oracle.

```sh
bun harness/scripts/m63-restart.ts "$retained_candidate_bin" "$bin" "$build_receipt"
```

## Candidate 15 runner

Run the supervisor with Bun on macOS from a full-access shell. Node is required for the five standing-orders isolation controls. Each runner proves a fresh sandbox profile before it launches a candidate executable. It uses an exclusive loopback listener on 14310 for the controls and stops if the port is occupied.

`withCandidate15Build` takes an absolute path to a local candidate repository and the absolute pnpm store path. It makes an independent detached clone in the user temp directory, uses the cached lockfile dependencies, and compiles `todo` and `todo-server` with the clone's own compiler script. It supplies an absolute bin directory for the duration of the callback. For an existing build, pass the directory directly to `withCandidate15Runner`. Supply only binaries from the pinned source. The runner reports their SHA-256 hashes and checks the CLI and HTTP build and contract values.

```ts
import { withCandidate15Runner } from "./harness/src/index.ts";

await withCandidate15Runner({ binDirectory }, async (candidate) => {
  await candidate.withSession(async (session) => {
    const result = await session.cli(["--version"]);
    const health = await session.request("/health");
    console.log(result.exitCode, health.status);
  });
});
```

Use one `withSession` callback per Scenario. Await each command and request within its callback. The session owns a fresh HOME, SQLite database, credential state, and kernel-assigned port. Supply scratch fixture paths for CLI file arguments. The CLI returns stdout, stderr, exit code, and signal. Pass any scratch passphrase on stdin. The runner controls `--db` and `--server` and refuses the `reset-passphrase` subcommand, which uses macOS account authentication.

`session.request` forwards a bounded, buffered request to the owned server through a sandboxed client. The supervisor checks the listener against the server PID before dispatch. The client checks the destination again and returns redirects as responses. To cancel a run, pass an `AbortSignal` in the runner options. The supplied smoke script connects SIGINT and SIGTERM to that signal. Session cleanup stops the owned groups, checks them with `ps`, and removes the scratch files.

Run the smoke with a pinned build directory or build from source. Set `HOME`, `USERPROFILE` and `TMPDIR` to existing scratch directories under your user temp directory first. Resolve the pnpm store path before switching HOME.

```sh
sh scripts/disk-guard.sh batch
bun harness/scripts/candidate15-smoke.ts --built "$C15_BIN_DIRECTORY"
bun harness/scripts/candidate15-smoke.ts --build "$C15_SOURCE_REPO" "$PNPM_STORE"
```

Use either smoke command for a run. The source build requires the packages in the local pnpm store. If `lsof` cannot confirm that a Bun build temporary is closed, the runner preserves the build root and prints its path. Keep raw logs in the ignored `.scratch/` directory. See [M1-2 evidence](../docs/units/M1-2.md) for results and test details.

The scratch scope checks the allocated directory's identity and purpose prefix before removal. Build cleanup verifies the direct children it uses. A replacement directory or symlink at a cleanup target leaves the scratch root in place and reports the refused path.

To run the M1-3 data fixtures, set `WORKTREE` to the absolute path to this checkout. Use the retained pair under the same scratch HOME and TMPDIR.

```sh
pnpm --dir "$WORKTREE" exec bun "$WORKTREE/harness/scripts/scenario-candidate15-smoke.ts" --built "$C15_BIN_DIRECTORY"
```

The proof exercises success, a literal mismatch, a Driver refusal, and cancellation. It exits 0 when all four results and their session cleanup match the assertions. [M1-3 evidence](../docs/units/M1-3.md)

## CLI Driver

Register `cliDriver()` as `drivers: { cli: cliDriver() }`. Use
`(use) => candidate.withSession(use)` for candidate 15. The on-demand runner
supplies its own `withSession` function. Each step supplies the executable's
arguments as a JSON array. Keep an argument with spaces in one array element.
Use the CLI's own option syntax for literal values that start with a dash. The
Driver passes `--` and every other argument through unchanged.

```json
{
  "id": "list",
  "surface": "cli",
  "input": { "argv": ["list", "--format", "json"], "output": "json" },
  "expect": [
    { "path": "/exitCode", "value": 0 },
    { "path": "/signal", "value": null }
  ]
}
```

`output` selects the observation only. Add `--format json` to `argv` when the
command needs it. `exitCode` is numeric for a normal exit, even on a CLI refusal.
A signal exit has null `exitCode` and a signal name. An optional `stdin` string
is sent as UTF-8 and followed by EOF. Use it for fixture passphrases with
`--password-stdin`.

| Output | Observation below `/output` |
| --- | --- |
| `json` | `{ kind: "json", value, stderr }`. The value is the parsed stdout, including the CLI's own error envelope. Stderr retains its exact bytes. Assert fields at exact pointers such as `/output/value/code` for candidate 15. |
| `json` with empty, invalid, or non-UTF-8 stdout | The step fails after the Driver sends the raw receipt to the evidence callback. |
| `bytes` | `{ kind: "bytes", stdout, stderr }`. Use this for Markdown, table, plain help, version, and exact error text. Each stream is `{ encoding, data }`, with exact UTF-8 text or base64 for other bytes. Include trailing newlines in assertions. |

Pass `cliDriver(recordEvidence)` to retain stdout and stderr for each completed
process in the ignored evidence directory. The callback receives the exit
status and both streams in the same byte representation. JSON mode keeps
the original stdout only in the receipt. Use fixtures whose output is safe
to retain. The Driver passes no argv or stdin to the evidence callback.

The macOS supervisor proves the sandbox profile before use. The on-demand
runner provides a fresh working directory, HOME, database path, and
`TODO_PORT=0` to the CLI and its descendants. The test fixture passes
descriptor 3 to each descendant and keeps it open for that process's
lifetime. The supervisor
uses the per-launch file identity to find detached groups after CLI exit
and after a working-directory change. It checks that every group member
holds that identity before each signal and verifies that the groups end
before removing scratch. A teardown refusal preserves the scratch directory.
The Driver makes no HTTP requests.

See [M1-5 proof and reproduction](../docs/units/M1-5.md) for the compiled
consumer, the on-demand fixture, and the M4-8 product startup proof boundary.

## HTTP Driver

Register the exported `httpDriver` as `drivers: { http: httpDriver }`. Use the runner's `withSession` factory as above. The Driver uses the session's owned `request` method and loads `GET /openapi.json` once for that session. Give each server run its own session object.

| Step input | Observation |
| --- | --- |
| `{ "kind": "request", "method": "GET", "path": "/health" }` | `status`, `contentType`, lowercase declared `headers`, and the raw parsed `body`. Bodyless responses have a null body. |
| `{ "kind": "openapi" }` | HTTP 200, JSON media, parsed document in `body`, sorted `operations` as `METHOD /template` strings, and the served byte hash in `sha256`. Assert the phase's entire catalog at `/operations`. The publication operation is absent from the document. |
| `{ "kind": "absent", "method": "POST", "path": "/local/nudge" }` | HTTP 404 and `operation: null`. The step fails if the operation appears in the served document or the request returns another status. |

Both special steps expose `/headers/x-todo-contract-major` when the response supplies it. Assert `/headers` equals `{}` to check its absence on candidate 15. Use an `openapi` step with a literal `/sha256` when the build promises exact publication bytes. Compare the parsed document with an independent pin when formatting can differ.

A `request` accepts a concrete `path` or an array of unencoded `segments`. Each segment becomes one encoded path segment. Put query parameters in an inline query or a `query` object of string values. Use scalar bindings to fill a null segment with a returned id. The same binding mechanism accepts a raw Session credential at `/bearer` and a number at a slot such as `/json/from_version`. The [Task core HTTP Scenario](fixtures/m1-9/m1-9-http-task-core.json) sends Delete with a bound Task id and `query: { "from_version": "5" }`.

```json
{
  "id": "show-task",
  "surface": "http",
  "input": {
    "kind": "request",
    "method": "GET",
    "segments": ["profiles", "m1-4-fixture", "tasks", null],
    "bearer": null
  },
  "bindings": [
    { "inputPath": "/segments/3", "step": "create-task", "path": "/body/id" },
    { "inputPath": "/bearer", "step": "sign-in", "path": "/body/credential" }
  ],
  "expect": [
    { "path": "/status", "value": 200 },
    { "path": "/body/title", "value": "HTTP Driver fixture task" }
  ]
}
```

A conditional Catalog query can bind its `/query/known_seq` with `format: "decimal"` to an earlier Catalog response at `/body/position/seq`. The sequence must be a nonnegative safe integer. The HTTP driver receives its decimal string.

Use `headers` for literal headers and `body` for raw text. The `bearer` slot supplies the Authorization header, so choose one form. Choose either `body` or `json`. The `json` form also sets `application/json` when no Content-Type was supplied. The runner keeps observations for bindings. Record only selected fields when a Scenario includes sign-in.

An ordinary step selects the operation by method and path template, then validates the actual status, media, body and declared response headers. A refusal names the request, status and invalid field as a JSON Pointer when available. The buffered transport caps bodies at 16 MiB and refuses event streams before reading them. See the [authenticated Scenario](fixtures/m1-4/candidate15-authenticated-task.json) and [M1-4 reproduction commands](../docs/units/M1-4.md).

## Capability Ledger

Use the [candidate 15 Capability Ledger](ledger/README.md) to inspect planned Scenarios, policy, and recorded proof. It includes the pinned source audit and the compiled discovery command.

## SSE Driver

Register `sseDriver()` as `drivers: { http: httpDriver, sse: sseDriver() }` and
supply an owned session with `request` and `openSse`. Open the raw change stream at
`/profiles/{profile}/events`. A name identifies each open stream within that
Scenario, so an HTTP write can run between two SSE reads. Each read waits for
one observation. Close the stream before reusing its name. Session teardown
also closes any streams left open.

```json
{
  "id": "resume",
  "surface": "sse",
  "input": {
    "kind": "open",
    "stream": "changes",
    "segments": ["profiles", null, "events"],
    "bearer": null,
    "headers": { "last-event-id": null, "x-todo-generation": null }
  },
  "bindings": [
    { "inputPath": "/segments/1", "step": "profiles", "path": "/body/0/id" },
    { "inputPath": "/bearer", "step": "sign-in", "path": "/body/credential" },
    { "inputPath": "/headers/last-event-id", "step": "last-operation", "path": "/frame/id" },
    { "inputPath": "/headers/x-todo-generation", "step": "reload", "path": "/frame/data/generation" }
  ],
  "expect": [
    { "path": "/kind", "value": "stream" },
    { "path": "/status", "value": 200 },
    { "path": "/headers/cache-control", "value": "no-store" }
  ]
}
```

Use either an origin-relative `path` or unencoded `segments`. The Driver
encodes each segment and builds the Authorization header from a raw
`bearer`, just as the HTTP Driver does. The replay headers carry the
observed decimal id and Generation verbatim.

| Step | Observation |
| --- | --- |
| `open` | `{ kind: "stream", status, headers }` after a successful SSE handshake. A non-200 response yields `{ kind: "response", status, headers, body }` with bounded JSON or text. |
| `{ "kind": "read", "stream": "changes" }` | `{ kind: "frame", frame: { event, id?, data }, lastEventId }` or `{ kind: "end" }` after clean EOF. The frame contains its own id only if the event authored one. The remembered id is separate. |
| `{ "kind": "close", "stream": "changes" }` | `{ kind: "closed" }` after teardown. |

The Scenario result carries the received `content-type`, `cache-control`
and `x-todo-contract-major` when present. Candidate 15 leaves the contract
major out. The rewrite contract requires the literal string `"1"` on all
responses. Assert it at `/headers/x-todo-contract-major` when running a
build that supplies it.

The Drivers share one served `GET /openapi.json` per session. The SSE
Driver checks the declared status, media, headers and HTTP refusal body.
It validates each raw event envelope and decoded `contentSchema` where
the publication supplies one. The `x-effect-stream` declaration names
the terminal frame and its `causeSchema`. Read again after a valid
terminal frame to observe a clean end. A malformed frame, an undeclared
event or a schema mismatch fails the read, even with an empty `expect`.

Use literal checks for ready, order, replay positions and payload values.
Candidate 15 publishes the ready and reload envelopes with JSON string
data and omits the nested payload schemas. Its Scenarios check
`ready` with null data and compare the reload payload with that run's
Restore receipt. Clean EOF discards an unfinished event.

The default deadline is 20 seconds for the whole connection.
`timeoutMs` accepts 1 through 60,000. The 1 MiB default
`maxBufferedBytes` applies to each unfinished frame and each non-200
body. Set it between 1 byte and 16 MiB. The frame limit counts every
received byte, including both bytes of a CRLF pair and the blank
delimiter. At the end of a chunk the parser waits for the next byte
or EOF to distinguish a standalone CR from CRLF.

Use `sseDriver((stream, evidence) => ...)` to retain the handshake,
received body chunks in base64, process status and elapsed time in
ignored scratch. Chunk boundaries and times describe what the
supervisor saw on its pipe. They can vary across runs. The
`remaining` process count covers live members. `unreaped` reports
zombies separately. Only save fixture evidence that is safe to retain.

See the [raw-stream Scenario](fixtures/m1-6/raw-events.json) and
[M1-6 proof](../docs/units/M1-6.md).

## Electron by accessibility role and name

Load an Electron Scenario with `loadScenario`. Its required `boundary` appears
in the decoded document and in every returned Scenario result. The two M1-7
fixtures name `candidate 15 verification host: in-memory credential, host main`.
The proof runner records the evidence source separately.

Register `electronDriver()` for the `electron` surface. Supply a session's
`window` to `runScenario`, just as the HTTP Driver receives a session. The
Driver accepts these inputs:

| `kind` | Additional fields | Observation |
| --- | --- | --- |
| `read` | `role`, `name` | Exact name, role, and current accessibility `value`, or `null` when the node has no value |
| `fill` | `role`, `name`, `text` | The filled locator. Use a following `read` to assert the value. |
| `click` | `role`, `name` | The clicked locator. Use a following step to assert the effect. |
| `absent` | `role`, `name` | The locator matched zero elements. |

Names and roles must match exactly. Two matches fail before any input is sent.
A single visible element prevents an `absent` step from passing. Use
`electronDriver(0)` for an immediate check in a controlled fixture. The live
lookup default waits up to two seconds. Scenario inputs accept neither
selectors nor element IDs.

For example, [search.json](fixtures/m1-7/search.json) fills the textbox
`Search tasks`, asserts the value `fixture-no-match-74`, clicks the button
`Clear search`, reads the empty value, then asserts the button is absent.
[complete.json](fixtures/m1-7/complete.json) supplies a second controlled
Scenario.

For a protected host, `chromiumPipe({ read, write })` accepts the inherited
CDP file descriptors 4 and 3 from that host process. Pass `pipe.send`, the
run's exact renderer file URL, and an abort signal to `chromiumWindow`. This
selects a single page and sends subsequent commands only to that page's CDP
session. Keep the automation client within §5. The caller owns the pipe
streams and process lifetime. Use `pipe.close()` to reject pending commands
on teardown.

The [unit report](../docs/units/M1-7.md) has the offline build and controlled
reproduction. The candidate 15 live launch is parked for owner item A.5.

## Compiled rewrite Task Scenarios

Use a batch guard and `pnpm compile` at the intended product source. Set
`TMPDIR` to the Darwin user temp directory. Prepare a private JSON build
receipt with `source` (full Git SHA), `major: 1`, the published contract
fingerprint in `contract`, and `sha256: { cli, server, engine }`. Compute
the three digests from the freshly compiled `todo`, `todo-server` and
`libtodo-sqlite3.dylib` beside one another. The adapter verifies those
bytes and checks the build and contract identities reported by the
ordinary CLI and the running server.

```sh
pnpm exec bun harness/scripts/rewrite-lifetime.ts "$bin" "$build_receipt"
pnpm exec bun harness/scripts/rewrite-oracle.ts \
  "$retained_candidate_bin" "$bin" "$build_receipt" "$private_evidence"
```

Use absolute paths and a fresh 0700 evidence directory. The lifetime
proof runs a normal cold init and a separate interruption. The test-only
sibling launcher retains the per-launch ownership descriptor across
exec, verifies the stock binary and Engine, and runs the §5 Node
controls as descendants of the CLI. The supervisor suspends the
interrupted CLI at the launch barrier and waits for the owned stock
listener and matching HTTP 200 before it signals the CLI group. Each
session drains owned groups and checks the listener and scratch root.
Process receipts go to the supervisor log. Scenario JSON and raw HTTP
bodies and headers go to the private evidence directory.

The comparisons use the existing
[CLI Task Versions](scenarios/m4-2-cli-task-versions.json) and
[HTTP Task core](scenarios/m2-9-task-core.json) Scenarios with the pinned
stock candidate pair. Each building or setup operation has a bounded
scratch session. The HTTP Driver reads and validates against each
server's own OpenAPI document. The Oracle applies the existing exact
row, step and pointer rules.

### Rewrite Electron History

Build the stock Electron package at the intended source after a fresh
batch guard. Use the verified local Electron runtime. Bundle the
role-and-name caller for Node, then freeze its hash, the Scenario hash
and the complete product dist manifest together.

```sh
pnpm --filter @todo/electron build
pnpm exec bun build harness/scripts/electron/rewrite-task-page.ts \
  --target=node --outfile="$caller"
pnpm exec bun -e '
import { freezeRewriteElectron } from "./harness/scripts/electron/rewrite-task-package.ts";
const [source, runtime, dist, driver, receiptPath] = process.argv.slice(1);
freezeRewriteElectron({ source, runtime, dist, driver, receiptPath });
' "$(git rev-parse HEAD)" "$electron" "$dist" "$caller" "$window_receipt"
```

After a fresh batch guard, run the non-showing proof with this package.
The non-showing host suppresses `BrowserWindow.show` and records the
window's actual visibility. It loads the same stock app files. Use
`--window-reserved` only after receiving a visible reservation and
release. That mode starts the stock main directly.

```sh
pnpm exec bun harness/scripts/electron/rewrite-task-history.ts --non-showing \
  "$bin" "$build_receipt" "$electron" "$dist" "$caller" "$window_receipt" \
  "$private_evidence"
```

The [Scenario](scenarios/m48-electron-task-history.json) records its
rewrite Electron harness test mode boundary. It drives the window by
role and name, reads the named editor's combined Version text, captures
Wide and Compact History at the real viewports, and attempts one
external navigation after both captures. The intentional native exit 1
is part of the refusal proof. The caller and supervisor must exit 0.
Each capture has a hash and both CSS and PNG dimensions in its receipts.
The absolute local time is checked through the semantic tooltip and
matched to each committed HTTP History instant. The PNGs show rendered
content. The supervisor records the full A.6 watch lines, attribution,
counts and verdict through drain. See the
[M4-8 report](../docs/units/M4-8.md) for the proof boundaries.

## The position batch

A unit that changes which audit or History rows get written moves the Operation-log position of everything after them. The rule
(L3, 2026-11-22) is that such a unit reruns **every merged two-sided Scenario that compares a position**, not only the ones in
its own area. Two scripts keep that rule cheap.

`bun harness/scripts/position-scenarios.ts [--why] [--count]` prints those Scenarios, one line each, `id<TAB>step,step,...`. It
reads `harness/scenarios/*.json` only: no build, no port. `--why` prints one line per step with the rules that matched
(`operation-position`, `seq-field`, `position-field`, `last-event-id`, `frame-id`, `seq-offset`, `position-input`,
`rejection-rows`, `literal-position`; see `src/position-scenarios.ts`). Scenarios with no candidate 15 side are named in `oneSided` with the reason,
and are not listed. `test/position-scenarios.test.ts` pins the ids as literals and both full listings in
`fixtures/position-scenarios/`, and fails for a Scenario file that is neither listed, one-sided nor named position-free, so a new
Scenario has to be classified on purpose. After adding or changing one, regenerate the fixtures with
`bun harness/scripts/position-scenarios.ts > harness/fixtures/position-scenarios/list.txt` and the same with `--why` for
`why.txt`, and read the diff.

`bun harness/scripts/position-batch.ts <candidate bin dir> <rewrite bin dir> <build receipt> <batch dir>` runs one pair of each
listed Scenario, in list order, through the runner `src/position-runners.ts` names for it (`m63-oracle.ts`, `m53-cli-activation.ts`,
`rewrite-oracle.ts`, `apps/cli/test/packaged/search-oracle.ts`, `m54-pair.ts` and `m56-pair.ts`), and stops at the first pair that
is not `matched`. `rewrite-oracle.ts` runs two Scenarios and cannot run one alone. The batch dir must not exist; it is created
mode 0700 and holds one folder per runner with its stdout, stderr and result files, `position-batch.jsonl` (one line per runner:
argv, times, exit, verdict, the sha256 of each result file and of the output) and `summary.json`. Nothing is deleted. A runner
that exits 0 while its result does not say `matched`, that leaves a process group behind, or that leaves anything under the real
HOME's `.todo` is a failure. A Scenario with no runner is `no-runner` and the exit code is 4 unless `--allow-missing` is given.
Before it makes the folder, `--dry` included, it refuses to start if a build file is missing: both builds' `todo` and `todo-server`, the
rewrite's `libtodo-sqlite3.dylib` and receipt, and the candidate's `receipt.json` when `rewrite-oracle.ts` is to run (it reads that
first, and the first use stopped there in 0.2 s without it). `--dry` prints the commands and runs nothing; `--only id,id` narrows the list. The batch binds no port and takes no lease: the
window script around it does, and holds the disk, `~/.todo` and build checks. Exit codes: 0 every pair matched, 1 a pair did not,
2 bad arguments, 4 a Scenario has no runner.

`m54-pair.ts` and `m56-pair.ts` are W1's runners from P1 f9e70b82 window B, moved here with relative imports; their logic is
unchanged.
