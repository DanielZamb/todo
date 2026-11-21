# Harness fixture cleanup

Task `b6072a5d-9a71-4327-b0ca-8251917d8036`, branch `surfaces/p2-harness-fixture-cleanup` from gated M3-9 `7a23992724a157c57067d28577e71e2265a4ff87`. L2 owns the committed clean-clone gate, independent replay, Ledger and Task state. The unit adds no domain files, product Spans, Budget rows, dependencies or CLI friction entries.

## Detached CLI listener receipt

PLATFORM's read-only `cli-census-f0c03bb4/SHA256SUMS` had digest `ce0d1b3e18c982704ff77a8a4064b64f80761e71237ef45f7aef277fc9479c94`. All five members verified with exit 0. `gate-m33-final-author.log`, digest `8f134713d907ba710e694b3573c32621734c52147dc8b111f2223ea1798ed47d`, records PGID 92437 at zero and a `JSON Parse error: Unexpected EOF` at step `start`. Its outer teardown assertion still listed 92437. The archive lacks a state census for that later observation. The author gate exited 1 on `f0c03bb42f2fb4626740452ee86fbe9ac0fab62e`.

The crash Scenario uses the CLI Driver's bytes mode. The first failure was in the listener receipt reader. It started `JSON.parse(readFileSync(path, "utf8"))` as soon as the fixture's final JSON path existed, while the writer could still be filling it. I reproduced that window through the public CLI Driver and on-demand runner using the original publisher with a controlled pause. The Node listener started under `sandbox-exec -f <profile> node harness/scripts/cli-fixture.mjs start crash split-receipt` in a private HOME with an owned port-0 listener. The only controlled part was pausing the file write. The two attempts were:

| First result per attempt | Process, receipt and cleanup |
| --- | --- |
| `cli-before.log`, exit 1 | A write paused before its closing brace. Native listener census found PID and PGID 37334 on port 56620 with the root present. Bun reported `JSON Parse error: Expected '}'`. The CLI Driver captured SIGKILL with empty stdout and stderr. |
| `cli-eof-before.log`, exit 1 | A write paused with the final path open and empty. Native listener census verified PID and PGID 38470 on port 56737. The parser reported the exact archived Unexpected EOF. The CLI Driver captured SIGKILL and empty stdout and stderr independently. PGIDs 38469, 38470 and 38471 reached zero. |

The publisher now writes to a sibling and renames it to the receipt path after the last byte. The consumer still waits for the existing readiness signal, the published receipt. The regression holds the sibling open, verifies the actual owned listener with `/usr/sbin/lsof -nP -a -p <pid> -iTCP -sTCP:LISTEN -Fn`, and enters the original reader before releasing the writer. In the final run the empty sibling existed and the final path was absent while PGID 74818 listened on port 61086. Both crash Scenarios retained the SIGKILL bytes verdict.

## SSE validation and teardown

SURFACES' `m65-data-staged-check.log`, digest `34057228a3710fcd25a4979592eb2fc380fbbc33b6f8e937d45e6c606f913966`, exited 1 with the `ready/{}` check as its sole failure. The receipt reports `SSE client group cleanup failed` at `read-1`. It has no inner exception. The same-head diagnostic success in `m65-data-staged-sse-receipts.jsonl`, digest `7f1984f295e50d0a52c79d847570d87d17635dcd8e0947bb239884115bb7109a`, records the expected served-schema rejection. The subsequent check passed with 214 harness tests. The original native trigger remains unknown.

