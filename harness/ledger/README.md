# Candidate 15 Capability Ledger

The Ledger inventories candidate 15 at the commit printed by `counts`. Its data and reader work from this checkout with the repository's regular dependencies. You don't need a candidate checkout, server, or app to read it.

## Find a Capability

Run these commands from the repository root.

```sh
pnpm exec bun harness/ledger/query.ts counts
pnpm exec bun harness/ledger/query.ts list http.operation.local.
pnpm exec bun harness/ledger/query.ts list cli.flag.diagnostics-compare.
pnpm exec bun harness/ledger/query.ts list cli.server.
pnpm exec bun harness/ledger/query.ts show sse.event.taskcreated
```

Use `list` without a prefix to export the expanded Ledger as JSON. Each entry has a stable `id`, `surface`, candidate `source` in `path:line` form, intended `scenario` id, candidate behavior and concrete `expect` text. To look up a particular CLI flag, use its command path. For example, `cli.flag.diagnostics-compare.short-h` is the `-h` spelling on the nested `diagnostics compare` command. Each of the 1,041 accepted command/flag pairs has a row.

Freeze ids when moving data or changing a proof. TSV sheets are in [data](data). The user-facing text in `candidate` and `expect` describes inputs, outputs and edge cases. The audit keys on the source-derived operation, command/flag, exit code, frame, event or path at the start of `candidate`. Those facts can be copied and compared independently of the explanatory text.

### Server executable

The six `cli.server.` rows cover the separate `todo-server` executable. The 59 command records and 1,041 flag pairs count `todo` only. M6-7 owns the lifecycle proof for the server executable and the related [owner rulings on Swift lifecycle behavior](mac-only.md). Use a fake launchctl with a scratch HOME. Candidate 15's executable hardcodes `/bin/launchctl`, so use the lifecycle module's injected runner for that part of the candidate proof and record the executable's argv dispatch from source. A replacement on PATH cannot intercept it.

## Read policy and proof

`policy` is the destination. `disposition` stays `open` until the intended Scenario has a matching green result. `proof` reports `planned`, `c15-exercised`, or `green-rewrite`. The three local HTTP operations each have dropped policy and an open disposition until both 404 and document absence are demonstrated. [ADR-0010](../../docs/adr/0010-detached-harness-and-oracle.md), [ADR-0003](../../docs/adr/0003-httpapi-openapi-single-contract.md)

| Destination | Evidence required |
| --- | --- |
| `parity` | A cited candidate execution and a green differential run of the intended Scenario, including its exact normalization paths. See the stock Electron evidence route below. |
| `approved-difference` | The cited ruling, the intended rewrite Scenario and its cited green result. |
| `dropped` | The cited ruling and a cited green Scenario proving observable absence. |
| `open` | A decision or proof remains. |

Add reviewed execution citations to [evidence.json](evidence.json) by Capability id. A candidate discovery citation can specify a narrower Scenario and its step. To demonstrate parity, replace it with the execution citation for the intended differential Scenario once that runs. Include the Scenario file, result and the observed values in the cited unit report or artifact. Record candidate and rewrite build identities there. A help line, schema, one-build execution, or driver registration establishes only the behavior it actually exercises. A future Scenario id in the Ledger identifies planned work.

### Follow a Capability to both product entry points

Start with the desired Capability, its Scenario id and the cited result. A product Scenario should record the CLI command invoked in JSON mode, its exit and literal fields, plus the Electron controls operated by accessibility role and name and their observed results. When one result refers to other Scenarios, follow the cited companion ids and confirm both runs exercise the same Capability with the same preconditions. For example, follow `http.operation.tasks.depend` to `cli.command.depend` and `electron.dependency.picker`. Review the JSON Dependency edge, Version and refusal witnesses, then the picker's direction, selected Task and visible committed edge or refusal. A source citation, request trace or wire-only result can prove the route and still leave the product entry points unproven. User reachability under Parity requires both product entry points. [ADR-0005](../../docs/adr/0005-every-capability-in-cli-and-electron.md), [CONTEXT.md](../../CONTEXT.md)

Electron Scenarios and captures run through the Oracle must name their boundary exactly `candidate 15 verification host: in-memory credential, host main`. The host and the rewrite's scratch-home test mode are the test pair.

The owner resolved all 25 policies in batch 5 (RW-2). Twenty stock Electron rows keep parity. Rows 5, 11, 20 and 24 have approved differences for the opaque per-Profile Patch Cursor, the separate Settings window, native reminder text and the menu bar composer. Row 1 drops the unreachable CLI error `server_unverified`. Each row records its decision number. The 20 parity rows use the cited candidate 15 source as the reference and require a run of the rewrite's stock main in the separate macOS test account and the owner's hands-on pass at M8-5. The policy decisions award no proof credit. [Electron rows](data/electron.tsv) · [CLI errors](data/cli-errors.tsv) · [RW-1 Mac behaviors](mac-only.md)

Row 2, `electron.native.attachment-open`, keeps the candidate's unsafe-target refusals first. For an eligible Markdown file, desktop main uses Launch Services to open the exact file with Obsidian (`md.obsidian`) when installed, falling back to the system default. The row's witness covers `.md`, `.MD`, another file type, an absent Obsidian installation, ordinary links and Finder Reveal. M6-9 owns the opener unless an earlier Electron unit delivers it. Automated tests inject the opener. The owner exercises the real application at M8-5. [Attachment witness](data/electron.tsv)

