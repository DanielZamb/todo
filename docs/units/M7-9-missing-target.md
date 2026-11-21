# M7-9 · Missing Task refusal History

Task `41c7f9c1-60f8-4561-8a01-2927ba91bc17` stays open for the remaining
refusal classes. This unit covers class 1 of [the refusal audit](M7-9.md).

## Persisted fact

Edit, Delete, Complete, Cancel, and Reopen each return HTTP 404 when the
authorized Profile has no visible Task with the requested id. Each refusal
records outer `from_version: 1`, `to_version: null`, and
`reason: "profile_mismatch"` for the Version 1 request.
The table gives the complete key set of `event.violations[0].received`.

| Request | `kind` | `task_id` | `occurred_at` |
| --- | --- | --- | --- |
| Edit | `TaskEdited` | Requested id | Enclosing event instant |
| Delete | `TaskDeleted` | Requested id | Enclosing event instant |
| Complete | `TaskCompleted` | Requested id | Enclosing event instant |
| Cancel | `TaskCancelled` | Requested id | Enclosing event instant |
| Reopen | `TaskReopened` | Requested id | Enclosing event instant |

Candidate 15 `d9a9ef9a8f7f1c49ba309025d33016471389669f` constructs Edit,
Delete, and Reopen facts in `packages/domain/src/commands.ts:876–890`.
Lines 1153–1156 route Delete and Reopen to that decision. Lines 1162–1178
cover Complete and Cancel before the code allocates occurrence ids. Both
branches check Profile and deletion before the adjacent Version,
Dependency, or status decisions.

The three Store resolvers construct the fact through
`missingTaskRefusal` at their existing scoped-read miss. The helper
accepts the attempted kind, decoded caller id, and Append instant. A
foreign or deleted Task yields the same result as an absent id in that
Profile. The lookup reads no foreign Task. The submitted Edit changes
are outside the helper's inputs.

Append hands the fact to the existing refusal writer. Authority and
Generation checks precede the scoped read. The writer still applies
redaction and the 32,768-character cap. The Version conflict in
[M2-9](M2-9.md) still supplies its own attempted Edit and its submitted
changes. Current-Version definition collisions and other refusals retain
their existing facts.

## Packaged proof

Baseline `2da2f24c9bcd6c721425f10045f0eb792aabd4ed` installed with the
offline frozen lockfile and compiled with `pnpm compile`. Both exited 0.
Source commit `7c8200a9c4515829cc007e80fc5375dd836a792d` compiled the CLI,
server, and sibling SQLite Engine 3.54.1. The verified Engine source id
ends in `555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76`.

| Run | Exit | Receipt in private PLATFORM evidence |
| --- | ---: | --- |
| First packaged Store red | 1 | `store-first-red.log`. Both tests reached reopened History and found the old command objects. |
| First packaged Store green | 0 | `store-first-green.log`. 27 tests passed. |
| Remove only the fact from the scoped-miss helper | 0 compile, 1 test | `store-rule-removal.diff`, `store-mutant-retry-build.log`, and `store-mutant-red.log`. All five literal assertions found the old command objects. |
| Repeat the same removal against both new tests | 0 compile, 1 test | `store-mutant-all-build.log` and `store-mutant-all-red.log`. Both tests failed on the reopened received facts. |
| Packaged Store rebuilt from committed source | 0 | `store-restored-green.log`. 27 tests passed. |
| Packaged Task fields | 0 | `metadata-green.log`. 15 tests passed, including current-Version definition collisions. |
| Packaged HTTP | 0 | `packaged-http-green.log`. Two tests passed, including scoped foreign-id and absent-id refusals. |
| Locked `pnpm check` | 0 | `locked-source.log`. |
| Source clean-clone gate | 0 | `gate-source.log`. |

The rule-removal binary SHA-256 was
`907e572d2fc25f13e4978b08f9dc3c5ac579e829599035ec1c355dd1397bc43f`.
The repeated mutant SHA-256 was
`6555f58bc3235bacb81905328529bfb6b68ff5db3c6343113ff962f3d9f7dc86`.
The test reopened the database and compared all five persisted events
against exact literals. Each mutant and its closed Bun temporary were
removed after its receipt was written. The restored packaged controls
checked a foreign id, a deleted id, an absent Profile, stale Generation,
and invalid authorization. The stale Edit fixture checked submitted
changes and the length-only truncation sentinel.

The first Store fixture build imported an internal function from the
public package. The corrected fixture uses `createAuthority`. The
first mutant build omitted the pinned Engine manifest from its scratch
source archive. Restoring that input allowed the compile to finish and
the rule-removal assertion to fail as intended.

## Two-build Oracle

The stock HTTP Driver diagnostic captured the five literal 404 responses
from each build. The external supervisor stopped and restarted each
server on the same scratch database before reading History. The baseline
rewrite returned five internal commands and exposed the proposed Edit
title in its recorded fact. Candidate 15 returned all five historical
facts with exact nested and enclosing time equality. The diagnostic
receipts are `diagnostic-reopened.diagnostic.{candidate,rewrite}.json`
and their separate wire files.

