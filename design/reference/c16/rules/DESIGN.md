# Todo for Electron

Round 3 (2026-11-17) adopted shadcn preset `b4P8o4x1N`: the `base-rhea` style on Base UI, mauve neutrals, a green primary, Geist and Geist Mono, and inverted menus. It also re-planned every screen around three rules. A view shows at most seven things. An element holds at most three children. Spacing, not rules or boxes, states which things belong together.

Round 4 (2026-11-18) adds one more rule: the data means something, so each view draws it. A row's weight shows its Energy. A Series shows its rhythm. An import file shows its schema. An edit shows what it moves. A Project shows its load.

Round 5 (2026-11-18) settles color and distance. Green acts and selects. Purple, from the theme's chart palette, marks importance. Red marks danger only. Parts of one thing sit closer; separate things sit further apart.

## Locked designs

These screens are approved as they are. Change them only when the owner asks for that screen by name.

| Screen | Approved | Reference | Allowed change |
|---|---|---|---|
| Create Series and Series recurrence (desktop) | 2026-11-18 | [reference/series](reference/series) | In compact, the pattern cards take one full row each. |

The reference captures show the pattern cards with their glyphs, the rhythm panel with its sentence and counts, the 12-week grid, the month ribbons with skipped months, and the next five dates with their gaps.

## Foundations

[TOKENS.md](TOKENS.md) lists the Electron roles. `src/index.css` holds the preset colors and fonts. `src/shell.css` is the design layer and loads after `src/app.css`, which keeps legacy dialog layout. Components in `src/components/ui` carry the `base-rhea` classes with local changes: Field renders a `fieldset`, Label takes `htmlFor`, Toggle has a `segment` variant, disabled buttons keep muted text, DialogContent takes `overlayClassName` and PopoverContent takes `collisionPadding`. Geist ships with the app through `@fontsource-variable`, so no font is fetched at runtime.

Spacing has five named steps, and each one means something:

| Step | Size | Intent |
|---|---|---|
| `--bound` | 4px | Parts of one thing: a label and its value, a title and its metadata |
| `--near` | 8px | Siblings in one group: toolbar controls, menu rows |
| `--group` | 16px | A group's inner rhythm |
| `--apart` | 32px | Separate groups with a shared purpose: priority sections, editor property groups |
| `--region` | 48px | Separate regions: header, list, tabs, settings sections |

Hairlines remain only where a surface scrolls under another one: the detail footer and the line under the tabs. Sections are separated by distance alone. Things that answer one question share one surface, `--surface-sunk` on the page and `--surface-well` inside dialogs and panels.

Children of one parent sit closer than the parent sits to its siblings. A row's metadata items are 6px apart and the title is 2px above them; rows are 10px apart, so each row reads as one item without a fill.

**No accent stripe on the left edge of a card, row or button.** It is not a primitive here. A future use needs a stated meaning and must be the most important cue in its region.

### Color roles

| Role | Color | Use |
|---|---|---|
| Act and select | Green (`--primary`) | Commit buttons, selection, Energy, success |
| Importance | Purple (`--important`, from `--chart-2` to `--chart-4`) | P1, due today, the importance ring, the longest Dependency chain, "Most overdue" in Profiles and Projects, quick-add date and priority tokens |
| Danger | Red (`--destructive`) | Overdue, delete, errors, rejected imports and edits |
| Caution | Amber (`--warning`) | P2, blocked, unsaved changes, skipped months, unknown import fields |

Menus use the inverted surface from the preset. Keyboard focus keeps the solid 2px ring with a 2px offset.

## Signals

The same encodings appear everywhere a Task is drawn, including the import preview:

| Signal | Encoding |
|---|---|
| Energy | The title weight grows with Energy 1 to 5, and a five-bar meter sits in the metadata. No fill. |
| Importance | An inset 1.5px ring: purple for P1, red for overdue. Due today is purple text, overdue is red text. P1 and P2 tint the check circle and the P pill. |
| Blocked | A dashed outline and a muted title. |
| Unblocks | A bold title and an inverted `Unblocks N` chip. |
| Closed | A struck, muted title and no fill. |

Search adds a spotlight of three cards above the results: the closest due, the most Energy and the Task that unblocks the most. This is presentation of the matcher's results, not a ranking. ADR-0014 owns matching.

## What is a modal

Only a decision that blocks work, or a flow with its own steps, gets a modal Dialog: Delete and Restore confirmations, Move and Copy to Profile, the transfer conflict, Import, Series, Profiles and Projects, and the Dependency dialogs. Everything else stays in place:

