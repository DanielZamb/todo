# M2-2 Engine

The Engine slice is ready for L2 review. M2-2 stays open for the SQLite
connection, transaction, and WAL work in ADR-0018.

## Source and package

SQLite 3.54.1, released 2026-10-16, was the newest official release on
2026-11-21 and met the seven-day floor. The dependency-only commit
`e051df9b35fc3645b57ab9c8352eae9a591e5f35` contains the unchanged official ZIP
and its provenance. The archive's SHA3-256 matched the separately published
download entry. The extracted `sqlite3.c` also matched the release-history
digest. [Archive](https://sqlite.org/2026/sqlite-amalgamation-3540100.zip) ·
[Download page](https://sqlite.org/download.html) ·
[Release history](https://sqlite.org/changes.html) ·
[Digest and source ID manifest](../../vendor/sqlite/manifest.json)

`pnpm --filter @todo/server build` verifies the ZIP before extraction, checks
the extracted C, and builds `libtodo-sqlite3.dylib` with system clang before
compiling `todo-server`. The two files form the macOS server package. Two
native builds with the same system toolchain and flags were byte-identical.
The dylib SHA-256 was
`30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`.
[Build script](../../scripts/build-sqlite.ts)

`loadPackagedEngine()` selects the dylib beside `process.execPath` before
opening an in-memory probe. It checks the numeric 3.51.3 floor and the exact
packaged version and source ID, then closes the probe. Successful startup
returns `{ version, sourceId }` and includes the pair in the existing
`todo-server` skeleton record. Later startup work can pass that same value to
the profiler after the check succeeds. A failed check writes to stderr,
produces no success record, and exits 78. An old Engine reports both values
it found and the minimum version. [Engine](../../packages/store/src/sqlite/engine.ts) ·
[Startup](../../apps/server/src/main.ts)

## Proof

The baseline at `f01192eb65827b2aa9542a482fced04d535ab120` installed from the
offline pnpm store and compiled before the dependency commit. Both commands
exited 0. The package proof used Bun 1.4.4 and Apple clang 21.0.0 on macOS arm64.
Every compiled startup inherited the sandbox proved by Node under the
control-listener lock. The outside connection to the owned listener on
14310 succeeded. The sandbox and its Node child denied that listener, the
external probe, and the Owner directory read with EPERM. Both reached the
owned ephemeral listener on 59246. The application started no listeners and
opened only scratch in-memory databases.

| Actual compiled startup from a foreign cwd | Exit | Observed result |
| --- | ---: | --- |
| Relocated binary and vendored sibling | 0 | `sqlite_version()` returned `3.54.1`. `sqlite_source_id()` returned `2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`. |
| Sibling missing, valid dylib in cwd | 78 | The error names the required sibling path. |
| Text file at the sibling path | 78 | The dynamic loader reports an invalid Mach-O file. |
| Official 3.51.2 at the sibling path | 78 | The error reports `3.51.2`, source ID `2026-01-09 17:27:48 b270f8339eb13b504d0b2ba154ebca966b7dde08e40c3ed7d559749818cb2075`, and minimum `3.51.3`. |
| Valid dylib with version 3.54.1 and a changed source ID | 78 | The error reports the loaded pair and the expected pair. |

The five opt-in [packaged startup tests](../../apps/server/test/engine-startup.test.ts)
exited 0 with the built package and two scratch fixture dylibs. The 3.51.2
fixture came from the official amalgamation, with its C SHA3-256 checked
against the release history. The other fixture changes the final digit of
the pinned source ID to `0` in a scratch copy before compiling. To rerun the
suite, set `TODO_ENGINE_TEST_PACKAGE` to the package directory
and set `TODO_ENGINE_TEST_STALE_DYLIB` and `TODO_ENGINE_TEST_OTHER_DYLIB`
to these fixture paths. Run `pnpm --filter @todo/server test` under the
proven sandbox. Regular `pnpm check` runs the identity tests and skips this
suite. The author's full check under the standing lock exited 0, with the
existing Electron non-null assertion warning. L2 runs the clean-clone
merge gate on the committed head.

### Rule removal

The six store tests exited 0 with the rules restored. Each mutation below
made its targeted test command exit 1. Each compiled mutant built with
exit 0 before its test ran.

| Removed or changed rule | Failing assertion |
| --- | --- |
| Minimum check removed | The store accepted 3.51.2 and 3.9.99. The compiled 3.51.2 refusal lost the minimum diagnostic. |
| Minimum made exclusive | The store refused 3.51.3. |
| Numeric comparison replaced with text comparison | The store accepted 3.9.99. |
| Canonical format check removed | The store accepted 3.54.01. |
| Version pin removed | The store accepted 3.54.0 against the 3.54.1 pin. |
| Source ID pin removed | The store and compiled startup accepted the wrong source ID at 3.54.1. |
| A Database opened before selection | The packaged success test received `SQLite already loaded`. The binary exited 78. |
| Custom selection removed | The packaged success test received the system SQLite 3.51.0 identity and minimum diagnostic. The binary exited 78. |
| Executable location replaced with cwd | The relocated package refused to start, and the missing-sibling case started from the cwd copy. |
| Sibling file check removed | The missing-sibling case lost its specific diagnostic. |
| Configuration exit removed | The malformed-sidecar case exited 0. |

Appending bytes after the ZIP directory caused the offline builder to exit
1 before extraction. With the archive digest guard removed in a scratch copy,
that same input built with exit 0 and produced the original dylib bytes.

Raw exits and diagnostics are in `.scratch/baseline.log`, `.scratch/vendor.log`,
`.scratch/controls.log`, `.scratch/build-proof.log`, `.scratch/checksum-proof.log`,
`.scratch/startup-proof.log`, `.scratch/unit-mutants.log`,
`.scratch/startup-mutants.log`, `.scratch/startup-minimum-mutant.log`, and
`.scratch/full-check.log`. There was one fix round for an assertion that
needed the canonical macOS temp path, and one for a mutation script that
assumed the pin check fit on one line. Both reruns finished successfully.

## Span and Budget

| Interaction | Span phase | Budget | Coverage |
| --- | --- | --- | --- |
| Startup on the cold path, from Owner input to rendered result | Engine check, from sidecar lookup through library selection, the identity query and check, and probe close | 20 ms median, 300 ms p99 end to end | This unit defines the boundary at `loadPackagedEngine()` and exposes the identity. M2-8 owns recording the Span and copying both fields into profiler run metadata. |

The skeleton has no rendered result. Budget measurements and Parity
remain open. Platform proof covers macOS arm64. The build expects the
package destination and temporary directory to be on the same filesystem.

## Review handoff

The build script owns archive verification and native compilation.
`store/sqlite` owns the Engine check, and server startup maps its outcome
to the process result. The opt-in cases compare relocated startup with
the matching sibling, without it, and with incorrect replacements.
L2 owns both standing review verdicts.

Proof level shown is **logic passes**. The startup JSON and refusals are in
the raw capture. Visual capture and Owner use remain unproven. This slice
adds no files to `packages/domain` and produced no Todo CLI friction entries.

## L2 decision

The Engine slice passed review on `platform/m2-2-engine` at `713b4f41d611ba9168610384110fbf89e1e2f496`. L2's clean-clone gate exited 0 on that head and on its dependency commit. The opt-in packaged cases run separately from the default check.

**Structure.** Pass. The native build verifies source bytes, the store owns Engine selection and identity checking, and server startup translates the result to the process exit. The selection call precedes the first Database constructor. The shared compiler stamps the build identity independently. No file crossed the 600-line review threshold in the implementation.

**Post-implementation.** Completion, usability, form, simplicity, soundness, instructiveness, and composition pass for the scoped macOS package. In an independently installed checkout of the worker head, L2 built the server, copied the two package files to a new directory and launched it from a third directory under the tested sandbox. The server returned the pinned pair. Moving only the dylib to the launch directory gave exit 78 and no success record. Putting it back restored exit 0. The same returned identity is available to the recorder.

The supported build in this unit used a single filesystem for scratch and package output. There is no cross-volume build proof. The unit introduces a phase of the existing cold-start Interaction. Its recorder wiring belongs to M2-8. The 20/300 ms row above is a target.

All L2 proof runs ended. The last hands-on check was the successful startup after restoring the sidecar. Local output is in `.scratch/l2/engine-consumer.log`, with the independent build and gate in `.scratch/l2/engine-l2-build.log` and `.scratch/l2/gate-engine-worker.log`. Proof level is **logic passes**. Owner use and a rendered capture remain open.
