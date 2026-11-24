# 0010. A detached harness with a differential Oracle against candidate 15

Status: accepted, 2026-11-21 (owner batch 1, Q3)

## Context

Candidate 15's Electron checker was one file of about 6,200 lines whose cases shared server folders, so pass counts proved less than they seemed.

## Decision

- `harness/` imports no app code. It speaks only HTTP (checked against the OpenAPI document), SSE, the CLI as a process (argv, stdout JSON, exit code) and the Electron window by accessibility role and name.
- Scenarios are data files. Each starts from its own scratch HOME, database and server on an ephemeral port, under the isolation profile.
- The Oracle runs each Scenario on compiled candidate 15 (d9a9ef9a) and on the new build and compares the observable results. Each Scenario lists the exact JSON paths it may normalize (ids, times); nothing else is normalized.
- The Ledger lists every candidate 15 Capability and the Scenario that proves it. Parity is a Ledger with every row green.

## Rejected

- In-process tests as the parity proof: they cannot run against candidate 15 and they couple to the code.

## Consequences

The harness could test a rewrite in any language. Unit tests stay inside each package.

## Addendum, 2026-11-22: parity of outcome, not of method

Status: amends, does not replace. The Decision above stands; this says what "compares the observable results" binds.

**The owner's decision** (2026-11-22 12:30, STANDING-ORDERS section 3): parity matches candidate 15's **outcome**, not its method, wherever that does not contradict our primitives.

**What stays binding.** A difference in any of these is `unexpected`, and the result is `different`:

- CLI output and exit codes; HTTP statuses and bodies; the resulting data, every Version included;
- the History of accepted changes, in order; client events and their order;
- the equality and the order of Operation-log positions: the same position on one build is the same on the other, and the order of two positions is the same.

**What is not binding,** recorded as a `method` difference of one of three classes. A `method` difference is counted and shown, and never makes a result `different`:

- `position-order`: absolute Operation-log positions and `seq` values differ while their equality and order hold. Live since unit A (P1 255a9195).
- `refusal-row`: the label, dedup, count, order and positions of the audit rows of refused requests differ. A refusal must still be recorded: the rewrite records at least one row for every request that reached the server, and a candidate with none is only a note. Live since unit B (P1 b601c5b4), for authority refusals (the `AuthAttemptRejected` rows an `auth-rejections` read returns); a rule refusal's row in a Task's History is unit D's.
- `clock-tie`: two instants of one response that one build stamps from one clock read and the other from two differ by at most a small bound, the later one never earlier. Live since unit C (P1 97d020c7): a Scenario's `equalsCapture` tie between two instants accepts 0 to 5 ms on either build, and each gap above 0 is a record with both builds' gaps. The one-instant behaviour of a build is guarded in its own store tests, not here.

**How it is applied.** A Scenario opts in with `"parity": "outcome"` in its header; every other Scenario keeps exact comparison until it is migrated. Under it the Oracle ranks the position leaves both builds show, per build and per generation, and compares ranks (`harness/src/oracle-method.ts`); a literal absolute position in the Scenario describes the candidate and is not held against the rewrite (`defersPosition`). Every result carries `methodCounts` by class, and the position batch prints them per unit.