In the controlled reproduction, the real sandboxed Node fixture served HTTP 200 and the exact `event: ready\ndata: {}\n\n` frame. The public SSE Driver rejected `/frame/data` against the served schema. Its awaited close replaced that error when teardown rejected. The real `process.kill(-39910, "SIGTERM")` raised EPERM. Native `/bin/ps -ax -o pgid=,state=` exited 0 with empty stderr and showed the actual owned client group in state Z. The publisher, PGID 39899, still listened on port 56913 and the root existed. The seam replaced only the returned census status and stderr with exit 1 and `controlled post-frame census failure`. That produced the archived outer wording and failed the old test on its first controlled attempt, exit 1. The test rescue then observed both groups at zero live and zero unreaped. The failed attempt to spy on an immutable module namespace ended with exit 1 before the fixture started. The receipt with the native observations is `sse-before-native.jsonl`, beside `sse-before-native.log`.

SSE cleanup now checks the owned child's exit state immediately before deciding whether to signal. The completion receipt still awaits child close and pipe drain. The real exit test ends an open fixture response, cancels from the native child's exit event during the pending Driver read, and observes exit 0, zero signals to that client group, zero live and unreaped members, and the original cancellation at step `end`. Its native client command is `sandbox-exec -f <profile> bun harness/scripts/sse-client.ts <owned-port>`. The final case used client PGID 75530 and publisher PGID 75510 on port 61227.

A failed cleanup census retains the native command, status or signal, safe stderr and any execution exception. A teardown that follows an operation failure keeps the operation under `failure.during` and the cleanup causes under `failure.causes`. The standalone SSE Driver rejects with both errors. The fixture joins its pending cleanup at the Scenario boundary so a completed application Scenario still fails when cleanup fails. The controlled tests exercise both outcomes and the ambiguity guard. The native owner checks and the zombie-only EPERM classification follow [M1-6](M1-6.md).

- The real zombie fixture received EPERM from signal 0 and SIGTERM. It recorded a Z-only owner group, then the parent reaped it and a fresh census found no members.
- A real sandboxed live child remained in the group when the test made SIGTERM report EPERM. A fresh census found one live member, and the error retained the signal exception. A controlled unreadable census on the same live child retained both exceptions and issued no follow-up signal. The test restored the native functions, released the child, and confirmed zero live and unreaped members.
- A refused cleanup after an operation failure kept the root's device, inode, birth time and marker. The test removed that verified root afterward. The replacement-directory and symlink refusals also preserved their targets.
- The two deliberate census failures needed explicit test rescue after the Scenario recorded the failure. Each rescue had a final census and listener check. The native batch recorded zero rescues.

## Final first-attempt native batch

`native-reviewed-first.log` and `native-reviewed-first.jsonl` record 31 tests passing, exit 0, with retry 0 and the two injected census cases excluded. Node passed all five §5 controls before fixture binaries ran. The run recorded 22 CLI and 100 SSE group checks, zero surviving members, 24 released SSE roots, and seven released CLI Scenario roots. The table records application observations within that batch. The separate scratch protections each passed, including refused cleanup, root replacement and symlink identity checks.

| CLI case | Application observation |
| --- | --- |
| Normal | Passed, exit 0, ready JSON and empty stderr. |
| Assertion | The application exited 0 with ready JSON. The intended Scenario assertion failed. |
| Driver input | Initial command exited 0. The next input retained the Driver refusal. |
| Crash | Passed with SIGKILL and empty bytes. |
| Split publication crash | Passed with SIGKILL and empty bytes, and the pre-rename read could see only the sibling. |
| Command timeout | Retained the timeout at `start`. |
| External abort | Retained the supplied abort reason at `start`. |
| Ownership refusal | Mixed, foreign, ambiguous and supervisor groups refused before a signal. |