## Audit against the pin

The source audit reads Git objects at the pinned commit with `git show`. It doesn't switch the candidate checkout or load its app modules.

```sh
pnpm exec bun harness/ledger/source-audit.ts "$C15_SOURCE_REPO"
```

The report has sorted `missing`, `extra`, `altered` and `duplicates`, plus missing or empty source anchors. It compares exact HTTP operation ids, paths and methods, all documented `todo` command/flag pairs, the separate `todo-server` forms, CLI error codes and exits, authored and terminal SSE frame kinds, emitted nested event kinds and HTTP Task paths. The published CLI Task paths are also compared when you supply discovery captures. The renderer and Swift capabilities were traced in source. The audit checks their Ledger source anchors, while a source reviewer checks feature completeness. No app or fixture discovery marks a rewrite result green.

To produce new discovery captures, use the retained verified candidate 15 binary directory and a scratch HOME and TMPDIR under the Darwin user temp folder. Keep the artifacts under your own ignored `.scratch/evidence`. The harness runs the isolation controls, opens two independent sessions with ephemeral ports, and closes its own process groups. The second session captures each safe help invocation and published schema. `reset-passphrase` is inventoried from source and its published schema. The harness skips its command invocation.

```sh
sh scripts/disk-guard.sh batch
pnpm exec bun harness/ledger/discovery.ts --built "$C15_BIN_DIRECTORY" "$PWD/.scratch/evidence/ledger-discovery"
pnpm exec bun harness/ledger/source-audit.ts "$C15_SOURCE_REPO" "$PWD/.scratch/evidence/ledger-discovery"
sh scripts/disk-guard.sh batch
```

`discovery.ts --build <source repo> <pnpm store> <evidence directory>` is available when no retained pair exists and a build is authorized. The public builder clones the pin in user temp, installs offline under the pinned lockfile, compiles only CLI/server, and releases its own clone and binaries. Use the shared scratch cleanup script as its own shell command for manual cleanup. [Candidate runner](../README.md), [M1-1 proof](../../docs/units/M1-1.md)

### The committed snapshot, and when to verify it

`pnpm check` runs this audit with no candidate repository and no machine path. `harness/test/ledger-source-snapshot.test.ts` compares the Ledger
with [source-facts.snapshot.tsv](source-facts.snapshot.tsv), a committed snapshot of the facts above: the pin, the derivation command, the
candidate 15 files they were read from, a sha256 of the rest of the file, one fact per line, and, for each source path a row names, its
non-empty line ranges (so a row's `path:line` anchor is checked too). The test refuses a snapshot whose sha256 does not match, whose pin is
not the Ledger's or whose derivation command is not the one below. A row whose source path the snapshot does not hold fails with its own
finding, "anchor path not in the snapshot": regenerate it.

```sh
pnpm exec bun harness/ledger/source-audit.ts --check                              # the same comparison, no repository: 0 clean, 1 findings, 2 snapshot unreadable
pnpm exec bun harness/ledger/source-audit.ts --regenerate "$C15_SOURCE_REPO"      # rebuilds the snapshot from the pinned commit
pnpm exec bun harness/ledger/source-audit.ts --verify "$C15_SOURCE_REPO"          # derives again and compares byte for byte with the snapshot
```

`--verify` exits 0 when the committed snapshot equals what the pinned commit produces, 1 when it differs, and **2 when the repository or the
pinned commit is missing, never 0**, so it cannot be skipped by accident. **It must run** on any change to `source-audit.ts`, `source-facts.ts`
or `source-snapshot.ts`, on any change to the snapshot, and before each milestone close; the unit report records its exit code and the snapshot's
sha256. It is not part of `pnpm check`: the packaged suite runs with `PATH` as its only ambient variable, so it cannot receive a repository path
without a machine path in `scripts/packaged/tests.json`. A test on a small in-memory fixture runs the derivation code itself inside `pnpm check`.

### Read Version paths

A path in a Task Version row uses `[]` to describe array members. It is a source inventory path. In a Scenario, use exact JSON Pointers with a fixed array index. A live proof asserts an edited Task's `version: 2` and advances it with `--expected-version 2`. It checks absence of the old live fields at the exact path. Raw History and SSE event snapshots keep the event codec, including the then-current `row_version` and `entity_version: 1`. Schema evidence describes a declared branch. For example, the candidate's create Conflict can return `latest: null`, and its schema also advertises a nonnull Task. The approved proof for the nonnull branch checks document narrowing. The live parity proof checks 409 and literal null. See the `where the single Version applies` and `error responses declared but unreachable` headings in the decisions log.

### Read deleted Tasks

A Delete Patch removes the Task from the synced view. For Task Restore by Revert of a recoverable Delete, Purge, or any deleted listing, use a separate authorized HTTP read for the deleted Task data. Send commands through client-core and the server. Snapshot Restore replaces the database and starts a new Generation. Bootstrap still excludes Tasks that remain deleted in the restored state. Verify those Tasks through a separate authorized HTTP read. Raw History keeps its existing proof. See `M3-1 Patch wire review` in decisions.md.