- **Conflict resolution** is a full view that replaces the list and the detail panel.
- **Edit Tasks** turns the list into a selection and opens a panel in place of the detail panel. Compact keeps a floating bar.
- **Filters** is a non-modal popover anchored to its button. It keeps the `Filter tasks` dialog role and the Apply, Cancel and Clear all contract.
- **History** and **Dependencies** are tabs in the detail panel. Compact opens them as drill-in views.
- **Settings** is a view in the main pane.
- **Quick add** is one line under the search field.
- **The Dependency graph** is a full-window stage.

## Screen recipes

### Shell

Three regions: sidebar, task pane and an optional detail panel. The sidebar holds the Profile switcher, Planning views, Projects and Settings, 32px apart. The Profile switcher's menu holds the Profiles, Profiles and Projects, and Delete.

### Task pane

Five things: header, toolbar, status line, list and footer. The header has an eyebrow date, the view title, and Overdue and Today counts as pulses. Its actions are Compact mode, More (Edit Tasks… and Import…) and Quick add. The toolbar holds Search, Filters with a count, and Order. Rows are 58px with two lines and carry the signals above.

A row shows at most five metadata items, and an item much wider than the others counts as more than one. The order is priority, Energy with the estimate, one date (due, else scheduled as a short time), Project, then one of Blocked, Unblocks or the Tags.

When the Task editor or Edit Tasks is open, the sidebar steps aside so the list and the editor share the window. A button at the top left brings it back.

### Filters

A command center that starts as one field. Open, Closed and All sit beside it and always show. Typing suggests matching filter values: `p1`, `heavy`, `blocked`, `@launch`, `#ops`, `fri`, `sch:fri`, `s:open`. Enter adds the highlighted one, or every word at once when several are typed. Backspace on an empty field removes the last filter. Active filters show as removable chips.

Show all filters opens one line per filter: the name and what it means on the left, its values drawn on the right. The order is Priority, Energy, Dependencies, Project and Due. Priority values carry their meaning ("Do first"), Energy values a meter and a word, Blocked a dashed outline, and Projects a bar for their open Tasks. More filters holds Tag, Scheduled, every Status, Estimate, Attachment and Id.

In compact, Filters fills the window with the field, the status switch and every filter as a full row of large buttons.

The typed words are matched against these labels in the client. A shared filter grammar in the domain package, with the same words in the CLI, is pending; see Pending work.

### Quick add

One line is all you need. Tokens such as `tomorrow`, `p1`, `#tag` and `@"Project"` are highlighted as you type, using the domain's `quickAddSpans`. Word spacing on both the input and its highlight layer opens a gutter between tokens without changing the text. Suggestions complete Tags and Projects. Hints under the line show what each token kind does.

Depends on is an icon button at the right of the line, with a tooltip and a count. The footer shows the destination Profile, Add and edit (⌘↵) and Add task (↵).

### Detail panel

A 420px column: heading, lead, When, Details, Effort, tabs and footer. The title is a headline. Priority and Energy are segmented pickers: P1 fills purple, P2 amber, and Energy fills up to the chosen step. The footer shows a dirty or saved state and Save changes. Cmd+S saves.

The History tab has an arrow that opens the History view: the Task's whole record with counts for changes, rejections and Version, and each entry on its own card. The Dependencies tab's arrow opens the Dependency graph.

### Conflict

A fork from the base Version to the two edits, then three numbered steps: what changed, choose, and the result. Differing words are highlighted on both sides.

### Series

Pattern cards on the left, each with a glyph. Daily and weekly rules draw a week of slots. Monthly rules draw a small month. The rhythm is on the right and comes from the real Occurrences in the domain's RFC 5545 engine:

- Daily and weekly rules show 12 weeks as a grid, weekday rows by week columns. The count reads per week.
- Monthly rules show one ribbon per month for 12 months. Months the rule skips, such as the 31st in a 30-day month, are hatched and counted.
- The next five dates show the gap between them.

### Import

Choosing a file shows what it holds before the server sees it. The schema lists each field, what it becomes, how many items fill it and an example. Fields that are not Task fields are marked. The first 20 items are drawn as Task rows with the list's signals. Items that will be rejected are dashed, with the reason. The check uses the same strict decode as the server. The server preview then adds an outcome bar and colored outcome rows.

### Edit Tasks

