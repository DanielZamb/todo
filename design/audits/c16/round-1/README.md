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

The first attempt on `7ed2438f` produced four ready frames before the caller stopped at the More menu. Its Enter command omitted the carriage return used by the repository’s Electron keyboard probe to activate a native button. The updated caller records the trigger’s expanded state, the trusted key and click events, and AX roles, names, focus and disabled properties. `round1-menu` runs just this proof. The same initial frames exposed a 32px Filters trigger that overflowed its text and a Compact list that snapped past the first group heading. The renderer gives the labeled control its intrinsic width and includes the heading in the scroll snap positions.

## Capture results

[Task list before and after](list.html) · [Planning shell before and after](shell.html) · [Capture and measurement manifest](manifest.json) · [Initial attempt](initial-manifest.json)

The focused Compact Dark proof on `34a88d31` ran from 21:22:55 to 21:23:01 on November 21, 2026, UTC−05. Enter produced a trusted click on More actions. Both unavailable items appeared as disabled AX menuitems. Activating either left the menu open. Escape returned focus to the collapsed trigger. The Filters control measured 77.84px and fit between two 8px gaps. The P1 heading started at y=118px.

The four-appearance matrix on that build ran from 21:24:01 to 21:24:23. All four callers passed. The exact Task ID reached the isolated clipboard through both keyboard Copy actions. Complete and reopen advanced the same Task through Versions 2, 3 and 4. Search, Filters, Order, opening Quick add and returning focus, Wide Project selection and the native resize worked through their actual controls. The outside census found no 14310 listener, no remaining groups and no application foreground change. The matrix contains 38 frames. The two focused frames and four initial ready frames have separate paths and receipts.

Image inspection found the trailing Copy receipt also hid the ID text in the open row menu during its two-second lifetime. The Compact ready frame shows a small clip on the third row’s bottom stroke. The board retains these observations with the exact build and state that produced them.

[Task list matrix on `13e41851`](final-list.html) · [Planning shell matrix on `13e41851`](final-shell.html) · [Matrix manifest](final-manifest.json)

The next matrix ran from 21:30:26 to 21:30:57 on November 21, 2026, UTC−05, with 38 new frames. All four callers verified the full ID was present and fit in the menu while Copy feedback was active. Three whole rows fit in the Compact list. The selected frame waited for Copy feedback to clear. At full resolution, the menu ID's inherited code background still gives poor contrast. The frames retain that result.
