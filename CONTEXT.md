# Todo

Personal, local-first task tracking for one person. Agents and several clients read and write it. This rewrite keeps candidate 15's language word for word where it is carried (marked c15 in `docs/adr/README.md`) and adds the terms of the sync, query, storage, proof and profiler primitives.

## Language

### Organizing work

**Profile**:
A separate space of tasks for one area of life, such as work or personal. Every task belongs to exactly one profile.
_Avoid_: User, account, workspace

**Project**:
A named group of related tasks inside a profile.
_Avoid_: List, folder, area

**Task**:
One thing to do. It has a title, a status, and optional scheduling and effort metadata. Its id is shown wherever the Task is shown, with a quick copy.
_Avoid_: Todo, item, ticket

**Status**:
Where a Task is in its life: open, snoozed, done or cancelled. Done and cancelled are **closed**.

**Task search**:
Find Tasks by words in their title and description, or by the start of their id. Search combines with other filters and keeps the view's order.

**Dependency**:
A relation between two Tasks in one Profile. If B depends on A, A blocks B. Dependencies cannot form a loop. A Task may depend on several Tasks and block several others. There is no other hierarchy: a Task that stands for a larger piece of work (a milestone, a "parent") is a Task that depends on its parts.
_Avoid_: Parent, subtask, child task, hierarchy

**Ready**:
An open or snoozed Task whose direct Dependencies are all done or cancelled.

**Blocked**:
An open or snoozed Task with at least one open or snoozed direct Dependency. Done and cancelled Tasks are neither Ready nor Blocked.

**Dependency order**:
An order that places blockers before the Tasks they block.

**Remaining energy**:
The Energy still ahead of an unresolved Task: its own plus each unresolved ancestor's, each counted once, stopping at done or cancelled Tasks.

**Critical path**:
The chain of Dependencies with the most remaining Energy in a Profile.

**Energy**:
How much energy a Task takes, from 1 light to 5 draining.

**Estimate**:
How many minutes you expect a Task to take. It is optional.

**External id**:
A stable identifier supplied by another system to match a Task during import. It is optional and unique inside a Profile. Copy creates a new Task in another Profile and clears the external id; provenance records the source Task. Move keeps the external id because it is the same Task. A Move is rejected if that external id already exists in the destination Profile.

**Series**:
A recurring task definition that holds the recurrence rule and creates occurrences.
_Avoid_: Template, repeating task, routine

**Occurrence**:
One task created by a series, for one date in its rule.
_Avoid_: Instance, child task

**Tag**:
A free-form label on a task, used to cut across projects.
_Avoid_: Label, category

**Attachment**:
A file, image or link referenced by a Task. Files stay where they are, while pasted or dropped images are copied into Todo's per-Profile attachment store.
_Avoid_: Asset, upload

**Quick add**:
One line of text that becomes a Task, with its Project, Tags, dates and other fields read from typed words.

### Task lifecycle

**Version**:
The number of the last accepted change to a task. A change is rejected if it was based on an older version.
_Avoid_: Revision, etag

**Conflict**:
A change that was rejected because it was based on an outdated version of the task.
_Avoid_: Collision, merge error

**History**:
The ordered record of every change attempted on a task, whether it was accepted or rejected.
_Avoid_: Audit trail, activity, changelog

**Revert**:
Undoing an accepted change by recording its opposite change. The original change stays in the history.
_Avoid_: Undo, rollback

**Delete**:
Removing a task from view. It can be recovered, and clients are told it is gone.
_Avoid_: Remove, trash

**Purge**:
Erasing a deleted task for good. Its History keeps that changes happened but loses what they said.
_Avoid_: Hard delete, destroy

### Planning views

**Planning day**:
The calendar day, in the owner's zone, that Today, Overdue and relative dates are measured against.

**Inbox**:
Open tasks with no due or scheduled date.
_Avoid_: Backlog, unsorted

**Overdue**:
Open tasks whose due date has passed.

**Review**:
A daily or weekly pass over open tasks to decide what to do next.
_Avoid_: Digest, summary

**Catalog**:
What a client shows of one profile, as of one point in its history: how many open tasks each view holds (All, Today, Overdue, Scheduled, Inbox), the profile's projects and tags, and the tasks of one view in order, cut by project, tag, filters and search.
_Avoid_: Dashboard, overview, sync state

### Finding Tasks

**Task query**:
One request for Tasks: a Filter, optional search text, a view intent and an order. The CLI, Electron and mobile build the same Task query and run it in client-core.

**Filter**:
A conjunction of typed predicates over Tasks (Project, Tag, Status, Priority, Energy, Due, Scheduled, Estimate, Ready, Blocked, Attachment, id prefix), held as one AST. Legacy CLI flags, `--filter` and the UI build the same nodes.

**Typed word**:
A filter written as a word, such as `p1`, `@launch`, `#ops`, `due:fri`, `est<30` or `ready`. In the search box a typed word becomes a Chip on Enter; in the CLI it goes in `--filter`.

**Chip**:
A committed filter shown as a removable token in the search box.

**Match range**:
A half-open UTF-16 range of a title or description that a search word matched, returned with the result and never stored.
_Avoid_: Highlight span (Span is a profiler term)

**Too broad**:
A search refused because evaluating it would exceed the fixed work limit. CLI exit 2, HTTP 422.

### Owner and access