| SSE case | Application observation | Client exit |
| --- | --- | --- |
| Rewrite ready object | Served-schema rejection at `/frame/data` | 0 |
| Candidate ready object | Scenario literal rejected the object | 0 |
| Candidate missing operation event | Served-schema rejection at `/frame/data/event` | 0 |
| Candidate undeclared event kind | Event kind rejected | 0 |
| Rewrite missing operation event | Served-schema rejection at `/frame/data/event` | 0 |
| Rewrite undeclared event kind | Event kind rejected | 0 |
| Candidate terminal cause | Nested cause rejected | 0 |
| Rewrite terminal cause | Nested cause rejected | 0 |
| Rewrite missing operation id | Served-schema rejection at `/frame/id` | 0 |
| Rewrite unknown status | Undeclared HTTP 418 rejected | 0 |
| Rewrite wrong refusal media | HTTP 401 media rejected | 0 |
| Candidate reload | Ready and reload literals matched | 0 |
| Rewrite reload | Ready and reload literals matched | 0 |
| Terminal and clean EOF | Terminal frame, raw bytes and clean EOF | 0 |
| Bounded refusal | HTTP 401 body and major matched | 0 |
| Oversized refusal | Bounded body failed and peer disconnected | 0 |
| Explicit close | Pending read got the close reason and peer disconnected | SIGTERM |
| External cancellation | The original cancellation surfaced and peer disconnected | SIGTERM |
| Cancellation at child exit | Original cancellation, zero signals to the client | 0 |
| Held-stream deadline | Original timeout and peer disconnect | SIGTERM |
| Oversized frame | Buffer diagnostic and peer disconnect | SIGTERM |
| Malformed frame | JSON diagnostic and peer disconnect | SIGTERM |
| Broken HTTP | Broken stream distinguished from EOF | 1 |
| Redirect | HTTP 302, with no follow | 0 |
| HTTP 200 wrong media | Media refusal and peer disconnect | 0 |
| Reserved ports | Both client and supervisor refused each port | Client exit 1 per refusal |

## Rule-removal tests

Each mutation owned the checkout during its selected run. The runner restored the source before the next case. No compiled mutants were built. The collectors both exited 0.

| Removed rule | Mutated source SHA-256 | Test exit and observed failure |
| --- | --- | --- |
| Atomic CLI publication | `7f177362a051a5981fa05286e324297fc5dab5aee925be9643a32da4db872b51` | 1, exact Unexpected EOF in the receipt reader |
| SSE exit-aware signal decision | `af86b60549646aaec12894ae8c29120bfa514b0981ac5296290c25b1bd0d4ef5` | 1, unexpected SIGTERM attempt for the exited client |
| Keep the initial SSE error | `784f272de2751f970e152f425f94aed32d34723661a3bce7775ff76fbd623e24` | 1, missing served-schema failure under `during` |
| Keep native cleanup causes | `4c8d7f49b3c5f0b64414b39fb8e5c990387603a7cae99f3a0dee972c525856ac` | 1, missing census command and status |
| Native census failure refuses cleanup | `35adfa4f8288726afc4a9abe88de3dc61ceaef9a96ddfe46945d6b0a026ff1f2` | 1, teardown wrongly resolved while the owned child was live |
| Preserve scratch on combined refusal | `10c083cd739506c7ab7ac5ddba33bd65c60a796dd33af40e0f3cf8240ebf28f8` | 1, ENOENT on the required preserved identity |
| Join fixture cleanup before Scenario success | `82663f7d3063f7a3a3201caaa59863e63a04c8742b6e02e58bbabdbe425e3118` | 1, accepted a Scenario after its census failed |

## Review and proof levels

Server-core-structure passed. The CLI fixture publisher owns receipt visibility. The group supervisor owns native signal and census decisions. The SSE connection owns the child and its completion. The Driver validates the wire contract, and the Scenario runner records the operation and teardown results. No changed file crossed the 600-line review threshold.

The post-implementation review passed completion, caller usability and form. The stock caller used the public SSE Driver's open, read and close steps against the build's served document. The core cleanup rule is simple because a caller awaits one cleanup promise. It is sound because failure still blocks success and retains the protected root where needed. It is instructive because the receipt gives both the operation failure and the cause chain. It is composable because the existing session path can report a later shared teardown failure alongside an earlier Scenario verdict.

