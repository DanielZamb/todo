# Search, filters, and Quick add

Search, filters, and Quick add let the user find Tasks across titles, descriptions, and ID prefixes, apply typed filter words or dialog controls, and parse natural Quick add lines into structured Tasks.

## Sub-features

- `search-query` focuses search (`Cmd+K` / `.task-search [aria-label="Search tasks"]`), highlights matches, and clears via `Clear search` or `Escape`.
- `filter-popover` opens `Filter tasks`, toggles `Show all filters` / `More filters`, commits typed filter words (`p1`, `blocked`, `#tag`, `@project`), and clears via `Clear filters`.
- `quick-add-parse` opens Quick add (`Quick add` button or `Cmd+Shift+N`), parses typed attributes into `Parsed task preview`, and retains unsaved drafts when toggled closed.
- `quick-add-submit` creates via `Add task` or opens immediately in the editor via `Add and edit`.

## How to get to it (user POV)

- Click `Search tasks` (`.task-search`) or press `Cmd+K` (`Ctrl+K` outside macOS) while focus is outside dialogs.
- Click the `Filters` button to open `dialog` `Filter tasks`.
- Click `Quick add` in the workspace header to toggle `section[aria-label="Quick add"]`.

## Driving it with verify-electron

Preconditions:

- Signed in to `All tasks` with Tasks spanning distinct Projects, Tags, and Blocked/Ready states.

- **Filter popover and typed word chips.** Click button prefix `Filters`, wait for `dialog` `Filter tasks`, click `Show all filters`, pick a Project/Tag/`Blocked` or enter `"p1"` into `combobox` `Type a filter`, and click `Apply filters`. Verify non-matching rows vanish and `.task-list-total` updates; click `Clear filters` to restore all rows.
- **Inbox status note.** Navigate to `Inbox`, open `Filters`, verify `.filter-note` reads `"Planning views show open Tasks only."`, then click `Cancel`.
- **Keyboard search and clear.** On `All tasks`, dispatch `Cmd+K`, verify `document.activeElement` has `aria-label="Search tasks"`, enter a matching substring, assert matching Task row stays visible while others hide, then click `Clear search` (index `0`) or press `Escape` to restore.
- **Quick add draft retention and creation.** Click `Quick add`, fill `Title` with `"Launch check p1 #smoke @Alpha"`, toggle `Quick add` closed and reopen it to verify draft retention, verify `region` `Parsed task preview` shows parsed chips, then click `Add task` and assert `Open Launch check` appears in `.task-search-result` and via server `GET /profiles/<id>/tasks`.

## Gotchas

- Zero-match search renders both the toolbar clear button and an empty-state `Clear search` CTA; target index `0` or scope to `.task-search`.
- `Task search` keeps the active view's ordering and debounces/supersedes stale async query publications; wait on DOM/AX target rows instead of fixed sleeps.
- When `Escape` closes the `Depends on` picker inside Quick add, Quick add itself remains open with its draft intact.
