# M7-9 · Refused Delete with incident Dependencies

Task `41c7f9c1-60f8-4561-8a01-2927ba91bc17` stays open for the
remaining refusal classes. This unit covers class 2 of the
[refusal audit](M7-9.md).

## Persisted Delete attempts

For a visible Task, Append checks the current incident Dependencies and
fingerprint under the Writer. Missing removal approval or a changed
fingerprint produces `has_dependencies`. Its received fact contains
`kind: "TaskDeleted"`, `occurred_at`, `task_id`, and `from_version`.
When the review permits removal and the Version is stale, the Conflict
fact adds `changes: {}`. Both facts use the enclosing event's instant,
the scoped Task id, and the supplied Version.

Candidate 15 makes the two decisions in
`packages/domain/src/commands.ts:892–937` and `:960–990` at
`d9a9ef9a8f7f1c49ba309025d33016471389669f`. Its Delete caller at
`:1124–1153` supplies an empty change set. Its refusal writer in
`packages/domain/src/store/store.ts:750–835` calculates
`details.total` from the witness alone, then bounds the combined witness
and received fact. The two audited candidate rows are seq 6 and 7 in
`rejections-c15.json`, SHA-256
`9c2a35724889f245cfb48dc7eb4112f64058e90d58967886b42c06d86ef656a0`.

`resolveDelete` builds each fact in the branch that chooses its reason.
Append checks Authority and Generation first, and the existing graph
review precedes Version. The shared refusal writer retains its redaction
and length limit. The scoped miss still records the three-key fact from
[class 1](M7-9-missing-target.md). Dry run uses the existing preview path,
and only a committed write wakes readers.

## Packaged Store proof

The clean baseline was `1d062beeca214f9efff572b678cdcb9817af6a89`.
The frozen offline install, full `pnpm compile`, and five Node isolation
controls each exited 0. The fixture loaded the vendored SQLite Engine
3.54.1. It created a blocker and a dependent through authorized Append,
edited the blocker to Version 2, and tried both refusals. A fresh Store
authorized History with the scoped Access Token. The baseline emitted
internal `DeleteTask` commands in all three tested refusal rows,
including the changed-fingerprint refusal. The new literal assertions
failed on those three rows and passed after the fix.

The test compares each entire rejected History row, including position
in the Operation log, Access Token actor, outer Versions, reason,
received object, witness, truncation flag, and witness length. Conflict
returns the authorized current Task at Version 2. The changed-fingerprint
attempt at Version 1 still produces `has_dependencies`. Preview and
stale preview leave the position at seq 9, and the only wakes belong to
setup writes at seq 4, 5, and 6. The final reads also check the fences and
the still-visible Task. [Packaged fixture](../../packages/store/test/fixtures/delete-refusal-runtime.ts) · [Literal assertions](../../packages/store/test/delete-refusal-runtime.test.ts)

| Proof | Exit | Private receipt |
| --- | ---: | --- |
| Original packaged Store and reopened History | 0 | `store-baseline.log` |
| Literal assertions on the original binary | 1 | `store-received-red.log` |
| Literal assertions on the fixed binary | 0 | `store-fixed-green.log` |
| Protected Store suites | 0 | `protected-store.log`, 51 passed |
| Protected packaged HTTP and Store witnesses | 0 | `protected-http.log`, 4 passed |
| Locked workspace check | 0 | `locked-private-home.log` |

The protected controls exercised stale Edit, missing target, Delete
approval, Version and fingerprint, successful edge-free and approved
Deletes, invalid authorization, stale Generation, preview and History
redaction. Each mutant compiled with exit 0 and failed the intended
literal assertion with exit 1. Its linked Engine was unchanged and its
binary and closed Bun temporary were removed after recording the receipt.

| Mutant | Assertion | Binary SHA-256 |
| --- | --- | --- |
| Drop the Dependency refusal fact | Approval and changed fingerprint | `f3573826fb4647064f67bb97c6d3763d742acc67dba7f17d47150706404bf9bf` |
| Drop the Conflict fact | Approved stale Version | `5c6471f80b343db3acb05506b7e6504a673531481cbac16d53b5431aeff1c04a` |
| Include `changes` on the Dependency refusal | Approval and changed fingerprint | `b4df2edf92f741dfadd3169180c1644d30275616f1466b9ce3a42081df679dc5` |
| Omit `changes` on the Conflict | Approved stale Version | `8c9e66e9e5d134a5c0bedf32796b27ccd32ab9e67c594189319b06f3b8802111` |

## Stock HTTP proof

The external caller uses the stock HTTP Driver. It initializes each
compiled build in an independent private home, signs in, and issues a
scoped write Access Token. Both fixtures create A, create B with
`depends_on: [A.id]`, then edit A. The shipped Delete query uses
`from_version` and `with_dependencies`. The caller sends a Version 2
request without approval and reads a real 422 witness. It sends Version 1
with approval and reads a real 409 with the authorized latest Task at
Version 2.

Each listener restarts on the same database after the 409 and before the
two complete authorized History reads. Their order is A Create, B Create
with its Dependency, A Edit, `has_dependencies`, and Conflict. The
422's `generated_at` equals the first rejected row's enclosing instant,
received instant, and witness instant. The Conflict's own instant
first appears in History. The Conflict's `latest.updated_at` is the
earlier Edit instant. The two reads within each build are identical.

The baseline diagnostic reached both History reads on both builds. The
rewrite stored the internal command in both rejected rows. Its stock
CLI and server both identified as the clean starting commit. The
candidate CLI and server both identified as the candidate 15 pin.
An Owner GET of the Access Token directory after both History reads
returned its original bytes on each reopened database.
Private files record the raw bytes separately for each side, the
build and contract identities, setup inputs, ephemeral listeners and
group census. SURFACES owns the Scenario, witness rules and Ledger.
The private canonical and gate receipts are indexed in the worker's
evidence manifest.

## Spans, proof levels, and review

The Store observer captured existing `graph` and `domain` Spans.
The review refusals recorded `graph: refused` and `domain: refused`.
The stale Version recorded `graph: completed` and `domain: conflicted`.
The refused writes emitted no projection Span. These are phase
observations. The unit adds no Span, Interaction, or Budget row.
End-to-end 20 ms median and 300 ms p99 Budgets remain unmeasured here.

Packaged Store and HTTP checks show **logic passes**. The external caller
exercised actual wire use against compiled servers. A rendered capture
and Owner hands-on use remain unverified. The unit adds no domain file,
dependency, or CLI friction entry.

**Structure.** The Delete resolver owns both decisions and their facts.
The existing refusal writer owns persistence, bounds, and redaction.
The History reader and HTTP adapter still use their ordinary call paths.
All touched production files are below 600 lines.

**Post-implementation review.** Completion, caller usability, and form
follow the documented HTTP requests and their recovery path. Simplicity
comes from the two existing decision branches. Soundness is covered by
the authorization, Generation, Version, preview, and wake controls.
The 422 witness instructs the caller to review Dependencies. The 409
gives the caller the authorized current Version for a retry. The
refusal fact fits the same Append contract as the existing Edit and
missing-Task facts. One gate retry fixed the test fixture's database
argument narrowing. The protected fixture passed again with that
correction. Setup attempts are recorded in the private baseline logs.