**Positions inside literals and stream frames (unit D0, P1 79f92716).** A stream frame's `id` is the decimal Operation position a client sees (`/frame/id`, the same number as its `data.seq`), so it is a position leaf: its order binds, its absolute value does not. One definition says what holds a position (`positionValue`: a non-negative integer, or a decimal string at `lastEventId` or a frame's id), and the rank rule, the deferral and the mask all use it. A literal object or array in a Scenario that holds positions inside it is compared, on the rewrite and under the header, with those leaves left out; everything else in it stays exact, a `generation` included, and a leaf that is not a position where one belongs still fails. Each masked leaf is recorded in `deferredPositions` at its full pointer. **The position keys are a closed list (unit D0c, P1 79f92716).** A field is a position if and only if its key is one of `seq`, `seq_before`, `seq_after`, `original_seq`, `known_seq`, `operation_position`, `position`, `known_generation` and `lastEventId` (and a stream frame's `id`), and no key is one for merely holding a `seq` segment. `seq_delta` is decided NOT to be: it is the difference of two positions, zero or positive when a Restore changes nothing or goes forward, and read as a position it was ranked against the true ones and equalled one (the daily Snapshot at 0 on candidate 15 and at 1 on the rewrite). A delta is compared exactly like any number; if a future pair shows different deltas because the builds count operations differently, it comes to the L2 as `unexpected` for a ruling. A guard test fails for any key with a `seq` segment, a `_position` suffix or the name `position` that is in a Scenario file or a harness source string and is on neither the list nor the deny list.

**What is in the rank domain (unit D0b, P1 79f92716; the L2 and the L3, 2026-11-22 16:53).** The positions of a Task's History are output a client reads, so the order of its rows binds, **the rows of refused attempts included** (`outcome: "rejected"`, `TaskAttemptRejected`): they are in the rank domain and pair by pointer with the same row of the other build, like an accepted change. **Out of the domain** are the leaves of an audit read (unit B's class R: the rows of refused authorizations, whose number and labels are the builds' own) and any row whose kind is `AuthAttemptRejected`, wherever it appears (authentication refusals are deduplicated per minute, so their count is free and an extra one would shift every later rank). The exclusion names that kind and no other: no wildcard and no suffix match, because a Task's refused attempt has a kind that also ends in `AttemptRejected`. A History whose refusal rows differ in COUNT between the builds shifts the pointers after the missing row and is `unexpected`; that is the conservative side, and it goes to the L2 for a ruling. A leaf whose ranks differ is `unexpected` whatever `binding`, `capture` or `normalization` rule ties it to another leaf; only a Ledger witness may absorb it.

**Refusal rows (unit B, P1 b601c5b4).** A refusal is *server-reached* when the server answered the request with a refusal. A check the CLI makes before it sends anything (`invalid_args`, a destination missing from the list a credential may read) writes no row on either build and is never counted. The runner stamps each server-reached authority refusal as it observes the step (`harness/src/oracle-refusal.ts`): an HTTP 401, a 403, or a 404 whose body says "Profile not found"; a CLI answer from a table in code, where the two ambiguous "Profile not found" messages count only if the step says `refusal: "server"`; and an event stream's failure frame, under the Profile the stream was opened on. A stamp is settled against the rows an `auth-rejections` step read: it needs a row of its actor class under its Profile, from any read of the run, and a read can fail a stamp only if it is unfiltered or filtered to that Profile; a stamp no read could judge is a note (`unjudgedRefusals`), never a failure. On the rewrite a stamp with no row is `unexpected`; on the candidate it is a `refusal-row` note, because candidate 15's own CLI refuses some cases itself. The rows themselves (`/rows`, `/operations`) are each build's own: a difference is one `refusal-row` method record with both builds' rows, and a literal row in a Scenario describes the candidate (`defersPosition`, for an audit read).

*Limit, stated so no one reads more into it.* The key is (actor class, Profile), because a row's `credential-N` is a count each build keeps for itself. One credential row under a Profile therefore covers every refusal of that Profile; the check proves "the rewrite wrote a row for this Profile and class", not "one row for each refusal". Requiring as many distinct actors as distinct stamped credentials would be stricter and is open (see the unit B report). The rule covers authority refusals only: a rule refusal's row in a Task's History (a stale Version, an external id) is mixed with the accepted changes that bind, and is unit D's.

**No Ledger row stands behind a `method` difference:** this decision is the standing rule. The case-by-case witnesses it makes redundant (the `cli.audit.*` rows, the upload-tie registry, the `auth-window` and `audit-span` steps) are retired by unit, each list through the L2 and the L3 before any Ledger edit. Unit C retired the registry of three named upload ties and its guard tests. Unit B retired the first of the 16 `auth-window` steps, `dc-window` of `http-m65-delete-cut`, with that Scenario's opt-in; the rest go with their Scenarios. Unit D1 retired the five `cli.audit.*` Ledger rows (28 witnesses, with their spec file and evidence keys), the `audit-span` step kind (9 steps, all of `cli-profile-scope`) and that Scenario's 8 `auth-window` steps; unit D2 part 1 retired five more (`tr-window`, `im-window`, `at-window`, `sr-window`, `lk-window`); unit D2 part 2 retired the last two (`dr-window`, `dl-window`) with the Ledger row `http.snapshots.daily-after-init` (12 witnesses, its spec and its evidence key) and the `auth-window` step kind itself.