Each build uses Profile `missing-target`, scoped read-write Access Token
name `m79-task-writer`, and fixed absent id
`08020321-1e05-4dcb-be8c-9b69eb14f051`. Initialization, sign-in, and Token
issue happen before compared steps. Inert bearer labels map to each
build's in-memory credentials. The anchor Create supplies per-build
sequence offsets, and Owner token listing supplies the writer's actor id.

The stock `runOracle` and HTTP Driver use SURFACES revision
`1701e8f327bd7ec8452e77645786206b36c7c08e`.
Its `harness/scenarios/m7-9-missing-targets.json` SHA-256 is
`05be90eb296e59e6f4c824395493ecd3e40bbbe5afb30bb6f3aac0cd33cedc04`.
The Scenario compares five complete 404 bodies. After server restart,
`history` checks each row's enclosing instant against its own received
instant. `history-literals` compares the full array with bindings for the
already observed instants, actor, and sequence. Each received object has
exactly three keys. The Scenario lists zero normalizations.

| Serial run | Exit | Candidate / rewrite steps observed | Oracle result | Result SHA-256 |
| --- | ---: | --- | --- | --- |
| `canonical-pre-fix` | 1 | 11 / 9 | Incomplete. Rewrite failed at `history` on all 15 kind, id, and instant checks. | `f41149b4abea9471b860d47644cc0795fc20a2188563af67834445be68e4885c` |
| `canonical-fixed-1` | 0 | 11 / 11 | Matched. | `ea97c90d71d41cca9e9a640c1a3283e4f520e8d04ebbdf463aa1c1a011ea7d7f` |
| `canonical-fixed-2` | 0 | 11 / 11 | Matched. | `675030a35d9629b28e5b1967c5508f94d8accd5650e051b0d675310094817705` |

Each matched run recorded 17 Ledger witnesses, 10 capture differences,
and 32 binding differences. The Oracle reported zero unwitnessed or
unexplained differences. The two fixed runs used independent scratch
sessions for both builds. `canonical-check.json` records the independent
check of raw HTTP bodies against the Oracle observations, exact build
identities, and each pair's separate initial and reopened ports.

| Package | CLI SHA-256 | Server SHA-256 |
| --- | --- | --- |
| Candidate 15 | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Baseline rewrite | `18d6412ab44210248737fad45f85123e2aca20c8d68dd4ea378b990318cf0618` | `2236ed4c76732cfefecab8b1ad3859a5f944525c0c0a73a9c6c8368e3f508900` |
| Fixed rewrite | `bb442306d9f849b146ea8a82ae7cc11126df36259a37df43223d2d8f6accc483` | `3f3cce209291aa9f7fd3f270aa5230baf04af27449548503481075d6e3a2e818` |

The baseline and fixed rewrite Engine SHA-256 is
`30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`.
Each run keeps combined results, per-side observations, wire JSONL,
identity, setup, health, isolation, supervisor, and exit receipts under
its own label. The Node controls passed at the isolated entry. The
bounded supervisors ran outside the sandbox. At the end of the Oracle
work, the census found zero live processes across 303 groups and 26
additional audited PIDs, and zero open listeners across 43 receipts.

The first diagnostic launch used the rewrite repository as the
candidate source. The second reached the restart and recorded the
candidate's normal shutdown exit 130. The corrected supervisor verified
that exit and rewrite exit 0. The raw successful diagnostic and all
canonical receipts remain in private PLATFORM evidence.

## Scope and proof level

The existing domain, projection, WAL, and HTTP Trace phases cover these
requests. The existing Interaction Budgets are 20 ms median and 300 ms
p99. This unit adds no Span, Budget row, dependency, domain file, or
friction entry.

**Logic passes** is the proof level for the packaged checks and the
two-build Oracle. Rendered capture, Owner hands-on use, and end-to-end
Interaction Budgets remain open. The report-head gate records its exact
commit and exit in `gate-final.log`. L2 owns the independent review and
integration gate. SURFACES owns the Scenario and Ledger credit.

## L2 acceptance

**Server-core structure passes.** The three command resolvers call
`missingTaskRefusal` only when their existing scoped Task lookup misses.
The refusal writer applies redaction and the size bound before persisting
the fact. Reading History through the ordinary API requires no conversion.

**Post-implementation review passes.** L2 independently gated the source
and worker report, ran eight packaged command tests, then reopened five
refusals through a separate compiled Store caller. Each row held the
requested id, its own attempted kind and its enclosing instant. In the
two fixed Oracle runs, L2 checked all 44 HTTP responses against the raw
wire. Each build returned five 404s and the same five durable History
rows on both reads. The pre-fix rewrite failed on its first History read.

No findings required a fix round. The private final manifest pins 211
files with SHA-256 `980aa18beaa663e0cc77980ea390ca890f34bcf68d5840869b72a558bdc1b61b`.
Class 1 is accepted. Classes 2 through 7 remain open on M7-9.