**Owner**:
The one person who uses Todo. Every credential belongs to the Owner.

**Session**:
The Owner's sign-in with the passphrase, valid for 7 days.

**Access Token**:
A credential the Owner issues to an agent or client, unscoped or scoped to one Profile, revocable.

### Profile lifecycle

**Delete a Profile**:
Hides the Profile from discovery and every Profile-scoped HTTP route. A Profile
with visible Tasks is refused unless Delete Tasks too is explicitly selected.
Deleted Tasks do not count. The last remaining Profile cannot be deleted.
After authorization, refusal and dry-run checks, the domain takes a Snapshot.
If it succeeds, the deletion transaction rechecks the rules, then records
recoverable Task Deletes and the Profile deletion. History stays. The Profile
itself cannot be restored in place. Recovery uses the pre-deletion Snapshot.
Profile IDs stay reserved forever. A name can be reused for a new Profile with
a new ID. Sessions and unscoped Access Tokens belong to the owner and survive;
Profile-scoped Access Tokens are revoked. A client whose current Profile
disappears receives an SSE notice and switches to a remaining Profile.

### Database recovery

**Snapshot**:
A point-in-time copy of the whole Todo database that the owner can list and restore.
_Avoid_: Backup, replay checkpoint. Internal `snapshots` rows are replay checkpoints in prose.

### Storage

**Operation log**:
The append-only table (`op_log`) of every attempted change, accepted or rejected. It is the source of truth; everything else is derived from it.
_Avoid_: Event store, journal

**Append**:
The one write boundary (`store/append`). It checks each named Task's Version, rechecks graph rules under the Writer, and records the event and its projection in one transaction, or records the refusal.

**Projection**:
A table derived from the Operation log that can be rebuilt from it at any time.

**Writer**:
The one server-owned SQLite connection that writes and checkpoints.

**Read cut**:
A consistent view of the database read in one SQLite read transaction, with the Cursor it corresponds to.
_Avoid_: Snapshot (reserved for the Owner's database copies)

**Checkpoint**:
Copying committed pages from the WAL back into the database file. The Writer runs it under the WAL policy.

**Engine**:
The SQLite library the server loads. The server refuses to start on an Engine older than 3.51.3.

### Sync

**client-core**:
The headless package every client is built on: transport, the synced Profile store, Patch apply, Task query, Intents and view selectors. A client adds only input and rendering.

**Remote host**:
Another computer whose todo-server a client uses, stored under a name with its Routes. The name `local` always means the server on this computer.
_Avoid_: Remote server, peer, environment

**Route**:
One address of a Remote host, such as its LAN address or its Tailscale Serve name. A Remote host has them in order, and client-core uses the first one that answers.
_Avoid_: Endpoint (that is the local server's address), URL, connection

**Patch**:
The change one committed operation makes to what a client may see: changed and removed Tasks, graph outputs and Catalog values, in one envelope, named by its Cursor and its predecessor Cursor.
_Avoid_: Diff, delta, event (an event is a row of the Operation log)

**Cursor**:
An opaque position in one authorized scope's stream of Patches. It binds the database Generation, the scope, the view schema version and the position.
_Avoid_: Offset, sequence number

**Gap**:
A Patch whose predecessor Cursor is not the client's current Cursor. The client stops applying and catches up from its last Cursor.

**Generation**:
A count that changes when content is replaced or erased under the clients: a Restore or a Purge. A new Generation starts with a Reset, and the private Cursor binds it. The public `generation` value in write responses, `through` and the legacy stream is candidate 15's: `initial` until the first Restore, then the identity of the latest Restore. A Purge changes the Generation but not the public value.

**Reset**:
The Patch that tells a client to drop its state for a scope and load an authorized full read at a new Cursor.

**Bootstrap**:
The first authorized full read of a scope, with its Cursor, that a client applies Patches on top of.

**Derivation DAG**:
The graph of derived values (Ready, Blocked, Remaining energy, Catalog counts and order) the server recomputes after an operation, in dependency order, before it builds the Patch.

**Intent**:
A write a client asks for. client-core shows it as pending at once, then settles it by the Patch or the refusal that answers it. A refusal is always shown.
_Avoid_: Optimistic update, action

### Proof

**Capability**:
One thing candidate 15 can do through its HTTP, SSE, CLI or UI surface. The Ledger lists every one.

**Ledger**:
The list of every Capability of candidate 15 with the Scenario that proves it in the rewrite.

**Scenario**:
A data file that describes steps through public surfaces (HTTP, SSE, the CLI process, the Electron window) and the observable results expected. It imports no app code.

**Driver**:
The harness code that performs Scenario steps on one surface.

**Oracle**:
The comparison that runs one Scenario on compiled candidate 15 and on the new build and reports any difference outside the Scenario's listed normalized paths.

**Parity**:
Every Capability in the Ledger has a Scenario on which the Oracle reports no difference, and the Capability is reachable in the Electron UI.

### Profiler

**Span**:
A named, timed phase of work from the one shared vocabulary, recorded by the server, client-core, the renderer or the CLI.

**Trace**:
The Spans of one interaction across processes, joined by the `X-Todo-Trace` header.

**Interaction**:
One input by the Owner, from the key or click to the rendered result.

**Budget**:
The time an Interaction category may take: 20 ms median and 300 ms p99.

**Bench**:
A harness mode that times two builds on the same Scenarios, paired and alternating, with the load recorded.