The panel has two steps. **The change** picks a field from a 3×3 grid and gives that field its own picker:

| Field | Picker |
|---|---|
| Priority, Energy | One button per value; Energy buttons carry a meter |
| Project | One button per Project and No Project, a scrolling list when there are many, and a field for a new name |
| Tags | A checklist of Tags and a field for a new one; the result replaces each Task's Tags |
| Due | Today, Tomorrow, Friday, Next Monday, In two weeks and No date, each with its date, plus a date field |
| Scheduled, Description | A date field and a text area |
| Estimate | Chips from 15m to 4h and None, plus hour and minute wheels |
| Title | Only the title field |

**Form** shows every field at once with room between them; each field you touch joins one change, and Keep as is removes it. **What it touches** splits the selection into Tasks that will change and Tasks already set, and lists each Task with its before and after values. Preview and Apply add an outcome sentence, a bar for ready, conflicts and errors, and a status on each row. After Apply the before values stay visible and the primary action becomes Done.

In compact, selecting stays in the list with a bar that counts and moves on. Edit opens a full view that asks "What do you want to change?" with the fields in two columns; once one is chosen, the fields shrink into a row of tabs at the top.

### Profiles and Projects

Each Profile reads its open Tasks and draws every Project as load. Callouts name the heaviest Project, the most tangled, the least tangled and the most overdue (purple). Each row has three aligned metrics, each a number, a gap and a bar: open Tasks, Energy with Energy per Task, and P1 count with the P1 to P4 mix. Then chips for Dependency links, blocked Tasks and overdue Tasks. Rows are sorted by Energy. If a Profile's Tasks cannot be read, the row falls back to Project names.

### Dependency graph

The graph fills the window and opens on the Task's neighbours; Show the whole graph adds every connected Task. Nodes carry a priority dot, an Energy meter, a dashed outline when blocked and struck text when closed. The longest chain of open Tasks through the Task, weighted by Energy, is drawn in purple. A click previews a node in the panel; double-click or Enter opens it; right-click edits its Dependencies. The header chips use icons: a lock or check for the state, an hourglass for what it waits on, an unlock for what it frees, and an Energy meter.

The panel reads in order of meaning: the selected Task with Open Task, Show its Dependencies and Edit Dependencies; the longest chain; what you can do now; Depends on and Blocks with their menus; graph details. See the 2026-11-18 amendment to ADR-0017.

### Compact

A 393px column with four things: the navigation menu (views, Profiles, Order and actions), Quick add, Search with Filters, and the list. The list shows three rows at a time and snaps as it scrolls.

The Task editor asks "What do you want to change?" with the fields in two columns, each showing its current value. Choosing one shows that field alone, with the others as a row of tabs at the top. Attachments, Dependencies and History stay drill-in views. A group of five or more choices gives each one a full row, as in the Series pattern cards.

## Pending work

- **Filter grammar.** The typed filter words should come from one parser in `packages/domain`, shared with the CLI under ADR-0009. Proposed words: `p1`–`p4`; `e1`–`e5`, `e>=3`, `light`, `heavy`; `ready`, `blocked`; `@project` and `@"Project name"`; `#tag`; `today`, `tomorrow`, weekday names and `due:fri` for Due; `sch:fri` for Scheduled; `s:open`, `s:closed`, `s:done`; `est<30`. The client matches labels today and needs the parser to accept comparisons.
- **SwiftUI graph.** The macOS client can opt in to node signals, the highlighted chain and preview on click through the additive graph host fields.

## States and evidence

[STATES.md](STATES.md) defines the state matrix. `apps/electron/scripts/design-preview-serve.ts` seeds a scratch database, runs the compiled server and rebuilds the production renderer on change. `design-preview-capture.ts` drives that renderer in headless Chromium and writes named screenshots in both appearances and layouts. Import scenes use `apps/electron/test/fixtures/design-import-sample.json`. Captures stay local.

## Scope and gates

These rounds change the Electron client, plus the shared graph host in `apps/electron/graph-browser` (additive, with an updated lock). The macOS client still uses the D01 forest tokens from `design/macos`. Verification drivers that assert the old geometry or surfaces need updating. That includes 42px rows, Settings, History and Filters as modal dialogs, header buttons that are now menu items, the `#priority` and `#energy` selects, the recurrence preset select, Edit Tasks as a dialog or a compact bar with a Shared field select, filter chips that now sit behind Show all filters, a graph node click that now previews instead of opening, a hidden sidebar while editing, and dialog background colors.