The highest-impact finding was the hidden application verdict after a cleanup failure. It closed in one implementation round. The first focused run exited 1 with 34 of 35 tests because the controlled seam returned Buffer stderr for an encoded command result. One correction handled stderr at the native boundary and fixed the test typing. The next focused run passed 35 of 35. Review found the test fixture could absorb a cleanup failure after a successful application read. One correction added the Scenario boundary join and its failing-census test. The final focused run passed 36 of 36 with exit 0. The earlier native batch also passed 31 tests with exit 0. The final native batch tested the reviewed fixture.

- **Looks right in a capture.** Verified hashes and archived failures, exact CLI EOF under a split write, and the controlled SSE masking path with real wire and process state. The original SSE inner cause is unknown. The positive archived and author runs establish their own outcomes.
- **Logic passes.** Both focused witnesses reached the original failing components and the reviewed programs reached their rule-removal assertions. The final native batch includes explicit cancellations and real peer disconnects.
- **Used for real.** `pnpm compile` exited 0. The sandboxed, compiled stock CLI and server passed the packaged lifetime supervisor with exit 0, including normal CLI exit 0 and a deliberately interrupted CLI with SIGKILL. The public SSE Driver used the same compiled server on port 59814. It opened HTTP 200, read ready/null using the served document and closed. The client exited by SIGTERM, the server exited 0 and the standalone stock replay exited 0. Both supervisors checked the absence of owned groups, listener and scratch roots. Scope is a hands-on scratch run.

The stock CLI SHA-256 was `fafbc982c21958bab1cb9f0585c8f2a9527ed24890f934c16f4c07d45041789a`, server `64c9bfbe506e1318324047144aec71e12230fe2bda2e291cd56c3bc749d31d64`, and SQLite sidecar `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`. Logs, native command arguments, PIDs, PGIDs, safe stderr and case receipts are in `.scratch/harness-fixture-cleanup/`. The detached CLI listener workers do not pipe stderr. The CLI process and stock server status and safe stderr are recorded.

The final locked `/usr/bin/lockf -k /tmp/todo-rewrite-check.lock pnpm check` exited 0 and passed all 218 harness tests in 26 files. Its compiled stock proofs are recorded separately above. The worker's last run was the cleanup census in `final-audit.log`. It exited 0 after checking 979 recorded groups and 304 recorded listener PIDs. The process census exited 0 with no matching members. The listener census exited 1 with empty stdout and stderr. All 245 recorded scratch roots were absent, including the batch root removed with `scripts/remove-scratch.sh`. The stock binaries and closed Bun temporaries were removed after `lsof` found no holder. The closing batch guard exited 0 at 46.4 GiB. The committed clean-clone and independent replay await L2.

## SSE method receiver review fix

L2 reproduced a second defect on `ea4c53bb663994c92c2ea21ddc80e0a5c936d0da`. The public stream wrapper used `this.raw` in its `read` and `close` methods. The ordinary native replay passed 20 cases. The wrapped replay exited 1 on the missing committed event because the cleanup callback lost the receiver. The read-only `p2-sse-receiver-before.log` had SHA-256 `77a2ca726062f28971ce4310e8e4b7ed32c7efb8e04c6e706f495cb8b34776c9`.

The public regressions used that wrapper around a real §5 fixture stream. The open case sent HTTP 200 without the required `cache-control` header. The read case sent a committed operation without its required event. On the parent code both tests failed with the same `this.raw` teardown exception, exit 1. The Driver now invokes each method through a closure on its own stream. The focused batch exited 0 with both original Driver refusals, one close call per stream and zero remaining or unreaped client members.

| Removed rule | Mutated source SHA-256 | Test exit and outcome |
| --- | --- | --- |
| Preserve the receiver on handshake failure | `20aec8a80da3a23e43e7c0128c69b979d29f2b4006a50ce73824d269f8eec10a` | 1, open failed with `this.raw` and read passed |
| Preserve the receiver on read failure | `e1d8917ca92564223b206505ecd0572270b9d1a015e4b68e94bab1736baaec2b` | 1, read failed with `this.raw` and open passed |

