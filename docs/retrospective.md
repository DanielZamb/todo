# What slowed candidates 1 to 16

Written for the rewrite on 2026-11-21 by the L3 coordinator, from the todo-cli orchestration's run stores (nine runs, 2026-10-26 to 2026-11-19), its decision queue (Q49), the candidate 10 structure plan, and the stopping-point report. Each cause names the evidence and what the rewrite does about it. "ADR" means the rewrite's ADRs in `docs/adr/`; "SO" means a section of the standing orders.

The owner's question in Q49 (2026-11-19) was why changes had become too hard. The coordinator's measured answer was that the time went to three things, none of them in the server, the domain or the CLI. The owner chose a rewrite anyway, because the same three would grow back on the old base. The list below starts with those three, then the causes that cost time earlier.

## The three causes behind the rewrite (Q49)

### 1. Test runs shared the owner's login

- **Evidence:** every test run of the Electron and Mac apps ran in the owner's macOS session. A Keychain notification from any other program voided a run; one did so again at 18:38 on 2026-11-19. Nothing could touch the clipboard, Finder or the owner's apps, so whole classes of tests could not be written. Each voided run was repeated by hand.
- **In the rewrite:**
  - Electron runs use a scratch home and an in-memory credential store from the first commit, with a log watch. A notification voids a run and the run repeats (ADR-0025, SO §4).
  - A separate macOS test account comes before the harness first drives the new app (M4-8).

### 2. Every server field was drawn by hand

- **Evidence:** of the 432 things the server offers that the reworked Electron window had to show, 127 were done, 280 were open and 25 were left out on purpose. 172 of the open ones were the remaining fields in Details, each one wired by hand with its own check.
- **In the rewrite:** Details is drawn from field descriptors in the contract. Label, group and order are contract annotations decided by DESIGN.md (ADR-0016). A new field is one annotation, not a screen change.

### 3. One checker of about 6,200 lines, with cases that shared state

- **Evidence:** the Electron parity checker was one file. A check added on 2026-11-19 showed its cases had been sharing two server folders, so earlier pass counts proved less than they seemed. The Electron verification scripts alone were 87 files and 37,071 lines, larger than the client they checked (33,982).
- **In the rewrite:**
  - The harness is a separate tree that imports no app code (ADR-0010).
  - Scenarios are data, and each one starts from its own scratch home and server.
  - The same scenario runs on compiled candidate 15 and on the new build. Parity means the same observable result, with the normalized JSON paths listed per scenario (SO §8).

## Causes in the code

### 4. Two command paths for every Task write

- **Evidence:**
  - The CLI called `createTask`, `mutateTask`, `moveTask` and `copyTask` in `packages/domain/src/commands.ts`; the server called `TaskCommands.create`, `edit`, `transition` and `delete` in the same file.
  - Both ended in `OperationStore.append`, so History held. But the policy above it was written twice, so the CLI and HTTP recorded refusals differently (decision Q1).
  - ADR-0023, which routed CLI writes through the running server, was still unfinished at candidate 15.
- **In the rewrite:**
  - The CLI is a client of `client-core` like Electron, and only the server opens SQLite (ADR-0017).
  - There is one command per write intent, and each one ends in `store/append` (ADR-0004).

### 5. Loading every Task to change one

- **Evidence:** writes called `store.tasks()` and then `.find(id)` at seven call sites. That cost 3.7 ms at 178 Tasks and 15 ms at 1,424, and the fix stayed a parked P1 follow-up.
- **In the rewrite:** queries are point lookups on projections (M2-5), and `store/append` reads only the Tasks a command names.

### 6. Clients made domain decisions on their UI thread

- **Evidence:**
  - The Mac app computed open counts, Project and Tag sorts, and its own Tag-name rule, against ADR-0002.
  - It decoded search rows and refreshed the catalog on the main actor.
  - In the owner's candidate 8 session the server answered reads in 1 to 6 ms, while Mac actions took a median of 179 ms and a p99 of 1.36 s, and Toggle Dependency took 4.6 to 5.0 s.
  - Electron fanned out one full refresh per event, which made 573 requests a second after a batch edit.
- **In the rewrite:**
  - The server computes every count and order.
  - Clients receive one Patch per operation and apply it in the headless `client-core`, off the input path (ADR-0007, ADR-0008).
  - Search and filter run in `client-core` over the synced store, using the same domain code as the server (ADR-0022, ADR-0023).

### 7. Files that mixed jobs

- **Evidence:** at candidate 10:

  | File | Lines |
  | --- | --- |
  | `renderer.tsx` | 4,137 (5,529 by 2026-11-19) |
  | `shell.css` | 5,514 |
  | `TodoModel.swift` | 2,343 |
  | `apps/cli/src/main.ts` | 2,598 |
  | `commands.ts` | 2,004 |
  | `auth.ts` | 1,886 |
  | `store.ts` | 1,666 |

  Every one of these files was under two or more formal mappings, so even a pure move needed renewals and a seat.
