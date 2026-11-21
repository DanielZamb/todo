# M2-8 Span vocabulary and startup

The first M2-8 slice covers the shared metadata vocabulary, Trace joins,
Server-Timing, Budgets, WAL signals, and the measured Engine load. The private
durable recorder and the M2-8 Task remain open.

## Public API

- `@todo/profiler` carries candidate 15's event, stage, process-role, and
  Interaction labels, including selection, inspector, layout, and stream
  markers. The strict decoders are `decodeDiagnosticEvent`,
  `decodeSpanSample`, and `decodeInteractionObservation`. They reject excess
  fields, including nested fields, and accept only the declared scalar values.
  Invalid input returns an allowlisted reason or an empty Option.
- `readTraceJoins(headers)` accepts the three recording UUID v4 headers.
  Missing and malformed values leave their join keys absent. Authorization
  comes from the separate authentication decision at the server boundary.
- `serverTiming(authorization, observed)` emits a header for an authenticated
  Owner Session with an observed valid handler duration. Optional phases are
  included when measured. Observed zero is valid. The literal 8 ms handler and
  2.125 ms database sample returns `todo-handler;dur=8, todo-db;dur=2.125`.
- `WalPhase` and `WalPhaseMetadata` cover `wal.queue`, `wal.begin`,
  `wal.body`, `wal.commit`, and `wal.rollback`. Each observed phase carries
  the local start, duration, outcome, and busy count. `WalCheckpointMetadata`
  covers mode, result, log and checkpointed frames, backlog, WAL bytes, oldest
  read-lease age, and optional page size. A partial PASSIVE checkpoint can have
  result `ok` and a positive backlog. Null counts are unknown.
  `walFramesWritten(previous, current, cycle)` returns a delta only for a known
  common cycle and valid non-decreasing counters.
- `initializeEngine()` runs `loadPackagedEngine()` once and returns the
  verified pair and an `EngineLoadSpan` at the startup composition point.
  `measureSpan` observes the interval around successful synchronous work.
  Clock or observer failure leaves a missing observation and preserves the
  result of the work. An Engine refusal keeps its original error and exit 78.
  The server's skeleton stdout contains its existing four fields.

The [public exports](../../packages/profiler/src/index.ts) work in a Bun
browser-target bundle. The source modules import Effect and their own pure
modules. The [startup composition](../../apps/server/src/initialize-engine.ts)
imports the Engine loader through the store's existing entry point.

## Spans and Budgets

| Boundary | Span or policy | Budget and coverage |
| --- | --- | --- |
| Cold start | `engine_load` from sidecar lookup to verified identity and probe close | Part of cold input through rendered result or CLI stdout drain. Target 20 ms median and 300 ms p99. The package capture observes the Engine phase. |
| Server request | Handler, authentication, Writer queue, domain, database, and encoding | The formatter uses provided observations. Request instrumentation is a later unit. Socket acceptance, transport receipt, and render work are separate phases. |
| WAL | Transaction queue, BEGIN, body, COMMIT, rollback, and checkpoint | Shared types and strict sample tests. The WAL worker owns SQLite observations and their lifetime. |
| I01–I30 and C01–C08 subtypes | `interactionBudgets` | Each row targets 20 ms median and 300 ms p99 at the rendered result or CLI stdout drain. |

`summarizeInteractions(observations, "any")` returns the candidate 15
Diagnostics row shape and counts. The `"category"` policy for Budget proof
uses the same counting loop. It includes durations and deadline credit only
at the terminal marker for the Interaction category. UI layout, paint
opportunity, and observed presentation stay distinct. CLI proof uses
`stdout_drain`, the carried CLI terminal marker. Wrong terminal markers
increment `mismatched_markers` only in Budget rows. Unknown or non-terminal
work stays unproven. Both policies keep every start in both deadline
denominators, including incomplete work. Nearest-rank quantiles remain
descriptive, with null for no durations and sparse evidence below 1,000 starts.

The same C02/list layout-only sample yields one completed duration, one correct
deadline result, and no extra field under `"any"`. It yields zero completed
durations, no deadline credit, and one mismatch under `"category"`. Both rows
retain one start. A scratch comparison ran the pinned c15 reducer and the
rewrite's `"any"` reducer with the installed Effect version. The resulting
rows deep-equaled for mixed CLI markers, unfinished starts, and a rendered UI
refusal. The comparison exited 0 in `.scratch/legacy-summary.log`.

