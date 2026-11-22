# Candidate 16 fidelity, Round 1

The candidate reference is `1a4448eb` and the original shipping audit is `166e900a`. Round 1 starts from the scored board commit `ccbadffc`. Use the [list board](../list.html) and its [capture manifest](../capture-manifest.json) to match Tasks by title. The round reuses the Work and Personal Profiles, 17 named Tasks, three Projects and real Dependencies from the [audit fixture](../tools/fixture.json). The server evaluates Today membership once, including Tasks that are both due and scheduled today.

The list and shell work use the existing Catalog query and Profile snapshot. Project navigation adds the Project predicate to that query. The sidebar uses the published open Task count for each Project. The header and footer report the visible result count. Order is available in All tasks and Project views, where the Catalog supports alternate order. Planning views retain their existing groups and order. The row check submits the existing Version-checked complete or reopen transition. Compact opens the selected Task in its editor, as before.

The row exposes the Task id by hovering or focusing the trailing Copy control. The menu presents the same id and action. Both use the editor’s existing Copy bridge and status announcement. This is provisional option A, pending RW-4. A Closed Task retains its Energy weight when assigned and uses a muted strike-through. Candidate 16 computed 622 for the fixture’s Energy 4 Closed Task despite a less specific closed rule declaring 400.

## Functional follow-through

| More action | Round 1 behavior | Follow-through |
| --- | --- | --- |
| Edit Tasks… | Visible and disabled with an accessible explanation | M6-2 Electron batch-edit preview, review and apply |
| Import… | Visible and disabled with an accessible explanation | M6-9 Electron file selection, preview, review and apply |

Quick add opens the existing add dialog. Filters applies predicates through the same search and filter path as chips. `Reconnect` remains available from More and appears beside the offline status when the Profile is read-only.

## Protected capture

[Prepare](prepare.mjs) stages the approved [audit supervisor](../tools/run.ts) and [Driver](../tools/drive.mjs) in a private temporary directory. It adds the [Round 1 journey](caller.mjs), pins the rewrite source for that packet and records a digest of successful writes to the scratch clipboard. The production renderer and preload are used unchanged. Each appearance runs in a fresh owned Store with the original 72-second caller and 214-second supervisor limits. Coordinate the protected lease with L2 before launching the supervisor, and return it after the outside census. Keep supervisor logs, caller receipts and copied-value hashes private.