- **In the rewrite:**
  - The server-core-structure rules bind from the first commit (ADR-0013).
  - The L2 checks them after every feature unit (SO §9).
  - Styles sit beside each component (ADR-0024).

### 8. A fix on top of a fix in the transport

- **Evidence:** the Mac `ScopedTransport` went through several rounds of invariants:
  - read cancellation;
  - write cancellation with a bounded wait;
  - counting a send as running from admission to end;
  - a ten-second grace before the session is invalidated anyway.

  Each round was found by a seat's stress or sanitizer run, after an install in one case. Candidate 15 was installed on a verdict sent before the last stress had ended, and that stress then deadlocked in the transport.
- **In the rewrite:**
  - Transport, credential epochs, cancellation and reconciliation live once, in `client-core`, and are tested headless (M3-4 to M3-6).
  - The sync state machine is one of the models at the final gate (ADR-0026).
  - A verdict waits for every run behind it (SO §8).

## Causes in the process

### 9. Formal pins and seats on every head

- **Evidence:**
  - Formal mappings pinned function hashes, so every change, even a pure move, needed a renewal pass, a sensitivity run and a seat review.
  - Seat cycles took hours per head, and the Swift slot serialized them: one committed gate held it for about 75 minutes.
  - On 2026-11-15 a mutant run hung inside the slot for 30 minutes and held up a gate cycle and another worker.
- **In the rewrite:**
  - There are no seats and no formal work until the tests and the oracle show parity.
  - At the final gate there are five models, each run once (ADR-0014, ADR-0026).

### 10. Optimization ahead of structure

- **Evidence:** speed work started from single symptoms (the Dependency picker's 1.85 s, row selection's 118 ms) on files that were about to be split. Each move then had to carry the optimization along. On 2026-11-16 the owner ruled that structure comes first and that optimizations may be parked.
- **In the rewrite:**
  - The profiler and budgets exist from the first unit (ADR-0009).
  - An optimization is a P1 Task, parked until structure is in place (SO §3).
  - Performance is ranked from real sessions, not from one symptom.

### 11. Gates that proved less than they said

- **Evidence:**
  - On 2026-11-19 the parity head did not type-check for hours while every gate was green, because the gates ran in a dirty worktree.
  - Earlier, two unformatted files passed a commit gate that had no lint step.
  - Tests of a window rule passed on a head whose rule they never reached (2026-11-14).
  - A binary built during a mutant window recorded "writes not there" and cost half a night.
- **In the rewrite:**
  - Gates run on a fresh clone at the SHA.
  - Lint is part of the gate.
  - Every new rule test is shown red on a mutant.
  - Mutants run alone (SO §7, §8).

### 12. Running beside the owner's live install

- **Evidence:**
  - A config with an "allow localhost" rule opened all outbound networking.
  - The install scripts read the real LaunchAgent and the live server's health by default.
  - `npx biome`, run one folder above a checkout, fetched and ran an unrelated package.
  - Bun reports sandbox denials as ECONNREFUSED, which hid control failures.
  - Loops that deleted Profiles left 39 GiB of Snapshots in the temp folder, and a six-browser render filled 44 GB of swap.
- **In the rewrite:**
  - A new home and port, never touched before cutover (ADR-0011).
  - One proven sandbox profile with five controls run in node.
  - No tools from the network.
  - Bounded loops and disk floors (SO §4 to §6, §10).

### 13. Two UIs for every capability

- **Evidence:** every capability shipped CLI, HTTP, Electron and SwiftUI. Mac work needed a regenerated Swift client, offscreen renders, Keychain-free runs, an Opus UI seat and a Terra hands-on pass. The Mac app was the owner's daily client, so a Mac regression blocked an install.
- **In the rewrite:** Electron is the only UI (ADR-0006). Mobile comes after cutover, on the same `client-core`.

## What worked and is kept

- **The write boundary:** the operation log as the source of truth, with a per-Task Version compare-and-swap in one transaction.
- **Domain rules:** the time model and RFC 5545, Dependencies as a replayable DAG, Purge redaction, and candidate 15's bounded Damerau-Levenshtein matcher.
- **Process:** the friction of the CLI recorded as data, merge commits only, and evidence kept local with a tracked report.
- **Proof rules:** literal expected values, `rc=$?` captured on the next line, hashes taken from command output, and the three proof levels.
- **Files with one job each:** `auth/rejection-history.ts`, `stream-wake.ts` with `stream-wake-store.ts`, and `PersonInput.swift`. They show the server-core-structure rules working in practice.