## Proof

The baseline `fa81a6d3fc9634eb4b4cbe5b58cd1980b609bb40` installed offline
and built both binaries and the native sidecar before changes. Both exited 0.
The author clean-clone gate on the initial implementation
`2e5307fea7c82ea3020b3e6be319001c1df1c6b0` exited 0. After the marker-policy
change, the full locked `pnpm check` exited 0 with the existing Electron
non-null assertion warning. It ran 27 profiler, 52 domain, and 6 store tests.
The five opt-in packaged Engine cases were skipped by that gate and ran
separately under the established sandbox. The browser-target bundle exited 0.
The final committed-tree gate is recorded in `.scratch/clean-clone-final.log`.

Node proved the unchanged §5 profile under the shared control-listener lock
before any compiled executable ran. The outside connection reached our owned
14310 listener. The sandboxed process and its child received EPERM for that
listener, the external probe, and the Owner directory read. Both reached the
owned ephemeral listener. The control batch exited 0. The packaged server
opened only its in-memory Engine probe and started no listener.

| Actual macOS arm64 compiled case | Exit | Observation |
| --- | ---: | --- |
| Relocated ordinary package | 0 | The Engine returned SQLite `3.54.1` and the full source ID shown below. |
| Capture build, with only the success output extended to show the composition value | 0 | One observed `engine_load` interval with the same verified pair. The strict Span decoder and the event decoder with that pair as run metadata each accepted it. |
| Early Database constructor added before startup, compiled in scratch | 78 | `SQLite already loaded`, with no success output. |
| Missing sibling with valid dylib in the working directory | 78 | The required sibling path was reported. |
| Invalid Mach-O sibling | 78 | Startup refused the malformed sidecar. |
| SQLite 3.51.2 sibling | 78 | Startup reported the actual old pair and the minimum 3.51.3. |
| SQLite 3.54.1 sibling with altered source ID | 78 | Startup reported the observed and expected identities. |

The full SQLite source ID in the ordinary and capture builds was
`2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`.
The Engine loader selects the sibling before constructing its first Database.
The capture build uses the same startup composition as the ordinary binary.
The interval in the capture is an individual observed phase. Product p50
and p99 need paired runs at the Interaction boundary.

The initial implementation rebuilt at its committed head. The relocated
binary's default build identity matched `git rev-parse HEAD`, and the event
decoder exited 0. The scratch compiler with the seven-digit default restored
compiled and started with exit 0, then the same decoder assertion exited 1
with `invalid_record`. The focused suite also decodes `dev`. The
[prior build identity report](M2-8-build-id.md) covers the compiler against the
pinned c15 recorder schema and the Git-absent `dev` build.

### Rule removal

All 49 targeted mutants ran one at a time against their named focused tests.
Each exited 1 with one intended failure. The mutation batch restored each file
and exited 0. The restored full gate exited 0.

| Rules removed or changed | Failure in the corresponding test |
| --- | --- |
| Carried labels, marker names, category-subtype pairing, build width, or unknown version and event handling | A carried literal changed, an invalid pair or build decoded, or the unknown record got the wrong reason. |
| UUID version, variant, join parsing, or event request ID validation | A malformed value survived or the valid request UUID disappeared. |
| Event and Span excess-property checks, scalar allowlists, Engine source and version constraints | Extra content, dynamic strings, a truncated source hash, a non-version string, or a WAL payload on an Engine phase passed decoding. |
| WAL rollback stage, metric sign, checkpoint mode, page size, or cycle and counter rules | A recorded phase disappeared or an invalid metric, checkpoint, or frame delta was accepted. |
| Span timing, observer notification, fault isolation, or clock regression handling | The measured interval or observation changed, a diagnostic error escaped, a clock gap became zero, or the original work error changed. |
| Owner Session or valid handler prerequisite, rounding, or measured-zero rule | A header leaked to another credential class, lacked `todo-handler`, or changed the literal duration string. |
| Budget targets, nearest rank, all-start denominator, gap, correctness, marker policy, mismatch count, legacy shape, or sparse threshold | The target or quantile changed, a gap or incorrect result received credit, or a required summary field differed. Forcing one marker policy gave C02/list layout Budget credit and a mismatch count of zero. |

