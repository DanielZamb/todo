# Task list, priority groups, and Task editor

Task list and editor let the user browse planning views (`All tasks`, `Today`, `Overdue`, `Scheduled`, `Inbox`) and Projects, copy visible Task IDs, edit fields with optimistic concurrency protection, and inspect or revert Task History.

## Sub-features

- `list-views` navigates planning views and sidebar Projects, showing domain groups (`P1..P4`, `Overdue`, `Due today`, `Scheduled today`) and group/footer counts.
- `task-id-copy` exposes visible Task IDs with quick copy on rows and in the editor menu.
- `editor-fields` edits Title, Description, Priority, Energy, Estimate, Project, Tags, and dates, saving at the opened view Version.
- `editor-conflict` catches HTTP 409 OCC conflicts, surfaces `Review conflict`, and resolves via field merge or `Discard changes`.
- `editor-history` opens Task History (`Created`, `Edited`, `Completed`, `Rejected`), checks local-time tooltips, and triggers `Revert`.

## How to get to it (user POV)

- Choose `All tasks`, `Today`, `Overdue`, `Scheduled`, `Inbox`, or a Project under `nav[aria-label="Projects"]` in the sidebar.
- Click `Open <Task title>` on a row in `.task-search-result` (or `Navigate tasks` in Compact mode).
- Click `Save changes`, open `Task actions` (`Copy Task id`, `Move to Profile…`, `Delete task…`, `Discard changes`), or select the `History` tab inside `region` `Edit task`.

## Driving it with verify-electron

Preconditions:

- Sandboxed Electron launched via `scripts/verify.ts` or `harness/scripts/electron/m7-1-track3/live.ts`, signed in to Profile `Default` on `All tasks`.
- At least one open Task exists in the Profile.

- **Navigate planning views and Projects.** Click button prefix `Today`, verify heading `Today` (or `Nothing planned for today`), click button prefix `All tasks`, verify `.task-group` headings (`P1`..`P4`) and `.task-list-total` footer count.
- **Open editor and inspect Task ID.** Click button `Open <Task title>`. `region` `Edit task` opens, `.task-id-record code` displays the full Task ID, and `.task-version` reads `Version 1`.
- **Edit and save fields.** Fill textbox `Title` with `"Edited title"`, fill textbox `Description` with `"Updated notes"`, click radio `P1`, click radio `Energy 4`, fill spinbutton `Estimate (minutes)` with `"45"`, and click button `Save changes`. `.task-version` advances to `Version 2` and the row updates in `.task-search-result`.
- **Exercise OCC conflict resolution.** Modify `Title` locally without saving, perform an external `PATCH` to the same Task on the scratch server, then click `Save changes`. `button` `Review conflict` appears; open it or choose `Task actions` -> `Discard changes` to reload the server's version cleanly.
- **Inspect and revert History.** Select tab `History`, verify relative timestamps (`Just now`) with non-empty `time[title]` tooltips and zero raw `committed`/`rejected` tokens, and click `Revert` on an accepted edit entry to verify Version increment and restored field value.

## Gotchas

- Never click `Save changes` twice without waiting for `.task-editor form[aria-busy]` to clear; edits send the view Version opened in the editor, not the live server Version.
- In Compact mode (`393×640`), selecting a Task hides the list pane behind the editor; click `Back to tasks` (`closeInspector`) to return to the list.
- Multiple Tasks with identical titles create ambiguous `Open <title>` accessible names; always seed distinct Task titles per test fixture.