The review finding closed in one round. Capture and logic proof cover both failures, and the public Driver exercised both on actual sandboxed processes. The mutant collector exited 0, and the locked check exited 0 with 220 passing harness tests in 26 files. The final audit exited 0 with 178 recorded groups, 50 recorded listener PIDs and 44 recorded scratch roots checked. It found zero remaining members, listeners or roots. The batch guard exited 0 at 45.9 GiB. This batch's separate receipts use the `receiver-` prefix in `.scratch/harness-fixture-cleanup/`. The committed clean clone and independent replay await L2.

## Round 2 cleanup aggregation audit

L3 counted the receiver correction as round 1. On `71f9a50307d78aeee85eaa05324faaf1f9198991`, L2's private caller subsequently exited 1 with `preserve controlled client scratch`. That receipt, `p2-independent-sse-receiver-final.log`, has SHA-256 `d48424d5eabe8b71fbf7306d9fbc963c567fc10534d0bea1318bedc669657abb`. Its aggregation discarded the rejected reasons. L2 owns that caller and its diagnostics.

L2's separate read-only archive diagnostic on the same source recorded 20 first-attempt receiver-dependent cases, 16 native EPERMs and 58 successful, parseable fresh censuses. All 26 recorded groups reached zero and both roots were removed. The log and JSON hashes are `d7648ce3efc246fc38fdee2f626433aeb9f0e4f83177ebffec6cc1a6c8198b5e` and `3d2ffdd8729b6e67a50d5e36b0cd08fe9556eae914affc6a861733c822b15967`. This diagnostic is distinct from both earlier failed gates. Their native causes remain unknown.

The audit covered `harness/src`, `harness/test` and `harness/scripts`, including closure-related `finally` blocks, `allSettled` callers and cleanup catches.

| Boundary | Finding and correction |
| --- | --- |
| Candidate 15, CLI and process supervisors | The first failed close could replace the operation, or only the first rejected close would survive. Scopes now retain pending cleanup failures, join independent shutdown work and carry its distinct reasons through any later closure. |
| SSE Driver, connection and test fixture | The active Scenario now remembers the Driver's cleanup cause before the session can reject separately. The existing `during` and `causes` fields expose the application rejection and both closure errors. The fixture also records nested reasons if its owned-group teardown fails. |
| Scratch and candidate build | A removal refusal could replace the operation failure. Scratch now retains the operation and follows nested cause and aggregate entries to find a refusal before releasing a root. The build cleanup retains both tree and guard failures. |
| Wire readers and runtime proofs | The HTTP and SSE clients run cancellation and lock release as separate closures. The Electron controls, proof helpers and fixture tests join their process, pipe or lease cleanup with the original operation. Reporting and audit assertions retain an existing operation failure when their own check rejects. |

The remaining `finally` blocks reset state, unregister listeners, restore a single test double or record the completion of a controlled callback. They contain no closure aggregation. The shared cleanup module supports both Node and Bun with one implementation and a typed declaration.

The public regression used a real sandboxed fixture that sent a committed operation missing its event. The wrapper closed the real stream, then injected a stream-close error. The session wrapper injected a distinct close error after joining its streams. The first test on the parent exited 1 because the Scenario retained the wire rejection under `during` and discarded the stream-close error. The corrected Scenario reports the same wire rejection and both closure messages. Scratch regressions also verified the actual root identity and marker after a nested refusal, and preserved both the operation error and a removal refusal after a directory replacement.