One focused fix round preserved the TypeScript discrimination between the
Engine and WAL payloads and compared the decoded value without relying on
Option internals. The mutation driver needed an update for intentional
throw-through failures, and a later update for the formatted legacy-shape
mutation anchor. Both reruns reached the intended rule. L2's mandatory handler
finding and L3's terminal-marker ruling are reflected in the literals and the
mutants.

Raw logs are in `.scratch/baseline-install.log`, `.scratch/baseline-compile.log`,
`.scratch/controls.log`, `.scratch/runtime-captures.log`,
`.scratch/runtime-decode.log`, `.scratch/engine-opt-in.log`,
`.scratch/committed-startup.log`, `.scratch/mutants.log`, and
`.scratch/final-check.log`. The stale fixture's source digest was checked
against the [SQLite release history](https://sqlite.org/changes.html).

## Recorder handoff

- Use the returned Engine pair for the server run's identity and admit the
  observed `engineSpan` once. A missing observation remains a gap. Assign
  the recorder's run, Trace, Span, and producer sequence at the composition
  boundary.
- Attach authorized spans to validated Trace joins and echo only the accepted
  request join. Compute Server-Timing at initial handoff from authentic
  measurements and the authentication outcome. The WAL callback can attach
  its approved operation class and Trace at its adapter.
- Keep the recording store private, bounded, and independent of Task writes.
  Candidate 15 ADR-0020 governs Owner Session access, direct loopback,
  retention, queued admission, retries, durable loss accounting, and read
  limits. Legacy reads select `"any"`. Budget proof selects `"category"`.
- Client instrumentation, request middleware, capture of rendered results,
  runtime WAL pressures, durable storage, and Bench measurements remain
  open. The compiled proof covers this startup composition on macOS arm64.
  No Task or Profile data, deps, domain files, or CLI friction entries were
  added.

Proof level shown is **logic passes**. Visual capture and Owner use remain
unproven. L2 owns the structure and post-implementation review verdicts.

## L2 decision

L2 reviewed worker head `becac12ca466b728aeca1f7128675272da03f0f3`. Its clean-clone gate exited 0. The opt-in packaged checks and their mutants ran separately on the worker. The durable recorder is the next M2-8 slice.

**Structure.** Pass. The pure package exports the Span vocabulary and measures observed intervals. The server owns the call to the Engine initializer. The package has no SQLite import. The budget reducer counts observations once and selects the allowed terminal markers by policy. The carried inventory and labels are separate from counting logic.

**Post-implementation.** Completion, usability, form, simplicity, soundness, naming, and composition pass for the scoped interface. In a fresh checkout L2 built a Trace join from request headers, generated the literal owner timing header, and verified that a missing handler and an Access Token each produced no header. The strict WAL decoder refused an undeclared SQL field. In the same consumer a CLI group with three different markers produced a legacy summary equal field-for-field to candidate 15. Under the Budget policy, one layout and one stdout drain yielded two starts, one completed sample, one marker mismatch and a median of 8 ms for the synthetic fixture.

The review found two issues. An optional handler could produce a header without its required metric. Making category-specific markers unconditional changed legacy read results. The worker corrected each in one round and produced a rule-removal failure for each. All L2 runs ended, with the clean-clone gate and the public consumer both exiting 0. Evidence is in `.scratch/l2/gate-spans-worker.log` and `.scratch/l2/spans-consumer.log`. Proof is **logic passes**. The fixture exercises counting rules and supplies no end-to-end performance measurement.

## Sync phases and server startup

`sync_bootstrap`, `sync_patch`, `sync_reset` and `server_start` are
available on both started and finished Spans. A caller may set
`metadata.reset_reason` to `generation_changed`, `replay_expired`,
`cursor_invalid` or `scope_changed`. Cold server startup uses the initiating
CLI command's existing C01–C08 category. A sync phase can carry the
Interaction's Trace and Action. A background Patch with no user input
produces a Span and supplies no terminal observation for a Budget.

Literal codec tests cover the four stages, all four reasons, rejection
of free text, and the background Patch. A separate private recorder run
persisted and reopened seven events with their original metadata and
Interaction assignments. Removing each stage or reason and accepting
free text produced nine targeted failures. The tests passed after
restoration. See `profiler-vocab-codecs.log`, `profiler-vocab-durable.log`
and `phase-rule-*.log` under `.scratch/l2/`.
