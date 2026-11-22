# Candidate 16 fidelity, Round 1

The candidate reference is `1a4448eb` and the original shipping audit is `166e900a`. Round 1 starts from the scored board commit `ccbadffc`. Use the [list board](../list.html) and its [capture manifest](../capture-manifest.json) to match Tasks by title. The round reuses the Work and Personal Profiles, 17 named Tasks, three Projects and real Dependencies from the [audit fixture](../tools/fixture.json). The server evaluates Today membership once, including Tasks that are both due and scheduled today.

The list and shell work use the existing Catalog query and Profile snapshot. Project navigation adds the Project predicate to that query. The sidebar uses the published open Task count for each Project. The header and footer report the visible result count. Order is available in All tasks and Project views, where the Catalog supports alternate order. Planning views retain their existing groups and order. The row check submits the existing Version-checked complete or reopen transition. Compact opens the selected Task in its editor, as before.

The row exposes the Task id by hovering or focusing the trailing Copy control. The menu presents the same id and action. Both use the editor’s existing Copy bridge and status announcement. The owner's RW-4 decision is final as option A. A Closed Task retains its Energy weight when assigned and uses a muted strike-through. Candidate 16 computed 622 for the fixture’s Energy 4 Closed Task despite a less specific closed rule declaring 400.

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

## L3 review corrections

The All tasks navigation badge counts the full published `views.all` membership, including Closed Tasks, for 17 in Work. The header, Compact subtitle and footer count the displayed result, so a filter can show zero or one while the sidebar still shows 17. View pulses and Project counts continue to use their corresponding Profile facts. Today retains single membership for a Task that is both due and scheduled today.

Candidate 16 `1a4448eb` uses relative date labels in `apps/electron/src/presentation.ts` lines 8–56 and prepends `Due` in `renderer.tsx` lines 3558–3570. The fixture’s red labels are `Due Wed` and `Due Thu`. Its `dependency-presentation.ts` lines 232–252 count open blockers. In `renderer.tsx` lines 3614–3626 the blocker badge precedes `Unblocks`. Write the release checklist has both relationship attributes, a muted bold title and a dashed outline. Wide shows `Blocked · 1`.

Compact follows the header affordances in candidate `renderer.tsx` lines 2668–2834 and the 40px round Quick add in `shell.css` lines 5141–5145. Search sits beside the Filters icon. The navigation menu holds Projects, Order and the commands from Wide More. The ready row shows date, Project and Tags where present. Its title, check, Dependency outline and trailing keyboard Copy continue to carry their own signals. The rows follow the written 58px Electron rule.

The menu ID inherits the inverted menu item foreground. The packaged `@ui-sdk/core` `dist/web.css` lines 101–106 previously put the regular theme’s `--ui-muted` fill behind that text. The row menu now lets its actual composited item background show through the ID. Editor and trailing identity styles retain their own selectors. The new caller measures the ancestor chain and restores the old fill temporarily as a failing contrast control at rest and while Copy feedback is live.

### Default row order

Two protected stock reads on candidate 15 `d9a9ef9a` returned ascending public Task IDs from both `/profiles/work/tasks` and `/profiles/work/tasks?text=`. The P1 titles differed across fresh Stores because IDs are allocated independently. The second Store returned Fix, Renew, Prepare, Ship, while its separate Catalog returned Renew, Fix, Prepare, Ship. Candidate 15 `apps/electron/src/task-client.ts` lines 240–246 and 270–281 reads the Task-list routes. Its `task-search-results.ts` lines 45–58 and `model.ts` lines 5–10 retain response order within groups. Candidate 16 follows the same grouping rule with its own IDs. The stock Catalog sorts its own projection in `packages/domain/src/catalog.ts` lines 426–435. L2 stock receipt `1a0137016484cc52d19e56dd2c8ce7598d090cb892c3edcbe5435d7e42349669`, `.scratch/l2/r1-c15-order-routes.log` on `line/surfaces`, with cleanup `cd4540a20fbbd8ba8ddc5d12fbf32baf5eb18b76bb959ad23c91e7e15431fe1a`.

Only the unfiltered All tasks display at Priority order permutes each published priority group by public ID. Project, planning, searched, filtered and explicit-order results retain their published order. The caller compares each visible group with the actual public list from the same Store and reports the named order. Across Stores the boards match the named Tasks and their signals.

### Reviewed capture set

[Task list board](review-list.html) · [Planning shell board](review-shell.html) · [Capture and metric manifest](review-manifest.json)

Both ranges use product `acfdf8e7`. The 21:48:31–21:49:24 UTC−05 matrix verified all six review corrections and captured 48 frames. The initial Today caller stopped when the public view returned 13 memberships and the renderer showed 12 Tasks. The 21:53:50–21:54:02 follow-through verified the public overlap, compared exact rendered group and Task ID order with each Store’s public Catalog, and captured 12 more frames. Prepare launch notes appears in Due today once in all four appearances. Both outside censuses cleared 14310, 25 process groups, four listeners and four Store roots, with unchanged foreground and clean A.6 results.

The menu ID measured 14.57:1 in Light and 12.50:1 in Dark, at rest and with Copy feedback live. Restoring the old fill measured 1.12:1 and 1.28:1 respectively. Wide More measured 19.81:1 in Light and 18.98:1 in Dark. The board links both menu states for each appearance. The 46 Electron tests include the unfiltered display permutation and preservation of other query orders. Independent visual review determines acceptance.