| Rule removed | Mutated source SHA-256 | Test exit and outcome |
| --- | --- | --- |
| Join the Driver and session closure errors | `971e081f912e6f6de175325e8c4da79bf4ca135e233881ba1f8726c9b0e53479` | 1, missing the stream-close error |
| Keep every closure error | `bb51d35f0c800a1e52d3a4e2dacf59f757d83fe3f4810853f8052ac4a312e78f` | 1, the second failure disappeared |
| Follow nested scratch refusals | `a535ba9d378b9d3cc50caf0c4b611c3391861c0edf7c100c0e1a5a22707c1a42` | 1, ENOENT for the required retained identity |
| Preserve the operation during root removal | `200768f5c5ff67b125cca6bc5289fa60a9e89d8cea3c3e3ac39a6d3054dcce2b` | 1, root refusal replaced the operation error |

The collector exited 0. The first focused batch passed 61 tests, exit 0. The bounded natural batch passed 28 first-attempt tests with retry 0 and the four failure-injection cases excluded. It included 27 real SSE client exits across 26 fixture roots, the natural zombie-only EPERM, and the original CLI lifecycle cases. SSE fixture teardown required zero rescues. The locked check exited 0 with 221 harness tests in 26 files. Author formatting and type preflight failures were corrected before these batches.

The structure review passed. The shared helper owns failure composition, the supervisors own their native closures, and Scratch owns directory identity. The post-implementation review passed. A public caller can identify the original wire failure and every distinct cleanup error without inspecting process internals. Nested scopes use the same composition and retain protection when a cause contains a refusal.

Capture proof covers the two original receipts, the separate L2 diagnostic, and the reproduced cause loss. Logic proof covers the public regression, scratch identity and the four rule removals. Hands-on proof used actual sandboxed Node and Bun fixture processes. L2 owns the committed clean clone and independent replay. Round 2 evidence uses the `aggregate-` prefix in `.scratch/harness-fixture-cleanup/`. The final audit and disk guard exited 0. All 438 recorded groups, 128 listener PIDs and 108 roots were clear, and the guard reported 43.9 GiB free.

## Independent integration review

**Structure.** The fixture publishes a listener receipt only after closing the
complete sibling file and renaming it. The process controller observes native
exit and census data. The Scenario runner owns the public operation and
teardown result. Scratch lifetime code checks directory identity even when a
refusal is nested in an aggregate. The shared JavaScript error helper serves
both Node control scripts and TypeScript callers. The remaining production
`finally` blocks release an event listener, a pending-map entry or a read flag.
The largest harness source file is 360 lines.

**Caller review.** A separate CLI caller held a real port-0 listener in the
partial-publication window. The final path appeared only when its receipt
was complete. The crash still returned SIGKILL with empty stdout and stderr.
A fresh normal start also passed. The two runs released four listeners and
seven groups.

The first independent SSE run on receiver-fix head `71f9a503` failed. Its
private supervisor had discarded the native cause. That run stays failed.
A bounded diagnostic on an immutable archive of that head recorded 16 real
Darwin EPERMs and 58 successful censuses. The original native trigger remains
unknown. After inventory and an empty open-file check, the supervisor's
3,344 KiB retained root was released. It held the served fixture document,
the isolation profile and 186 Bun cache files.

On final worker head `f2bc5c60cd90e91a001dd7a0d87c7232f8b61ea7`, an
independent first-attempt replay passed 20 frame and handshake cases under
the two served documents. It recorded 16 real EPERMs, 58 successful native
censuses, 26 emptied groups and two released roots. A separate caller read
a real malformed ready frame, then injected a stream-close failure with a
native-cause message and a distinct session-close failure. The public
failure retained the served-schema rejection at `/frame/data` in `during`
and all three cleanup messages in `causes`. That caller exited 0.
The final independent census found all 37 owned groups and five roots gone
across the CLI, normal SSE and injected runs.

The exact worker clean clone passed. Recorded output, logic and hands-on use
of the scratch fixtures are demonstrated. There is no owner-product usage
claim. The 79-file author archive has SHA-256
`916086907093d457f883540a37be47fe1098d6007f87b04a9a07947ed0417333`.
The independent receipts use the `p2-aggregate-` prefix under `.scratch/l2/`.
