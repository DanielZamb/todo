# Build identity for the profiler

The shared compiler embeds the full Git commit in the default CLI and server builds. A release can supply `TODO_BUILD_ID`. A build without Git uses `dev`.

The profiler carried from candidate 15 accepts a build identity of 8 to 64 hex digits or `dev`. Before the fix, the compiled server printed `f76bcd8` and the actual candidate 15 decoder rejected it. The change is in [the compiler](../../scripts/compile.ts). The recorder schema and the packaging interface stay at their existing versions.

## Compiled proof

L2 compiled the server and CLI through the shared script and ran the binaries in a scratch HOME under the tested sandbox. For each output, the caller decoded its `build` field with `DiagnosticEnvelope.fields.build_id` from candidate 15 at `d9a9ef9a8f7f1c49ba309025d33016471389669f`, using its pinned Effect 4.0.5. The decoder was extracted with its two local imports using `git show`. A successful decode also required the literal expected value.

| Input | Printed build | Binary exit | Decoder exit |
| --- | --- | ---: | ---: |
| Server, default, on the committed fix | `8cafdfc73ce7b04fddbab2391eee4a692f5e02e8`, equal to `git rev-parse HEAD` | 0 | 0 |
| CLI with `TODO_BUILD_ID=deadbeef` | `deadbeef` | 0 | 0 |
| Server, with Bun on PATH and Git absent | `dev` | 0 | 0 |
| Server built with the `--short` rule restored in an isolated script copy | `f76bcd8` | 0 | 1 |

The mutant failed at the recorder's regular-expression check. Each compile exited 0. The locked workspace check and the L2 clean-clone gate on the implementation commit both exited 0. The scratch evidence lives under `.scratch/l2/build-id/`. The first pre-fix decoder attempt lacked a transitive fixture import. Rerunning the decoder with its three candidate 15 files gave the rejection above.

## L2 reviews

**Structure.** Pass. The compiler chooses the build identity once for both binaries. The entry points only print it. No product write path changed.

**Post-implementation.** Completion, usability, form, simplicity, soundness, naming, and composition each pass for the build rule. An ordinary build needs no flag. Supplying the approved override still works. The same value reaches the recorder's public schema. The fix took one source change. No open finding for this rule.

Proof level is **logic passes**. A compiled process produced each value. UI use, measured Budgets, and the rewrite recorder's first stored run belong to later units. This compiler change adds no Interaction, Span, domain files, dependencies or CLI friction.
