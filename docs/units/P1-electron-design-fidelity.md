# P1 Electron design fidelity capture

Task `c9b2fe44-9cd4-47d3-948e-26c1303783b0`. This report covers the
capture. L2 owns the boards, checklist decisions, final index and offer.

[Fixture and reproduction](../../design/audits/c16/README.md) ·
[Capture manifest](../../design/audits/c16/capture-manifest.json) ·
[Candidate reference frames](../../design/reference/c16/) ·
[Rewrite frames](../../design/audits/c16/rewrite/) ·
[Held Recurrence frames](../../design/audits/c16/held-recurrence/).

## Source behind the observations

Candidate paths below refer to the pinned candidate 16 commit
`1a4448eb9838989ac479eebe89021cf29548bdf0`. The rewrite paths refer to
the audited baseline `166e900ae7624f2c4c62d16f265e3cf2f9588323`.

| State | Public UI measurement or observation | Source |
| --- | --- | --- |
| Wide list and selection | Candidate uses 58 px rows with 10 px within-group gutters. The text-bearing `.task-title` weight varies across Energy and rises further for the Task that unblocks two Tasks. Rewrite uses 60 px rows and the same 10 px within-group gutter. Its text-bearing `.task-open span` reads 650 throughout the fixture and the outer h3 reads 400. The selected rewrite row has an inset left stroke. | Candidate `apps/electron/src/shell.css:476`, `:495`, `:503`, `:592`, `:602`, `:605` and `renderer.tsx:3416`. Rewrite [task list CSS](../../apps/electron/src/tasks/task-list.css#L16) and [Task row rendering](../../apps/electron/src/tasks/task-list.tsx#L43). |
| Editor and Details | Candidate Wide shows schedule, segmented Priority/Energy and tabs in the editor. Rewrite shows the title and description fields, then descriptor-driven Details. Candidate Compact asks which field to change. Rewrite Compact starts with Title and Description tabs; the details continue below the initial viewport. | Candidate `renderer.tsx:4079`, `:4180`, `:4425`, `:4562`. Rewrite [editor](../../apps/electron/src/tasks/task-editor.tsx#L281) and [Details](../../apps/electron/src/tasks/task-details.tsx#L7). |
| Sign-in and Profile menu | The sign-in frames show the candidate mark and Work menu actions. The rewrite form presents the reveal switch and Access Token option. | Candidate `renderer.tsx:2086` and `:2475`. Rewrite [sign-in](../../apps/electron/src/session/access.tsx#L54) and [Profile controls](../../apps/electron/src/shell/navigation.tsx#L117). |
| Search | For the same query and two Task matches, candidate draws its Spotlight and regular matches. Rewrite has matching title highlights in the result list. The empty query result differs in the two frames. | Candidate `renderer.tsx:3150` and `task-spotlight.tsx`. Rewrite [result area](../../apps/electron/src/search/task-search.tsx#L309) and [match text](../../apps/electron/src/tasks/task-list.tsx#L54). |
| History and Dependencies | Candidate Wide History has a tab and an arrow to whole History. Its Dependencies tab has a graph arrow. Compact has separate drills. Rewrite has the direct Wide History entry and Compact drill, with no Dependencies control at the matching point. | Candidate DESIGN.md lines 71 and 110, and `renderer.tsx:4489`, `:4562` and `:4594`. Rewrite [History entry](../../apps/electron/src/tasks/history-view.tsx#L12) and [editor mounting](../../apps/electron/src/tasks/workspace.tsx#L190). |
| Recurrence | Candidate live weekly modal shows the pattern cards, the 12-week grid and next dates. Changing the unsaved preview to the 31st shows the month ribbons with skipped months. The held rewrite dialog shows the weekly label, start date and literal RFC rule in a read-only view. | Candidate `recurrence-dialog.tsx:96`, `:245`, `recurrence-rhythm.tsx:116`, `:295`, and the locked originals. Held `apps/electron/src/tasks/series-recurrence.tsx:68` and `:88` at `56722c31`. |

## Evidence excluded from published comparisons

- The initial rewrite Compact Dark caller reached a dark signed-in
  shell and a light sign-in. Its old witness read the wrong CSS
  mechanism and its History locator failed. The corrected batch uses
  the actual `data-appearance` value and the Compact drill label.
- The first candidate Compact caller expected the Wide heading. The
  next caller captured the ordinary Compact Light path through both
  drills, then stayed on the list after the off-viewport Series entry
  click. The subsequent keyboard caller identified the real Task button
  in AX and did not prove navigation to the editor. These native
  receipts remain separate.
- Corrected Recurrence archive `56195` and actual run `55437` keep
  their original identities in the held branch's
  `docs/units/M5-4-electron.md`. The published held section uses this audit's
  fresh matched fixture.

## Native intervals

Times are UTC−05 on November 21, 2026. The private packet names below are
relative to `.scratch/evidence/P1-electron-design-fidelity/`. Their
supervisor receipts give start/end HID data, foreground process identity,
controls, A.6 attribution, process group counts and ephemeral listeners.

| Packet | Interval | Supervisor exit | Outside census |
| --- | --- | ---: | --- |
| `initial-rewrite` | 20:00:57–20:01:15 | 1 | 13 groups empty, 2 listeners closed, 2 roots gone |
| `initial-candidate` | 20:03:59–20:04:08 | 0 | 7 groups empty, 1 listener closed, 1 root gone |
| `rewrite-ready` | 20:05:03–20:05:29 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `candidate-ready` | 20:11:18–20:11:41 | 1 | 19 groups empty, 3 listeners closed, 3 roots gone |
| `candidate-compact` | 20:12:57–20:13:06 | 1 | 7 groups empty, 1 listener closed, 1 root gone |
| `candidate-split` | 20:15:18–20:15:42 | 1 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `held-ready` | 20:17:28–20:17:40 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `candidate-hit-test` | 20:23:40–20:24:00 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `rewrite-conflict` | 20:24:32–20:24:45 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `candidate-conflict` | 20:25:19–20:25:32 | 1 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `candidate-conflict-retry` | 20:27:21–20:27:25 | 0 | 7 groups empty, 1 listener closed, 1 root gone |

All listed intervals ended with the same foreground app identity they
started with, the reserved listener absent, and zero A.6 matches,
exclusions or voids. The nonzero exits shown here are capture-caller
failures. A completed setup and a clear census do not qualify failed
frames for publication.

## State inventory

The published matrix has 162 fresh PNGs and five pinned originals.
Both candidate and rewrite have Wide Light, Wide Dark, Compact Light
and Compact Dark in each of the nine scoped screens. The Recurrence
baseline on the rewrite is an actual editor entry with a gap label.
The eight fresh held frames have their own build identity.

| Screen | Captured states | Additional reachable states or coverage gap |
| --- | --- | --- |
| List | All tasks ready and Task selected in each appearance. The Compact selection switches to the editor. | Today, Overdue, Scheduled and Inbox are visible navigation choices on both. Their public membership is verified, and their counts are visible on Wide. Dedicated rendered planning frames and the Personal empty Profile frame are outside this packet. Candidate exposes a connection-status footer and a Retry action when a list read fails. Rewrite exposes connection status and an unavailable view. |
| Editor | Ready, unsaved draft, and the preserved draft after a competing Version 3 write. | Candidate's Compact ready state is the field chooser. The rewrite starts with the Title tab. Both have pending or read-only controls in source. This packet does not time or capture an in-flight save or transport outage. |
| Details | Wide and Compact editor entry. | The Compact Details extend below the initial viewport. Candidate is shown as the field chooser and the separate History and Dependencies drills. Rewrite shows the descriptor groups below the editor form. |
| Conflict | Opening refusal and resolved state on both. Candidate additionally shows the chosen title before Save resolution. | C16's fork and choices are a full view. Rewrite's Current Task block is inline with the local draft and provides Resubmit changes. Public reads confirm the draft title at Version 4 and one rejected History entry in all eight independent Stores. |
| Sign-in | Signed-out form with empty credential fields. | Candidate handles sign-in request errors through `request` in `renderer.tsx:644` and its form alert at `:2128`. Rewrite exposes the form alert in `apps/electron/src/session/access.tsx:69` and an unavailable access view in `App.tsx:103`. The transient start, invalid-credential and connection-error visuals were not captured. |
| Profile menu | Profile control in Wide and the navigation menu in Compact. | The Compact menus can scroll. The first viewport can place the Profile group or later actions below its fold. An empty Personal Profile was verified through public readback. |
| Search | Ready matches for `release` and no matches for the same excluded string in both. | Candidate's error/retry is in `renderer.tsx:3068`. Rewrite exposes `Searching Tasks…`, an alert, retained results and Retry search in `task-search.tsx:309`. No forced search failure or loading frame is claimed. |
| History | Candidate Wide tab and full view, Compact drill-in. Rewrite Wide entry and full view, Compact entry and drill-in. | The matching Task has four committed History entries before Conflict. The loaded entries are visible. Rewrite implements loading, failure and empty messages in `history-view.tsx:122`; no such transient frame is claimed. |
| Dependencies | Candidate Wide tab and Compact drill-in. Rewrite shows the actual matching editor entry with the control absent. | Candidate's arrow to the graph is visible from its Dependencies view. The graph was outside the requested entry capture. |
| Recurrence | Candidate live weekly Series and unsaved pattern variants, plus Compact scrolled weekly and monthly rhythm. Both themes and layouts. Rewrite baseline entry-gap and the separate held read-only dialog in all four appearances. | Complete Wide rhythm and the scrolled Compact bottom portions are retained as distinct states. Locked originals are Create Series captures from the pinned design commit. The held app exposes the human pattern and literal RFC value without the locked pattern chooser, grid, ribbons or next five. |

## Proof and scope

- **Looks right in a capture.** The manifest records what each target
  actually rendered, its geometry and appearance. The checklist
  scoring and design judgments belong to L2.
- **Logic passes for the audit witnesses.** Public fixture equality
  holds across the published sides, including the same date, Task
  fields, Projects, Dependencies and planning groups. Conflict outcome
  reads and capture integrity assertions completed. This is evidence
  for the audit, with no Oracle credit assigned.
- **Used for real.** Owner hands-on proof is open. All published
  receipts come from controlled native sessions on private Stores.

No product source, dependencies, domain files, Spans, Budget rows or
CLI friction entries changed.

## Round 2: Details and editor hierarchy

Task `c9b2fe44-9cd4-47d3-948e-26c1303783b0`, branch `surfaces/p1-c16-details-editor`.
Base is the round 1 merge `e41519c9` (tree `f96fb519`). The captured product is
`da4dc258` (tree `b0fdacdf`). The branch head `d7f8f225` only adds caller
commits under `design/`, which are not part of the build.

[Boards](../../design/audits/c16/round-2/index.html) ·
[Manifest](../../design/audits/c16/round-2/manifest.json) ·
[Frames](../../design/audits/c16/round-2/frames/) ·
[Capture tooling](../../design/audits/c16/round-2/README.md).

### What changed

- **Wide editor.** The headline and its context come first. When, Details and
  Effort are drawn from the ADR-0016 descriptors with the `--apart` rhythm,
  candidate 16's weights and spacing, Priority and Energy as segmented pickers,
  and a pinned footer that says Saved · Version N, Unsaved changes · ⌘S,
  Saving… or Read only while offline. The Task id is c16's own record at the
  end of the scroll: muted 11px id and a 28px icon-only Copy.
- **Compact.** It asks “What do you want to change?” in two columns, each option
  showing its current value. A choice shows that field alone with a field
  toolbar and Back, and keeps its name in the field well (a drilled Priority
  shows “Priority” beside its picker, as c16's drilled row keeps its label,
  shell.css:5285–5291; the active toolbar pill is inverted as in c16,
  shell.css:4796–4799). The draft, the drill and the opener live in one reducer
  (`task-editor-state.ts`); every field stays mounted, so a resize keeps the
  draft and the drill.
- **Writes.** Priority and Energy edit the draft and write through `editTask`
  at the draft base's Version, or the Conflict's. Pressing the checked Energy
  step again writes `energy: null` (candidate 16 renderer.tsx:4440).
- **Closing never drops a draft silently.** ✕, Back and Escape park it per
  Task, as c16's ✕ does (renderer.tsx:318–326). **Discard changes** in the
  Task actions menu, drawn in the menu's danger colour, is the only explicit
  drop (`closeRequest`).
- **Escape belongs to an open menu first** (`escapeAction`): an open Task
  actions menu closes, and only a closed one lets Escape leave a drilled
  Compact field or close the editor. See finding 1.
- **Task id.** One record at the end of the Wide editor and at the end of the
  Compact overview, none in a drilled field, and Copy also in the Task actions
  menu. Row Copy has one live region and one visible confirmation, whether the
  menu is open or closed.
- **Reviewer fixes.** No History row under a drilled Compact field; the Compact
  `⋯` sits at the right edge; Recurrence reads “Once” and an empty Attachments
  reads “None” at the left edge.
- **Profiler.** `packages/profiler` gained I08 `openField` and `fieldBack`
  (commit `6f632b58`, profiler only, granted by the L3).

### Native intervals

All times are UTC−05, with the protected supervisor (scratch Store, in-memory
credentials, A.6 log watch armed before setup and drained after, HID idle and
foreground checked, one non-showing Electron) under the L2's 14310 lease, and
`lsof` on 14310 empty before and after every one. Every interval ended with
supervisor groups remaining 0 and the foreground app unchanged.

| Interval | Time | Build | Result |
| --- | --- | --- | --- |
| A | Nov 21 23:27:59–23:28:13 | After `2bf3f64`, Wide Light | exit 0, smoke, superseded |
| B | 23:29:38–23:30:04 | After `2bf3f64`, Wide Dark, Compact Light | Compact Light exit 1: **found** focus loss after Save, fixed |
| C' | 23:31:47–23:32:40 | Before, four | all four exit 1 on my caller's last step; not published |
| F1 | 23:39:44–23:40:27 | After `15c472b`, four | exit 0, superseded |
| F2 | 23:41:01–23:41:39 | Before `e41519c9`, four | exit 0, superseded |
| F3 | 23:42:24–23:42:25 | `task-details-stock` probe | exit 1, stale pin, see Skips |
| F1' | 23:47:14–23:47:56 | After `3344fa9f`, four | exit 0, superseded |
| G1 | Nov 22 00:06:56–00:07:47 | After `756c73bb` | wide exit 0; both Compact exit 1 on the new Escape-in-menu step; not published |
| H1 | 00:14:14–00:14:59 | After `756c73bb`, caller narrowed to the editor's own menu | three exit 0, **compact-light exit 1: product finding** (finding 1); not published |
| K1 | 00:25:33–00:26:17 | After `da4dc258`, four | exit 0, **published** (32 frames) |
| K2 | 00:26:17–00:26:55 | Before `e41519c9`, four | exit 0, **published** (28 frames) |

A.6 matchCount was 0 and voidCount 0 in every interval but H1, which had 3
matches, all three launchservices cache lines from the macOS system process
`Keychain Circle Notification` (pid 8492, parent 1, outside every process group
of the run), excluded by the supervisor's own rule: no notification, verdict
clean, void 0. The L2 ruled it valid and the permanent third signature per RW-3.
Before H1 the harness saw a `node` listener on 14310 for about six seconds (it
was the M5-6 worker's harness suite); I did not start or touch it, and launched
only after a fresh empty `lsof`.

The Before frames come from a rebuild of `e41519c9`, byte-identical to the
earlier before-dist (`diff -rq` empty). Every frozen hash (dist, server, CLI,
Engine, runtime, Driver, supervisor, seed, fixture, caller) is in the local
freeze receipts (`freeze7`) and was re-hashed before each launch. The frozen
After dist differs from the previous freeze only in its hashed assets, and its
stylesheet gained one unused utility, `.table{display:table}`: Tailwind's source
scan took `const table = [` from a test as a class candidate. No element uses a
`table` class, so nothing renders differently; it is left as is.

### Proof levels

- **Looks right in a capture.** 32 After and 28 Before frames, all from the K
  intervals. I viewed 9 of the 60 individually: After Wide Light record,
  Wide Dark record, Wide Light saved, Compact Dark rest, Compact Light dirty
  (the drill), Compact Light Back, Compact Light picker, Compact Dark Copy open;
  and Before Wide Light rest. The other 51 are the same state in another
  appearance or side and were not individually viewed; they are covered by the
  assertions below and the recorded geometry. The L2 and the UI reviewer score
  the boards.
- **Logic passes.** `pnpm check` rc 0 on `d7f8f225` (963 passed, 169 skipped,
  0 failed; apps/electron 113 tests), 63 mutants, and the Round 2 caller's
  assertions in the real app, four appearances, both sides.
- **Used for real.** Not shown. Only the owner or a hands-on pass shows it.

### Asserted in the real app (K1, all four appearances)

Opening focuses the editor region, not the title. The header draws “Version 2”.
There is no External id row and no Cancel button. When reads “November 22” and
“November 22 at 10:00 AM”. Save at rest has the foreground colour with
`aria-disabled`. Energy writes at Versions 3, 4, 5 read back through the public
API as 2, none, 4. One Priority press, one Energy set and one Energy clear each
make exactly one Interaction. Copy: one live region, one visible confirmation,
the full UUID in the open menu, one announcement across open and close, focus
back on the trigger. Compact: nine 64 px cards, the Version in the menu, Back
focus on the last field visited, no History row in a drill, `⋯` 18 px from the
bar's right edge (asserted ≤ 24), and in the Wide appearances a real-window
resize that kept the draft and the drill. Recurrence reads “Once”, an empty
Attachments reads “None” at the left edge (0 px), and the Compact overview holds
one Task id record, below the last option; these values are in the manifest's
`editor-rest-checks` receipts and on the rest and overview boards. New in this round's last two builds:

- **Record (Wide, both themes).** Id text 11px in the muted foreground, Copy
  28 × 28 and icon only, name `Copy Task id <id>`, title “Copy Task id”, 40px
  above the record. Compact draws it once at the end of the overview, none in a
  drill.
- **Close paths.** Escape and the back button both reopen to “Unsaved changes ·
  ⌘S” with the draft title. Discard changes in the menu reopens to “Saved ·
  Version 2” with the saved title, in the danger colour `--menu-danger`.
- **Escape in the open menu, three ways, four appearances (12 of 12).**
  `immediate` (the moment the trigger reports the menu open) and `trigger`
  (focus put back on the trigger while the menu is open) both hit the window
  where focus is not yet in the menu, in Wide and Compact; `focused` is after
  focus reached the menu. One Escape closed the menu (trigger `aria-expanded`
  true → false, no menu left), the view was the same before and after (`wide`
  → `wide`, `field` → `field`), the editor stayed open and focus returned to the
  trigger.
- **Copy Task id from the menu.** One live region, “Task id copied” drawn in the
  menu item, none inside the menu.

### Meaningful-ui checklist

M = meets, P = partial, G = gap, – = not applicable. Questions: 1 one question
from real data; 2 at most seven things and 3–5 children; 3 closer children,
gutters not fills; 4 colour roles and dark checked; 5 no stripes or unexplained
decoration; 6 modals only for decisions; 7 inputs match the field and impact is
shown; 8 Compact: four parents, full-row choices, question first; 9 locked
screens untouched, captured in light, dark and Compact.

| State | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Editor at rest | M | P | M | M | M | M | P | – | M |
| Task id record | M | M | M | M | M | M | – | – | M |
| Focused field | M | P | M | M | M | M | P | – | M |
| Dirty | M | P | M | M | M | M | P | – | M |
| Saved | M | P | M | M | M | M | P | – | M |
| Details, active picker | M | P | M | M | M | M | M | – | M |
| Compact overview | M | P | M | M | M | M | P | P | M |
| Compact single-field drill | M | M | M | M | M | M | P | P | M |
| Copy, menu open | M | M | M | M | M | M | – | – | M |
| Copy, menu closed | M | M | M | M | M | M | – | – | M |

Why the partials: **2** the Wide editor has about twelve regions in one scroll
(header controls, lead, four groups, id, footer), as candidate 16's does, and
the Compact overview has nine options. **7** Dates, Recurrence, Project, Tags,
Estimate, External id and Attachments are read only (approved gap, below);
Priority and Energy are one button per value. **8** the nine options use
DESIGN.md's two-column editor rule rather than a full row each, and the Compact
bar lacks the Search parent (known gap). Red is not used in the editor except
Discard changes in the menu; amber marks P2 and the unsaved dot, purple P1.
Colour and contrast were measured natively only for the Copy states, Save and
the primary text. The Discard changes colour was asserted equal to
`--menu-danger` natively; its contrast is computed from the token values on the
menu's inverted surface (`--foreground` as the background): 6.85:1 in Light
(oklch 0.704 on oklch 0.145) and 6.93:1 in Dark (oklch 0.48 on oklch 0.985),
both above 4.5:1. I first suspected the two token values were swapped; the menu
is an inverted surface, so they are right.

### Findings, ranked by impact

1. **Escape did not belong to an open menu** (found by the K-series caller's
   Escape step; the L2 ruled it a real product defect). The editor's Escape
   shortcut also hears the key while focus is still on the Task actions
   trigger, before the open menu has taken focus. There it ran `leaveField` in a
   drilled Compact field, or closed the editor in Wide, and the menu stayed
   open. G1 first looked like my page-wide `[role="menu"]` query matching a stray
   menu; the H1 snapshot showed the editor's own menu is not portaled
   (parent `header.task-editor-heading`) and that in compact-light focus was
   still on the trigger when Escape arrived, so the drill went to Overview
   and the menu stayed open. Fixed in `da4dc258` by `escapeAction`, tested with
   a six-row table and four mutants, and proved natively by the three Escape
   variants (12 of 12 pass, the window hit in all four appearances). The wiring
   (that the shortcut calls what `escapeAction` names) is proved only natively:
   the repository has no keyboard in a server-render test.
2. **Focus dropped to the page after Save** (found by the Compact Light caller
   in interval B, fixed). Save disabled itself when clean, so the focused
   button left the tab order and Escape did nothing from the footer. Save is
   now `aria-disabled` and refuses the press (tested); Escape and ⌘S hold
   anywhere in the editor.
3. **Reviewer findings, answered.** *F1* a History row showed under a drilled
   Compact field (its hide rule lost on specificity to `history-view.css`):
   fixed in `78718da5`, asserted natively (0 visible rows, both Compact
   appearances). *F2* the Task id once, at the end of the Compact overview, in
   c16's muted record, none in a drill, Copy also in the menu: done; c16 itself
   hides the record in the overview (`form[data-asking] .editor-record`,
   shell.css:4700–4705) and does not render it in a drill (renderer.tsx:4652),
   so this is a deviation under the owner rule that a Task's id with quick copy
   is shown wherever a Task is. *F3* the Compact `⋯` at the right edge: asserted
   (≤ 24px). *Q1* Escape and ✕ never silently drop a draft and Discard changes
   is the only explicit drop, in the danger colour: asserted (`closeRequest`,
   two close paths and Discard, per appearance). *Q2* the Wide record frame
   measured against c16 (shell.css:1538–1557): the [record
   board](../../design/audits/c16/round-2/record.html) tabulates margin 40px,
   11px muted id, 28 × 28 icon-only Copy; the 4px gap is by `--bound` and was
   not measured natively. *Low items:* Recurrence “Once”, empty Attachments
   “None” at the left edge, and the drill keeps the field name in its well (cites
   in What changed).
4. **Known gap: the Compact bar's Search field.** (Closed in M9, `2911e321`: the field keeps its state in `TaskSearch` and is
   drawn into the editor's bar through a portal, `apps/electron/src/search/search-slot.ts`.) Candidate 16 puts it in the
   Compact editor bar (renderer.tsx:3913, field 2135–2163). Its handler only
   sets the shared query and debounces a list refresh (865–875), and the list
   pane is hidden while editing (shell.css:5090, 5231–5235), so nothing visible
   happens until Back. Mirroring it needs TaskSearch's token-input value,
   controller and chip-edit state lifted out of the list slot
   (`apps/electron/src/search/task-search.tsx:105–108`, a 379-line component).
   Out of scope for a design-fidelity round.
5. **Approved gap: read-only fields.** No renderer write path yet. Each would
   write through these contract fields, to be done in M5-7 or M7-2: Dates
   `due_at` and `scheduled_at` (`TaskPatch`, `packages/domain/src/task-input/task.ts`
   line 25), Project `project_id` and `project_name`, Tags `tags` and
   `tag_names`, Estimate `estimate_min`, External id `external_id` (all
   `TaskPatch`), Recurrence the `setRecurrence` endpoint
   (`/profiles/:profile/tasks/:task/recurrence`, `packages/contract/src/http/tasks.ts`
   line 133), Attachments the `/attachments`, `/attachments/detach`,
   `/attachments/label` and `/attachments/upload` endpoints (same file, 226–256).
6. **Native probes not runnable at the base.** `task-details-stock` and
   `task-stock` fail in `apps/electron/test/auth-seed.ts:35` on a stale pinned
   contract id (pinned `89b67d45…`, current `6ba259dd…`, already so at
   `e41519c9`). I edited both for this round's behaviour without a native run;
   the Round 2 caller covers those behaviours in the real app. Follow-up P2
   Task `006fa67f-e695-4692-b013-2b2221e0e89b`. `auth-seed.ts` is untouched.
7. **Deviations from candidate 16 for the reviewer to accept or reject.** The
   year shows only when a date is not in the current year (c16 `timeText` never
   shows one). “Discard changes” in the Task actions menu replaces the Cancel
   button; c16 has no discard (✕ keeps the draft per Task, renderer.tsx
   318–326). c16 has no Escape handler; the rewrite's Escape closes an open
   menu, then leaves a drilled field, then closes the editor, and never drops a
   draft. The Task id record shows at the end of the Compact overview, which c16
   hides. Titles are a wrapping textarea as in c16; the harness selector
   `input[name=title]` became `[name=title]` in three files (`9dfdea6`,
   granted).
8. **Smaller.** Recurrence “Once” versus c16's “Create Series…” is round 3;
   Attachments versus c16's tabs is round 4; the Version text keeps “open · ”
   as screen-reader text for two harness parsers; `useSyncExternalStore` takes
   a server snapshot so the editor can be rendered in tests.
9. **Follow-up Tasks.** Nothing for them changed here.
   `d15062ef-e45c-456b-89df-95196db3e15a`: round 1b list-header carry-overs (the
   sidebar toggle row while the editor is open, a filled search field, an Order
   label that shows the current order, the word “done” on closed rows), after
   round 3.
   `2911e321-78cc-4aab-bd68-1a3a8f841631`: the Compact editor bar's Search field
   (lift TaskSearch's state), the recorded gap in finding 4; done in M9.

### Tests and mutants

Every new rule was shown red with its body removed, one mutant at a time, with
the tree restored and green after (exit 1 red, exit 0 baseline and restored).

| Group | Mutants | Red |
| --- | ---: | ---: |
| Profiler vocabulary (`openField`, `fieldBack`, label) | 2 | 2 |
| Row Copy: second live region, announcement follows the menu, covered text not hidden | 3 | 3 |
| Editor state, edit command, title keys, fields, Spans, render (M1–M22) | 22 | 22 (M17 survived once, test tightened, then red) |
| Energy exactly one edit, Back to the last field (X1–X4) | 4 | 4 |
| Discard, menu state, Save refusal, shortcut scope, dates, External id, Version text (D1–D16) | 16 | 16 |
| Save at rest, unavailable flag (G1–G3) | 3 | 3 |
| Close paths and the id record: Escape or Back dropping the draft, Discard parking it, a clean close carrying one, Recurrence or empty Attachments reading a dash, record Copy with a label or no tooltip, Attachments losing its left-edge class (H1–H9) | 9 | 9 |
| `escapeAction`: dropping the menu branch, restricting it to a drill, closing the editor from a drill, leaving a field outside a drill (I1–I4) | 4 | 4 |

New or extended test files, all `@effect/vitest` with literal values:
`task-row-actions`, `task-editor-state` (including the six-row `escapeAction`
table), `commands`, `task-editor-fields`, `task-editor-interactions`,
`task-title-input`, `task-time` (also run under four time zones),
`task-editor-footer`, `task-editor`, `task-details`, and
`packages/profiler/test/diagnostic-event.test.ts`. Rendered-markup tests use
`renderToStaticMarkup`, since the repository has no DOM environment and
dependencies did not change.

### Spans and Budget rows

Every Interaction the editor starts has a row in `interactionBudgets`: 20 ms
median, 300 ms p99, measured from input to the rendered result. New category
rows: I08 `openField` and `fieldBack` (opening a Compact field, moving to the
next one, Back). Existing rows now used by the editor: I09 `editTitle`,
`editDescription`, `editPriority`, `editEnergy`, `copyTaskId` (the row and the
editor share one hook, so one confirmation path), and I07 `closeInspector` and
`compactBack`. A test lists each against its literal row.

### Checks and skips

`pnpm check` rc 0 in 23–24 s on `ad52305`, `f09c18f3`, `68277111`, `3c3e1a2`
and, last, `d7f8f225` (963 passed, 169 skipped, 0 failed, biome “Checked 901
files”; the `3c3e1a2` run had 962 passed). The 169 skips are the same each time
and none is in apps/electron, client-core, sync, domain, cli or harness: the
packaged store, server and contract suites need their `TODO_*_TEST_*` fixture
binaries (PLATFORM line, this branch changes none of those packages), and the
profiler recorder suite (17 tests) needs `TODO_RECORDER_TEST_DYLIB`. I ran that
last one for real against the compiled Engine on the final profiler tree: rc 0,
50 passed, 0 skipped. The two native probes above are the only other unverified
suites.

### Not done in this round

The Series dialog (round 3), History and Dependencies placement (round 4), the
list and shell (round 1), the Compact bar's Search field, and writes for the
read-only fields.

## Round 3: The locked Series editor

Task `c9b2fe44-9cd4-47d3-948e-26c1303783b0` (P1 round 3), which carries M5-7's
Series editor parity (Task `a030cabf`), branch `surfaces/p1-c16-series`. It starts
from `line/surfaces` at `058a7798` (round 2 merged on main as `763446f7`). The
**Before** build is `d293d62b` (tree `5887b4ee`): round 2 plus the held M5-4
read-only Series dialog, merged resolving toward round 2's Details. The captured
**After** product is `5a1cf321` (tree `a524bd9c`), after review fix round 1 (the
first capture was on `420389bf`, tree `fa9d49ea`); the branch head adds only
tooling, boards and reports under `design/` and `docs/`, which are not part of the
build.

[Boards](../../design/audits/c16/round-3/index.html) ·
[Manifest](../../design/audits/c16/round-3/manifest.json) ·
[Geometry against the originals](../../design/audits/c16/round-3/geometry.json) ·
[Frames](../../design/audits/c16/round-3/frames/) ·
[Capture tooling](../../design/audits/c16/round-3/README.md) ·
[M5-7 Series](M5-7.md).

### What changed

- **client-core.** `series-rhythm.ts`, a pure selector over the domain's
  `nextOccurrenceTime` (no Temporal in the renderer): the rule draft and its
  RFC 5545 text, the pattern glyphs, the twelve-week grid or twelve monthly
  ribbons, skipped months and the next five dates. Its tests pin the originals'
  numbers (weekly Mo, We, Fr: 35 in twelve weeks, 3 a week, “3 days a week, 4
  free.”; weekdays 58/5; daily 82/7; last Friday 12/0; the 31st 7/5 skipped).
  `IntentOutcome.settled` gains an optional `created`: the id the write's reply
  names when it is not the Task the Intent targeted, set only once the local
  snapshot covers the write's position (Create Series replies with the new
  Task). A Start moves to another date with `startOnDate`.
- **Writes.** `createSeries`, `editSeries` and `skipOccurrence` in
  `tasks/commands.ts`, through the existing guarded Intents and the editor's own
  `write.submit`; no new route or write. A Proxy route guard in the tests fails
  any call outside those three.
- **The dialog** (`series-dialog.tsx`, `series-dialog-state.ts`,
  `series-controller.ts`, `series-dialog.css`): Create and Edit Series as the
  locked design with the five pattern cards, the Days toggles, Day of month,
  the two position selects, Starts, the Rhythm panel and the RFC 5545 line. The
  draft lives in the open dialog; Create, Save and Skip run `done`, `saved` and
  `openCreated` only on a settled outcome; a refusal keeps the dialog, the rule
  draft and the field draft, shows the reason, and resubmits at the latest
  Version. A custom `COUNT` or `UNTIL` rule stays read only (“RFC 5545 · Read
  only”, cards, Starts and Save off, Skip on, no detach). It mounts on the page
  (`container={document.body}`), because ui-sdk renders a dialog where it is
  placed and inside `.task-details` it inherited that panel's CSS and lost
  sections in Compact.
- **The Recurrence row** reads “Once” or the date and pattern, with **Create
  Series…** or **Edit Series…** at the right and c16's 14px Repeat glyph.
  Create opens the Task it made, as candidates 15 and 16 do, with the Task being
  edited keeping its draft.
- **Depends on → Add…** is drawn as in the originals, disabled with a reason, until
  round 4.
- **The held M5-4 line** is merged and its report `M5-4-electron.md` carries a
  header saying round 3 superseded its read-only dialog.
- **Pixel pass (`420389bf`).** The first full capture looked right and was not.
  Measured against the originals' pixels the dialog was off in its frame and left
  column. The fixes, each from a measurement: c16's backdrop (black 30%, 4px blur);
  text-sm is 14px at line-height 1.4286 (a first inference of 15px was wrong: the
  Starts text measured 177.5px against 166, and 166.0 = 166.0 at 14px);
  Buttons, selects and the number input are 32px at c16's 12.96px radius; a Field
  puts its label 12px above its control, FieldLabel is 14px/500 and the Days
  legend keeps 13px/600 with an 8px margin; the Days toggles sit 6px apart (ui-sdk
  overlapped them by 1px); the Starts glyph is CalendarDays and the selects take
  a muted chevron; a 18.5px description line closes the last +1.5px of the header.
  The originals end the left column's content 7px before the column does; the
  dialog reproduces that measured value (a deviation from c16's CSS, none from the
  originals).

### Fixture: five extra Series Tasks

The Work fixture gains five Series Tasks on both builds, each with `DTSTART` on
Wed Nov 18 at 10:00 AM America/Bogota (the start of the five locked originals,
four days before the capture day, Sun Nov 22): “Daily standup notes”
(`FREQ=DAILY`), “Weekday inbox sweep” (`FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`),
“Month-end close” (`FREQ=MONTHLY;BYMONTHDAY=31`), “Last Friday retro”
(`FREQ=MONTHLY;BYDAY=-1FR`) and “Trial run” (`FREQ=DAILY;COUNT=5`, a rule the
presets cannot write, for the read-only state). The fixture's weekly Series Task
“Review the release metrics” is Mon, Wed, Fri, Sun; the weekly original's Mo, We,
Fr is made in the Create journey. **Derivation caveat.** A Series Task's own
`scheduled_at` is the first Occurrence at or after `DTSTART`, in whole seconds, not
`DTSTART`: the 31st reads back as Dec 31 and the last Friday as Nov 27, and
`createSeries` normalises `…:00.000Z` to `…:00Z`. The seed's readback checks the
kind, the zone, the same time of day and “not before DTSTART”; two earlier
intervals stopped on my seed's wrong assumption before that was fixed.

### Native intervals

All times are Nov 22, UTC−05, with the protected supervisor (scratch Store,
in-memory credentials, A.6 log watch armed before setup and drained after, HID
idle and foreground checked, one non-showing Electron) under the L2's 14310
lease, `lsof` on 14310 empty before and after each, supervisor groups remaining 0
and the foreground app (pid 897) unchanged in every one.

| Interval | Time | Build | Result |
| --- | --- | --- | --- |
| S1, S3, S5, S7, S8 | 01:12–01:24 | After and Before smokes (the kept packets) | S1 and S3 stopped on my seed's readback assertions (`…:00.000Z` against `…:00Z`; `DTSTART` against the first Occurrence); S5 stopped in Compact on “Element is not focusable”, the dialog leaking into Task details (finding 3); S7 After and S8 Before exit 0 |
| F1 / F2 | 01:30:23–01:31:24 | After `310d43f` frames, Before frames | After exit 0 (superseded); Before exit 1 in Compact on a caller race when opening a Task (fixed: rows are brought into view first, `cfb3d46`), not published |
| G1 | 01:33:14–01:33:37 | After frames | exit 1: **product finding**, the Recurrence label's box collapsed to 0 beside a long summary (fixed) |
| H1 / H2 / H3 | 01:42:51–01:44:09 | After `ffd683c` frames, Before, writes | frames exit 0; writes exit 1 on **my Skip assertion** (see finding 5), not published |
| I1 | 01:48:14–01:48:32 | After writes ×7 | exit 0 (writes with the corrected assertions) |
| J1–J7 | 02:02–02:10 | renderer dist only, wide-light (J7 wide-dark) | **iteration**, drafting aids against the originals; never evidence |
| K1 / K2 / K3 | 02:12:33–02:14:00 | After `420389bf` frames ×4, Before frames ×4, After writes ×7 | all exit 0; K2 (Before) **published**, K1 and K3 superseded by the fix round |
| L1 | 02:37:26–02:38:11 | After `90d0f2a` frames ×4 | exit 0: Dark Create and stored for F1, starts-open ×4 for F2; **superseded by P1** |
| L2 | 02:38:11–02:38:40 | After `90d0f2a` writes ×10 | create, save, skip and editor conflict exit 0; the Series conflict journey exit 1 on my own last assertion (a count that assumed a fixture edit; the readback had already shown nothing was sent); superseded |
| M1 | 02:40:04–02:40:12 | After `90d0f2a`, the two Series conflict keys | exit 0 (freeze-r3-11); **superseded by P2** |
| N1 | 02:49:13–02:49:47 | After `a6f85ab1` frames ×4 | exit 1, a **product defect the native ring audit caught**: the Starts calendar is a top-layer popover outside `.series-dialog`, so a ring custom property defined on the dialog was undefined there and a focused day drew no ring; writes not started; not published |
| O1 / O2 | 02:53:31–02:54:47 | After `ef89e9b9` frames ×4, writes ×10 | all 14 callers exit 0, but **superseded for the ring**: the recipe (shadcn's `ring-3 ring-ring/50`) did not match the original's pixels (below) |
| P1 / P2 | 02:59:56–03:01:12 | After `5a1cf321` frames ×4, writes ×10 | all 14 callers exit 0, A.6 clean with no matches; **published** (132 After frames) |
| S1 / S2 | 03:43:26–03:44:20 | After `33797876` (freeze-r3-15): frames ×2 (Wide Light, Wide Dark), then the Series and editor conflict journeys ×4 (Wide Light, Compact Light) | all six callers exit 0 on the first run, A.6 clean (0 matches, 0 voids), 14310 empty after, no process or scratch root left, foreground pid 897; **published** (56 frames: 44 and 12) |

An unleased PLATFORM `pnpm check` ran from about 03:43:55 to 03:44:33 and overlapped S2 by about 25 s; the harness port lock serialized the two, both passed, and the evidence stands.

A.6 voidCount was 0 in every interval above; matchCount was 0 except O1 and O2, whose 4 and 2 matches were all lines of the macOS system process `Keychain Circle Notification` (pid 8492, parent 1, outside every group of the run), excluded by the supervisor's own rule (verdict clean), the same signature as round 2's H1. Every frozen hash (dist,
server, CLI, Engine, runtime, Driver, supervisor, seed, fixture, caller) is in
the local freeze receipt `freeze-r3-9` and was re-hashed before launch; the J
runs used the final renderer dist (`944ef3ef`) with the same `todo` and
`todo-server` as `afterE`.

### Proof levels

- **Looks right in a capture.** 132 After frames from P1 and P2 and 50 Before
  frames from K2, and the five originals compared to them **by pixels**, not by eye
  (`compare.mjs`; table below). I viewed individually the After weekly Create
  frame, the weekly and monthly-position originals, crops of the monthly-date and
  monthly-position controls beside the originals and the iteration overlays; the
  rest are measured, not viewed. Light and Dark Wide are compared to the
  originals; Compact has no original (the full-row cards are the allowed change)
  and is compared with Candidate 16's frames on the boards.
- **Logic passes.** Unit and render tests with the mutant results below; the
  full check on the committed build.
- **Used for real.** Create, Save, Skip and a Conflict ran in the real window with
  a fresh Store each and read back through the public API: Create opens the new
  Task (Version 1, first Occurrence Nov 23, the original keeps its draft); Save
  writes the rule and the field draft as one `TaskEdited` 1→2; Skip cancels the
  Occurrence's Task (v1→2, `TaskCancelled`) and the next Occurrence is a new open
  Task dated Nov 25; a stale Save is refused with `TaskAttemptRejected`
  (`conflict`), keeps the dialog and both drafts, and the resubmit settles at the
  latest Version. **Behavioural parity with candidate 15 has run** (the three Series
  journeys, six arms, three matched comparisons; see Parity with candidate 15).

### Measured against the locked originals

Both images are 2560×1854 at 2×. After minus original, CSS px, from the dialog's
top edge (`geometry.json`):

| Original | Dialog height | Left column worst | Rhythm panel top / height | Footer rule | Primary button top / height |
| --- | --- | --- | --- | --- | --- |
| weekly (Wide Light) | 762 → 763 (+1) | 0.5 | −0.5 / 0 | 0 | 0 / −0.5 |
| daily (Wide Light) | +0.5 | 0.5 | −0.5 / +0.5 | −1 | −0.5 / +0.5 |
| monthly-date (Wide Light) | +1 | 1 | −0.5 / 0 | — | — |
| monthly-position (Wide Light) | +1.5 | 1 | −0.5 / +0.5 | — | — |
| weekdays-dark (Wide Dark) | +0.5 | 1 | −0.5 / +0.5 | −0.5 | −1 / +1 |

The cards run 207–572 against 206–571 (both 365 wide) and the Rhythm panel
627–1073 against 627–1074: the dialog sits 1px right of the originals (their page
was not exactly 1280px wide). The text widths agree exactly (the description is
520.5px in both, the Starts value 166.0px).

### Findings, ranked by impact

1. **The dialog was not yet the locked design** (found by the pixel comparison,
   fixed in `420389bf`). Every control was 40px and the backdrop a pale wash; see
   Pixel pass. An earlier claim that the dialog was “near-identical” rested on
   counts and sentences and is retracted.
2. **The held row's label overlaps its date** (Before, Wide: the label's box
   collapses to 25.5px and its text overflows by 44px). Measured natively and
   fixed; After has no overlap in all four appearances and six stored states.
   My first fix collapsed the label to 0 beside a long summary (interval G1);
   a grid with the wrapper taking no box fixed that.
3. **A dialog placed in `.task-details` inherits its CSS** (found in a smoke):
   fixed by mounting on the page; the native receipt `series-mount` records the
   parent `BODY`.
4. **A Series Task's `scheduled_at` is its first Occurrence** (my seed's wrong
   assumption, found by two failed readbacks); see the fixture.
5. **Skip is not a move.** My first Skip assertion expected the Task's Occurrence to
   move on. The M5-4 Scenario `http-m54-series-occurrences` (matched against c15)
   shows the real behaviour and the rewrite does it: Skip cancels the Occurrence's
   Task (same Occurrence, Version + 1, `TaskCancelled`) and the next Occurrence is a
   new open Task of the same Series. c15's renderer
   (`renderer.tsx:1299–1303`) leaves the editor on the skipped Task; the rewrite
   does the same. No product finding.
6. **A Task's History includes events of other Tasks that name it.** Create's
   “four entries” for the fixture's launch Task are its own two plus the
   creation of two Tasks that depend on it (`history-relevance.ts`, “Candidate 15
   store/history-reads.ts:13–55”); the successor's History holds the
   predecessor's `TaskCancelled` through `next_occurrences`. The journeys mark each
   entry `own` or not and assert only the own steps.

### Deviations and gaps

- **Summary line in the Recurrence row** (date and pattern, or “Once”): required by
  the L3's 19:43 ruling, absent from c16's row (`shell.css:1123–1145`).
- **A conflict sends nothing** (the L3's ruling, decisions.md 02:22; see Review
  fix round 1): Series dialog and editor keep the draft, Save and Skip are
  aria-disabled with the reason, Review conflict loads the latest read only.
  Candidate 16's dialog closes on a conflict (`renderer.tsx:1331`).
- **Depends on** is disabled, “Not available yet” in the hint and the tooltip
  (`initialDependencies` unused; the gap is listed in M5-7); the originals' row
  is drawn as is.
- **Starts edits the date only**; the time and zone are kept.
- **A 7px left-column gutter** that the originals have and c16's CSS does not
  explain; reproduced by measurement.
- **The 1px dialog offset** and **today's ring on Sun Nov 22** are capture
  differences, not defects.
- **Compact cards take a full row** (the one change the brief allows).

### Tests and mutants

New or changed tests: `series-rhythm.test.ts` (17, with the originals' numbers,
zones, DST and exclusions), `intent-created.ts` and `intent-carry.test.ts`
(settled outcome names the created Task, only once the snapshot covers the write),
`commands.test.ts` (9, with a route guard), `series-dialog-state.test.ts` (9),
`series-controller.test.ts` (9: done, saved and openCreated only on a settled
outcome, a refusal keeps the dialog and both drafts, the Conflict Version),
`series-dialog.test.tsx` (12), `series-recurrence.test.ts` (2, where the dialog
mounts), `task-details.test.tsx` (10, including the Repeat glyph) and the I17
interaction table. **Mutants:** 127 one-line mutants over 15 campaigns; 126 are killed
by the final tests. Two first survived (Create ignoring the draft's base, Save
pressing through when it is not allowed) and were killed after new tests and
extracting the footer. **One survivor is declared:** giving the dialog no
`container` renders the same in a server render (which keeps it in place); the
native `series-mount` receipt (parent `BODY`) is its cover.

### Checks and skips

`pnpm check` rc 0 on `63c9794` (1115 passed), `310d43f` and `feeaf7a` (1117),
`ffd683c` (1118), `420389bf` (1119), `8d6ae042` (1133), `6fc5233d` (1145),
`ef89e9b9` (1146) and, last, `d23e249f` (product `5a1cf321`): 1153 passed, 183
skipped, 0 failed, biome “Checked 969 files”, check-structure ok, 26 s. The 183 skips are the same as
round 2's and none is in apps/electron or client-core: the packaged store, server
and contract suites need their `TODO_*_TEST_*` fixture binaries (PLATFORM's
packages, unchanged here) and the profiler recorder suite needs
`TODO_RECORDER_TEST_DYLIB`.

### Parity with candidate 15 (the M7-8 Driver, through the tracked candidate host)

The same three Series journeys ran on candidate 15 (`d9a9ef9a`, through the tracked
candidate host) and on the rewrite (`33797876`), each in a fresh Profile, database and
port-0 server, seeded through the public CLI, driven by role and name by the same
Driver in one non-showing Electron, and read back through the same CLI.

- **The host.** `harness/scripts/electron/candidate/` (commit `5c07c5b2`, fixed by
  `8dbabf6c`) is the only candidate host. It clones the c15 pin `d9a9ef9a` detached,
  installs frozen, offline and scriptless, applies the tracked overlay patch (SHA-256
  `1b14f6e4753ad49a384f124eaf109cc7165a7286fb4258d0ac2ff6f41ef4a232`, the bytes
  `prepare-host.ts` generates) and unpacks Electron 44.9.3 (archive `4af51382…`,
  binary `113960c9…`, both equal to the pinned constants). **The Electron release
  checksum list was fetched from the network** (no copy was on disk): `GET
  https://github.com/electron/electron/releases/download/v44.9.3/SHASUMS256.txt` at
  03:52 -05 on 2026-11-22, 6,740 bytes, SHA-256
  `700028090148758e3c2b9c53bd0403499c9867168302fa14fa28ace1bfdae303`; it lists the
  archive as `4af51382…`, the pinned value. The L2 had not approved the fetch (a public
  checksum list is data, not a tool, but I should have asked); the file is kept with the
  evidence so no later run needs the network. The launch is variant B: an inert
  `about:blank` first, the clipboard guard acknowledged before the first application
  navigation, bounded debugger commands; `assertGuardedLoad` passed in every candidate
  arm.
- **Rewrite side.** The stock renderer and bins of the gated build, in the scratch
  main (`--scratch`) with its window kept from showing; candidate 15's stock `todo` and
  `todo-server` come from the retained build (CLI `fff88ee1…`, server `e7a49507…`).

**Result: six arms passed (rc 0, census ok each) and all three comparisons matched**,
each side against the literal projection and against the other. The History is the
committed steps about the Task itself, the Task is as the CLI shows it, and every id,
time and actor is volatile and left out.

| Journey | Candidate 15 | Rewrite | Projection, identical on both |
| --- | --- | --- | --- |
| series-create | 4 s | 8 s | The original Task stays open, Version 1, no Occurrence, no rule; the created Task is open, Version 1, Occurrence 2026-12-07, `FREQ=DAILY`; each has `TaskCreated none>1`. |
| series-save | 4 s | 6 s | One Task, open, Version 3, Occurrence 2026-12-07, `FREQ=WEEKLY;BYDAY=MO,TU,WE,FR`: `TaskCreated none>1`, `TaskEdited 1>2` (the seed's rule), `TaskEdited 2>3` (Save Series). |
| series-skip | 3 s | 7 s | The skipped Task is cancelled, Version 3, Occurrence 2026-12-07, `MO,WE,FR`: `TaskCreated none>1`, `TaskEdited 1>2`, `TaskCancelled 2>3`; one successor, open, Version 1, Occurrence 2026-12-09, same rule. |

The Store is checked exactly: it holds the Tasks the journey should leave and no more,
and each Task a role names is found once. A.6 was clean in all six arms (0 matches, 0
voids). Candidate 15's row buttons have no label, so the client resolves their name
(`P2 Parity create Scheduled Dec 7`) from the accessibility tree by the Task's title;
its list is drawn after the first read, and the row appeared 215 to 217 ms after the
host's `renderer-loaded` receipt in the three candidate arms (the first poll found none).

**Eight windows, seven stops before the passing one.** Each stopped at arm 1, each was
a mistake of mine in the caller, and each was caught by a control or an assertion, with
a clean census every time. Evidence: `parity/`, `parity-041625`, `parity-041912`,
`parity-042025` (private).

| Window | Time (-05) | Stopped on | Cause |
| --- | --- | --- | --- |
| 1 | 04:03:02–05 | the fixture readback | I passed `--all` to `todo list`; candidate 15 refused it (`invalid_args`, exit 2). Log entry 34. |
| 2 | 04:04:47–48 | the control lease, `isolation-controls.mjs:92` | `~/.todo` existed: at 04:03:18 I had run the rewrite `todo --help` with my real HOME, and it wrote `.first_run_disclaimer_seen` there. The control refused, as designed. Removed by the L3 at 04:06. Log entry 35; every local run of a rewrite binary now uses a scratch HOME. |
| 3 | 04:12:07–09 | the journey client's first write | The output folder was passed as a relative path; the client runs in the app's scratch folder. |
| 4 | 04:13:56–14:00 | `chromiumWindow`, "found 0" | The window is matched by the exact page URL: I passed `/var/folders/…`, Electron reports `/private/var/folders/…`. The same trap would have hit the rewrite arms (they load a copy). |
| 5 | 04:15:38–40 | the single-use marker `spawn.consumed` | The evidence folder was reused after window 4 had written it. Each attempt now has its own folder. |
| 6 | 04:16:25–34 | Driver step `open-task` | My row filter let `Task actions for <title>` through beside the real row. |
| 7 | 04:19:13–21 | Driver step `open-task` | The row name was resolved before c15 drew its list (a race); the client now waits for the row, bounded at 10 s, and reports when it appeared. |
| 8 | 04:20:25–04:20:59 | passed | Six arms rc 0, three comparisons matched; census clean. |

An unleased PLATFORM `pnpm check` ran from about 03:43:55 to 03:44:33 and overlapped
interval S2 by about 25 s; the harness port lock serialized the two, both passed, and
the evidence stands (the L2's note).

### M7-8 Driver rows (candidate 15 parity)

The M7-8 Driver reaches a control by exact role and name (`read`, `click`, `fill`,
`absent`) and fills only textboxes and searchboxes. These controls cannot be
driven on both builds with it today, each is a row for one follow-up Task and none
is skipped silently: **Repeat preset** (c15: a native select; no select primitive),
**Day of month** (spinbutton; fill takes textbox and searchbox), **Position in
month** and **Day of week** (native selects), **Start date** (gridcells here and
buttons in c15, so one step list per side; the rewrite keeps the time), **Weekday
toggles** (checkboxes in c15, `aria-pressed` buttons here), **Depends on → Add…**
(disabled, “Not available yet”). Create Series, Save Series and Skip Occurrence
are reachable by click on both.

### Review fix round 1 (of 3)

The UI reviewer scored the boards against the references: the locked layout
matches and all seven deviations were accepted (two subject to the fixes below).
Three findings, all fixed on `90d0f2a3`:

- **F1, Dark fills.** The Starts trigger and the disabled Add… (and Skip) painted
  the page background in Dark; c16's outline Button is `dark:bg-transparent`, so in
  the original they sit on the dialog surface with only the border. One Dark rule
  fixes the three. `compare.mjs` now compares **fills, not only edges**: every colour
  that covers at least 1,000 CSS px² of the left column as interior pixels (a 1px
  edge, which lands on half a pixel when the dialog is half a pixel off, is not a
  fill). On the first run it reported exactly the two near-black extras (12,8,12)
  9,770 px² and (16,12,16) 1,416 px² and nothing else in Dark; on the recaptured
  frames all five locked originals, Light and Dark, have **equal fills**, and so do
  Candidate 16's stored Dark and Light frames. Candidate 16's own Daily and
  Weekdays Dark frames differ by one card-sized tint each (its selected-and-hovered
  state), listed on the boards.
- **F2, Starts calendar.** The previous and next buttons were wrapped in a row that
  ui-sdk's calendar grid (`auto 1fr auto`) could not place, so ‹, the month and ›
  stacked on three rows, and the calendar drew a border inside the popover's. They
  are the calendar's own children again (chevrons at the ends, the month centred)
  and the popover is the only frame; checked in all four appearances (L1).
- **F3, a stale draft is never resent.** The Series dialog copied the editor's
  resubmit-at-the-latest-Version pattern, which overwrites someone else's edit
  unseen. **The I16 behaviour on main from round 2 changes with this round:** the
  editor's “Resubmit changes” (`saveResolution`) is removed, because it resent the
  draft at `conflict.version` without the person having seen the latest accepted
  value. Now a refusal that names a latest Task keeps the draft and sends nothing:
  Save Series, Skip Occurrence and the editor's Save changes are `aria-disabled`
  with the reason (described by it, still focusable); **Review conflict** loads the
  latest accepted values into a read-only comparison (the editor's Current Task
  section; “Your rule / Latest accepted · Version N” in the dialog). A transition
  retried after a conflict (I16 `retryAction`) carries no draft and is unchanged;
  it is the remaining retry the Conflict resolution view decides. The rewrite has
  no Conflict resolution view (c15's “Resolve task conflict” and c16's view show
  Your change against Latest accepted with a choice for every overlap); it is its
  own P1, `6886134b`. Native proof (L2, M1; Wide and Compact Light): disabled and
  described, not `disabled`; pressing Save or Skip writes nothing (History length
  unchanged); Review conflict shows the comparison; the draft outlives the dialog;
  the stale title never reaches the Task; the only History entry after the
  competing edit is `TaskAttemptRejected`. Tests: `conflict-guard` (5), the
  Current Task section (2), the controller, controls, dialog and footer (the old
  “resubmit at the Conflict's Version” tests now assert the opposite); 11 new
  one-line mutants (Save, Skip, controls, the Review button, the comparison drawn
  early, the plan resending, the footer reason, the describedby, the notice)
  all killed. `pnpm check` rc 0 on `8d6ae042`: 1133 passed, 183 skipped.

#### Focus rings (a fix-round addition)

The Day of month input in the original (and in Candidate 16's frame) is drawn
focused; ours had no focus style. Beyond that one control, a keyboard user needs a
ring on every control. The first recipe followed shadcn's classes (`border-ring
ring-3 ring-ring/50`) and **did not match the original's pixels**: down a column
through the input the original reads page, a 1.5px outline in the full ring colour,
a 1.5px gap, a 0.5–1px edge in the ring colour, the fill; ours read a pale 3px
translucent ring with no gap. The source of what c16 actually draws is its global
rule `index.css:215-228` at `1a4448eb`: `:is(button, a[href], input, textarea,
select, [role=radio], [role=checkbox], [role=tab], [role=switch]):focus-visible {
outline: 2px solid var(--ring); outline-offset: 2px; --tw-ring-shadow: 0 0 #0000 }`,
which overrides the component recipe. It covers every control of the dialog except
the Days toggles (c16 gives them the same outline in `shell.css:3413`) and the
calendar days (a `button` in c16, a gridcell here, so the same rule applies). Where
c16's control has a border of its own (a Button, the input, a select, a day), shadcn's
`focus-visible:border-ring` also turns that edge to the ring colour; a pattern card
and a Days toggle have no border width there, so only their outline changes, and no
control got the pattern by analogy. Proof: a stylesheet test per control selector
(20 tests, 15 mutants), a native audit of the computed outline and edge on every
focused control (outline solid 2px at 2px, colour equal to what `--ring` resolves
to), and a **hard pixel assertion** in `compare.mjs` that the focused Day of month
column reads W R W R F R W R W as in `monthly-date.png` (red on the first recipe,
green on the original and on the final frame; the ring colour is identical, 168, 158,
169). The audit also found, in interval N1, a defect in my own first version (the
ring's custom properties were defined on the dialog, not on the Starts popover).

### Review fix round 2 (of 3)

The UI reviewer returned five findings on the conflict states; the L3 ruled on them
at 03:11 (decisions.md) and added a standing rule: product copy never names an
internal milestone, round, unit or Task id. The reviewer re-scores only the conflict
frames and one Create frame.

- **G1, a refused Save looks unavailable.** The editor's footer Save changes was the
  full green primary while `aria-disabled`. When a conflict blocks a dirty draft it
  now carries `data-blocked` and is drawn as the dimmed primary Save Series uses
  (opacity 0.6, the solid fill kept), in the refused and the reviewed states. It
  stays focusable and keeps its `aria-describedby` reason. After Start from Version N,
  with nothing to save, it is the resting secondary again.
- **G2(b), the review shows every field Save would carry.** `conflictFields(base,
  values, latest)` lists a row for each field the draft changes against its own base
  that the latest accepted Task holds differently (Title: “Reviewed metrics” against
  “Review the release metrics”). A field only the other writer changed has no row
  (that was not the draft's), and one both sides set alike has none. The description
  stays behind its reveal switch. Plain text in the Series review and in the editor's
  Current Task panel, as the rule rows are. The word-level highlight (G2a) is the
  Conflict resolution view's, P1 `6886134b`.
- **G3, Start from Version N.** After the review the note's one action is Start from
  Version N. It loads the latest accepted rule and fields into the form as the new
  base (the editor's draft becomes `{base: latest, values: latest}`, the dialog's
  rule draft restarts from the latest rule), keeps the earlier rule and fields on
  screen read only as the reference (“Started from Version N”), and sends nothing.
  Nothing of the stale draft is carried into the form. Save is then an ordinary Save
  against Version N under the normal dirty rule: the editor's Save waits for a change
  and the dialog's Save Series waits for one only after a Start (before a conflict it
  is as c16 draws it, so the originals' pixels are unaffected). Save sends
  `from_version` N with the re-applied value; a second conflict on that Save repeats
  the flow and replaces the reference; Skip Occurrence follows the same rule and goes
  against Version N, also when the snapshot still shows an older Version.
- **G4, the note's copy and Compact.** Refused: “Version N was accepted since you
  opened this Task. Your changes are kept and not sent. Review the conflict first.”
  Reviewed: the last sentence becomes “Start from Version N to apply your changes
  again.” N is read from the data (tested with 9 and 41). The server's reason sentence
  that preceded the note (“The Task Version is stale...”) is dropped: it said the same
  thing twice. The conflict is the dialog's second row, under the title and ahead of
  both columns, with its action beside it; on a refusal it scrolls into view and takes
  focus, because Save Series is at the bottom of a Compact dialog and the note was at
  the top. **Two layout fixes found on the way:** the dialog's rows were `auto auto
  minmax(0, 1fr) auto` with the columns in the second `auto` row, so at the dialog's
  maximum height the footer's row shrank to nothing and Skip and Save were clipped out
  of the Wide reviewed frame (the columns now sit in the `minmax(0, 1fr)` row, scroll
  there, and the footer stays on the screen); and in Compact the editor's Current Task
  panel, at the end of the form, was entirely below the fold in the refused frame (it
  is now first in the form; in Wide it stays under the details).
- **G5, the Depends on hint.** “Not available yet”, in the visible hint and the
  tooltip. A search of the renderer for “round”, “milestone”, `M5-`, `M7-` and
  `P1 <id>` in product code found `series-dialog.tsx` 454 and 459 as the only copy.
  The gap is in M5-7's Gaps list.

Tests: 211 pass in the electron package (29 files). New or rewritten: `conflict-flow`
(8: Start sends nothing, loads the latest and carries nothing of the stale draft,
keeps the reference read only, Save waits for a change, Save sends `from_version` N
from the editor and the dialog, a second conflict repeats, a saved write clears the
reference, Skip follows), `conflict-guard` (9), the Current Task panel (3), the
dialog (17), the dialog state, the footer, and `conflict-layout` (4, the stylesheet
rules: the dim, the four rows, the Compact rows, the block's buttons). **24
one-line mutants, 24 killed** (G1 2, G2 5, G3 11, G4 4, G5 2); baseline 211 passing,
files restored. Not unit-testable, so proved natively only: the component glue that
resets the write state and sends nothing on Start (no DOM library is installed, so a
click cannot be simulated; the journeys assert the History length is unchanged), the
scroll and focus on a refusal, and the dim on the real button. The stock probe
`task-stock-probe.ts` still expects “Resubmit changes”; it was already not runnable
at the base (known gap 6) and is unchanged.

**Native proof (interval S, build `33797876`, one lease window; all six callers exit
0 on the first run).** The conflict journeys of both surfaces now run: refused,
reviewed, Start from Version N (sends nothing: the History length is unchanged), a
bare Save writes nothing, a second competing edit repeats the whole flow from the new
Version, and the re-applied Save goes through (the Task at Version 4; `TaskEdited`
1→2 and 2→3 are the two competing edits and 3→4 the Save from Version 3; exactly two
`TaskAttemptRejected`; the stale title never reaches the Task in the dialog journey,
and the re-applied title is written once in the editor's). Measured in the real
window, the **y of the conflict's action row** (Review conflict, then Start from
Version N) against the window's height, with no scrolling by the caller:

| Surface and layout | Refused | Reviewed | Window |
| --- | --- | --- | --- |
| Series dialog, Compact | 101–133 (the refusal scrolled the block into view; Review conflict has focus) | 139.5–171.5 | 426 px |
| Series dialog, Wide | 217.2–249.2 | 197.5–229.5 | 927 px |
| Editor's Current Task, Compact | 199–231 | 173–205 | 426 px |
| Editor's Current Task, Wide | 794.8–826.8 | 578.8–610.8 | 927 px |

Before this round the Series dialog's Review conflict was in the footer, below the
Compact fold (the frame shows no footer; the old caller did not measure it). A refused
Save Series and Skip Occurrence read opacity 0.6 and the editor's Save changes reads
opacity 0.6 with `data-blocked` and the solid fill (G1); after Start from Version N the
editor's Save is the resting secondary at opacity 1 and the footer reads “Saved ·
Version 2”.

**The dialog grid, measured.** The five locked originals, measured from this build's
Wide frames, are **identical to the `5a1cf321` measurement, entry for entry** (every
landmark, the Rhythm panel, the footer rule and the primary button, each within the
same 0.5–1.5px; fills equal in all five; the focused Day of month column still reads W
R W R F R W R W), and the six comparisons with Candidate 16's frames are unchanged (its
Daily and Weekdays Dark frames still differ by one card-sized tint each, as listed). So
the explicit row placement moves nothing when the content fits; with a conflict
standing, the Wide reviewed frame now shows Skip Occurrence and Save Series at the
bottom with the two columns scrolling inside their row.

**Published:** 186 frames (50 Before, 136 After); the 56 new ones are 44 from
`frames` (Wide Light, Wide Dark) and 12 from the conflict journeys (refused, reviewed
and started, in Wide and Compact, for the Series dialog and the editor). The manifest
names the build of every frame. **Skips:** none in this round's tests; the gate the
L2 ran as the non-author on `33797876` (`pnpm check` exit 0, check-structure ok, 1966
tracked files) skipped 217 tests, all in PLATFORM's packaged and lease suites
(profiler 17, store 87, contract 1, server 112).

### Not done in this round

The M7-8 rows below (controls the Driver cannot reach on both builds); initial dependencies on Create
(round 4); editing a Start's time; the Compact bar's Search field and writes for
the read-only fields (round 2's gaps).


## Round 4: History and Dependencies in the detail panel

Task `c9b2fe44-9cd4-47d3-948e-26c1303783b0` (round 4), branch `surfaces/p1-round4-detail-tabs`, from main `042593d5`. The first pass (tabs,
Dependencies, History coordination) ended at product head `e1beaeb7`; fix round 1 (below) changed the product again, last in `3f519a2`, and the
tests, probes and the audit driver through `6cd2444`; the branch head only adds this report. The builds the windows used are clean clones at one
commit each, offline, with the pinned Electron runtime. Brief: `P1-electron-design-fidelity-round-4.md`, with the L2's rulings of 12:25 and the L3's of 12:25
(RW-4, option A) and 13:23 (the reviewer's findings).

### Binding design (candidate 16, DESIGN.md)

"History and Dependencies are tabs in the detail panel. Compact opens them as drill-in views." The detail panel is a 420 px column with
tabs below Effort; the History tab has an arrow that opens the History view, the Dependencies tab's arrow opens the Dependency graph, a
full-window stage. In c16's `renderer.tsx` (`:4489-4651`) the strip is Attachments, Dependencies and History, the arrow is on the last
two, and Compact lists the same three as drill rows.

### What changed

| Piece | Where | What it does |
| --- | --- | --- |
| Dependency lists | `tasks/dependency-lists.ts` | Pure: the Task's Depends on and Blocks from `snapshot.dependencies`, `snapshot.graph` (blocked, ready) and `snapshot.tasks`, with a state line (blocked wins over ready, as c16), rows ordered by Task id (fix round 1, L2: the order the server itself gives). No request, no contract change, no client-core change: the lists move with the patch that moves the list's rows. |
| Dependencies summary | `tasks/dependency-summary.tsx`, `.css` | The state line, both lists with counts, a dashed outline while a neighbour is blocked, a closed one struck, `Add dependency` and `View Dependencies` drawn disabled with "Not available yet". |
| Neighbour row | same | Opens that Task (the editor parks its draft through the Create Series path; an I07 selection span; Back returns to that Task's row). Its id and Copy are the main list row's own component: on hover, on keyboard focus and in the row's menu, in-memory copy (RW-4 option A, never the system pasteboard). |
| Tab strip | `tasks/task-detail-tabs.tsx`, `.css` | ui-sdk Tabs, line variant: Attachments, Dependencies (count), History. The Attachments panel is kept mounted, so a revealed value survives a tab switch. The arrow: History, "Open History view" (the existing full view); Dependencies, "Open Dependency graph", disabled, "Not available yet"; none on Attachments. The underline is a pseudo-element so every control keeps the 7.2 px radius token. |
| Attachments | `task-details.tsx` (`omit`) | Leave the Wide Details group and are the first tab; Compact keeps the descriptor drill. |
| History tab | `tasks/history-panel.tsx`, `history-view.tsx` | The record as a timeline, loaded when the tab is chosen: loading, failed, empty, offline and entries. `HistoryEntries` is shared with the full view. |
| Coordination | `tasks/history-access.ts`, `use-task-history.ts` | The tab and the full view share the session's single held History. Pure steps say who reads, who aborts and who clears: the view reads nothing when the tab holds the entries; Back leaves the entries and the read to a tab that still watches; a lost view closes; a watching tab reads again after a reconnect. The hook carries them out and times what they draw (I15 for the read, I04 for a tab or Back). |
| Compact | `task-editor-fields.ts`, `task-editor-compact.tsx` | "More about this Task" ends with Attachments, Dependencies (the count, or None) and History. History opens the existing full view and Back returns to its row; Dependencies is a view of the editor. The standalone Open History button is gone, except the recovery entry below. |
| Recovery | `workspace.tsx` | With no Task open, a write of unknown outcome leaves a recovery that names a Task; Open History is still its way in (`!selected && recoveryTask`). |

### Decisions (L2, 12:25)

Attachments are the first tab (Q1). The Dependency graph arrow and `Add dependency` are disabled "Not available yet" (Q2); the follow-ups
are filed as P1 `4d661598` (the graph stage) and P1 `8ee817a3` (add and remove a Dependency, the only new write caller, under the
Writes-carry-the-view's-Version rule; this round adds no write path, so that rule has nothing new to cover here). A neighbour row opens the
neighbour with the draft parked (Q3). Ids on neighbour rows follow the main list row (Q4, RW-4). Compact History keeps the full view as its
drill-in (Q5). The existing inventory rows, nothing in `packages/` (Q6). The probes are this unit's; the one `drive.mjs` hunk was shown
to the L2 first (Q7).

### Tests and mutants

**Tests (literal values, `apps/electron`).** Full suite on `e1beaeb7`: 41 files, 428 tests, rc 0; on the head, 44 files and 467 tests, rc 0 (Biome 0 errors and `tsc -b` rc 0 on every commit). New: `dependency-lists.test.ts` (ready,
blocked, free, blocked wins, both lists, a done neighbour by its Status, sorting, an edge to a Task outside the snapshot, a patched
snapshot), `dependency-summary.test.tsx` and `test/dependency-layout.test.ts` (the markup, the reason, the hover and focus rule read from
the stylesheet), `task-detail-tabs.test.tsx` (names, counts, selection, the arrows, mounting, the History panel states, `tabSwitch`),
`history-access.test.ts` (22 steps), `history-entry.test.tsx`, and edits to the editor and field tests.

**Mutants (each run alone against a green baseline, the file restored after each).** 18 on the Dependencies lists, summary, stylesheet and the
shared row actions, and 31 on the access steps, the tab strip and the editor and Compact placement: all killed. The three the L3 asked for on
the neighbour rows are among them: the id missing from the row, the row's menu without Copy, the actions always visible.

### Process notes

- **A green-baseline slip.** The first commit's CSS test imported the stylesheet with `?raw`; under the Tailwind plugin that returns an empty string, so
  that head failed one test and its 17 mutants "killed" two they could not reach. I found it on the next full run, fixed it in `6e46f19` (the
  test reads the file with node, as `conflict-layout.test.ts` does) and reran against a green baseline: two survived (blocked wins over ready,
  the shared row's menu item) and are now killed.
- **A regression found by reading the probes before running them.** Removing the standalone Open History button also removed the only way
  into History for a recovery with no Task open. Fixed in `951f7ce`.
- **Two more found before the first window.** The details probe still expected Attachments among the Wide Details rows and read the reveal
  geometry from them (`973ca47`); a History tab change that carried no DOM event read nothing and stayed on "Loading History…" (`e1beaeb`).
  The probes run from the build clone, so each probe fix rebuilt the clone.
- **Shared file.** `design/audits/c16/tools/drive.mjs`: the rewrite branch now drives the tab flow and shoots under c16's reference names
  (+8 −3, approved by the L2, 12:46).

### Cross-line

Oracle Scenario `m48-electron-task-history` clicks "Open History" and is already stale (it names "Add task"; P2 `23cdb7ef`); the L2 added the
tab flow to that Task's scope. It was not rerun.

### Fix round 1 of 3 (UI reviewer 13:22, L3 rulings 13:23, L2 relay 13:24; plan approved 13:26)

The reviewer passed the tab placement and accepted the disabled graph arrow, the disabled `Add dependency` and the lists below the first screen
in Wide. Six changes were asked for, in this order of commits on the branch:

| Ask | Commit | What it does |
| --- | --- | --- |
| R1 | `2b46711`, `7f82a6b` | Every History entry in the tab, the full view and the Compact drill-in draws, read-only, what the History read already carries: the actor ("by owner"), the time, each field's before (struck through) and after, the Task's own creation (Title, Priority), the status change, "Added: X depends on Y" lines, attachment lines, the refusal's witness or violations, a timeline rail with a dot per entry (destructive for a rejection), and a "Created" date stat in the full view. `history-content.ts` is pure: lines are data, the components draw them. Revert is drawn disabled with "Not available yet" on the entries c16 offers it for (committed, not already reverted). A Task other than the viewed one shows its title as the entry's subject. |
| L1 | `7f82a6b` | The disabled graph arrow is bare and muted like History's (transparent, 55% opacity), the editor's disabled fill only on hover and keyboard focus. |
| L2 | `7f82a6b` | Neighbour rows are ordered by Task id ascending (byte order), one function (`byId` in `dependency-lists.ts`) for Wide and Compact. This is not c16's "edge list order": the synced edge order is unstable (the bootstrap read has no `ORDER BY`, patches append), so using it would reorder rows between reloads. The server's own incident order is `ORDER BY dependent_id, blocker_id`, that is the neighbour id ascending, so the client sort agrees with it. L2 accepted this rule. |
| R3 | `8741c00` | Both Compact drill-ins (Dependencies, History) use c16's header: "← Task title" on the left, the section's name on the right, then the … menu, replacing the field-chip row and the full view's Back/HISTORY/title/id stack. The id with Copy stays one press away in that menu (RW-4; the app's in-memory copy, never the system pasteboard). `sectionHeading` (pure) names the back label, the title and the section. |
| R2 | `3f519a2` | In Wide "Open History view" keeps the Task's detail panel on the right with the History tab on show and puts the full record in the main pane (c16 `history/full`): the Shell has a `record` slot (Wide only), the list stays mounted and hidden under it, the details stay. Compact is unchanged (the view takes the window; the Shell stays under it). `historyPlacement` says where; `tabForView` puts the History tab on show when the view opens beside the details. |
| E1 | `ea4a9cb` | The audit driver captures RW-4's neighbour-row states (below) and asserts R2 and R3 in the states it reaches. |

**E1 frames (rewrite only, no candidate counterpart).** Wide Light, Dependencies tab scrolled to Blocks: `dependencies/rows-rest` (no id drawn),
`rows-hover` (pointer over the first row: id and Copy), `rows-focus-menu` (keyboard focus on the row's menu button, ArrowDown opens it: id and
Copy drawn, the menu open with Copy Task id). Compact Dark: `dependencies/rows-menu` (a neighbour row's menu open with Copy Task id, in the
Dependencies drill-in) and `history/menu-open` (the History header's menu, as an extra).

**Probes** (`f194d03`, a static read, then run in the window): the History rows' reader took the first `<p>` as the refusal and now takes the first
paragraph without a class (the entries open with an actor line); R2 made three Wide expectations rot (the list and the editor asserted hidden, the
opener asserted unfocusable, the record asserted full page width) and Wide now expects the list hidden, the editor and Save changes visible, the
record left of the details and the two filling the page, the arrow beside the record usable; R3 removed the Compact header's id button, so the
radius check names the header's menu; the controlled probe's stats are four names. New assertions: every entry names who did it; the creation says
Title and Priority; an edit says its Description; Revert is disabled with the reason; Wide's stats end with Created in the viewer's format. These are
fix-round-1 changes, not P2 006fa67f's (those are `72a5ca3`, `2e5ca80`, `64c4aa7`).

**Tests and mutants for the round.** Biome 0 errors and `tsc -b` rc 0 on every commit; the Electron suite is 44 files / 467 tests on the head.
Mutants run one at a time on a green baseline, the file restored after each: `history-content` 20 (3 survived the first run and each got a test, all
killed), entry wiring 13 killed, R3 17 (15 killed), R2 15 (10 killed). Survivors, stated:

- R3 H16 (field chips drawn in a section view) and H17 (a section's Back leaves the editor): a section view needs a click to reach and the renderer has
  no DOM test environment. Killed natively instead by `assertDependenciesSection` and the Back step of `drive.mjs`; not run as mutants.
- R2 P14 and P15 (the Shell wrapper hidden in Wide; the Shell given no record): native assertion `assertRecordBesideDetails`. P14 was run through the
  window as the one representative mutant (result below). P15 is covered by the same assertion and the flow's own Back click, not run.
- R2 P12 and P13 (the editor told that the view is open; the editor acting on it): not killable by the captures. The arrow that opens the Wide view exists
  only on the History tab, so that tab is already selected when the view opens; the forced selection shows only after a Compact to Wide resize, which no
  capture does. `tabForView` itself is killed by unit tests (P8 to P10). R2 P5 (the record drawn while Settings is open): no step opens Settings with the
  view open. L2 accepted these three.

**Process notes for this round.** The message of `8741c00` says the probes test a section's Back press; that was wrong when written (the check is in `drive.mjs`),
and the commit message of `3f519a2` counts 468 tests where the suite has 467; neither was amended (standing order). `7f82a6b` carried a Biome
`noArrayIndexKey` error that `8741c00` fixed. The static read of the probes found four rotted expectations before any run, which is what the L2 had asked for after
the first windows each stopped on one.

**Gaps (listed, never invented).** Credential actor names are not available (a credential id is cut to 8 characters, the whole id on hover; the History read
carries the bare `actor` string, not the kind of credential, so "by 6cd4da79" cannot say token or session; PLATFORM's P2 `d2546c83` adds `actor_kind` and `actor_label`
and P2 `fd2230fc` draws them; M5-7 and M7-2 own names). Revert is disabled with "Not available yet": the server's revert endpoint exists, client-core has no caller. Dependency titles are today's titles
from the live snapshot (the id when the snapshot does not hold the Task). Attachment targets are never drawn and History has no reveal for them (a hidden
value). External id changes are masked ("External id changed"). `next_occurrences` and `TaskReverted` before/after are not itemized. The Oracle
Scenario `m48-electron-task-history` is stale and was not rerun.

### P2 006fa67f: the scratch-app probes' rotted expectations

The probes (`task-details-stock`, `task-stock`, `task-stock-tokens`, `auth-controlled`) had not run against this UI for days, and each window stopped at the
first expectation that no longer held. None was caused by round 4; each is fixed, with the commit that carries it:

| Rot | Fix |
| --- | --- |
| The seed pinned a stale contract id, document sha and operation count | `2a84c5c`: the seed takes the contract id from `@todo/contract`, the document sha from `packages/contract/openapi.json` and the operation count from the served document; `auth-contract.test.ts` proves it fails when the server's contract differs (3 mutants killed) |
| Details rows read "November 25, 2026", the zone, "—" and an Attachments row | `72a5ca3`: "November 25", "November 24 at 9:00 AM", "OnceCreate Series…", no Attachments row in Wide (it is the first tab) |
| An old conflict panel flow ("Resubmit changes") | `72a5ca3`: Review conflict, Keep all mine, Save resolution (the Conflict resolution view of P1 6886134b); one row of the interaction list removed |
| The radius check counted the round task check | `2e5ca80`: `.task-check` is excluded, as the editor's own controls already were |
| The contrast helper read an opaque fill under a translucent control | `64c4aa7`: the helper paints every layer behind the control on a canvas |
| After the Compact steps the probe clicked Copy Task id in a drilled Title field, which shows the field alone and no id record (`756c73b`); `details()` asserted the Wide shape for the Compact stage | `912b3af`: All fields first; Compact keeps Attachments as the last Details row and has no tab strip |
| Closing the editor parks its draft (`756c73b`), so the Task reopens with the Priority the Compact steps set (P2), not P1; Compact drills one field at a time | `27b301c`: `details()` takes the Priority on show; the Compact revealed-controls check names Reveal Release notes; the shared value column is a Wide check |
| Compact opens on the question with every field hidden, so the Title textbox is not in the accessibility tree; Escape there is a Back (I07 compactBack), and only Discard changes is a cancelDraft (I09) | `6cd2444`: the stock probe waits for the region "Edit task"; the closing witness expects the Back |

Fix round 1's own changes to the probes (R1 to R3: the entry content, the Wide record beside the details, the Compact header) are in `f194d03`, `ab08f28`
and `7d57a13` and are described above.

### Probe windows

Each window ran on a clean-clone build with a scratch HOME and the section 5 sandbox profile, one run, stopping at the first failure, with a closing census
(14310 free, no leftover process or scratch root, binary hashes unchanged). No candidate 15 binary was involved in any of them, and the Keychain watch
reported no notification each time (one macOS system process, `Keychain Circle Notification`, logged a launchservices cache line once; the harness verdict was clean).

| Window | When | Result |
| --- | --- | --- |
| 1, 2 | first pass | stopped at the seed (the stale contract pin), then at the Details rows: `2a84c5c`, `72a5ca3` |
| 3 | 13:19 | both capture runs rc 0, so the first board exists (14 pairs, 28 images); `task-details-stock` stopped on the round task check's radius: `2e5ca80` |
| 4 | 13:21, probes only | stopped at the contrast helper: `64c4aa7` |
| 5 | held | fix round 1 began; superseded |
| 6 | 13:58 | capture runs rc 0 twice with every new native assertion; **mutant R2 P14 rc 1, killed by the Wide history/full assertion**; `task-details-stock` stopped on its own stats check (Wide's stats now end with Created): `ab08f28` |
| 7 | 14:02 | capture runs rc 0 twice on the final driver (the RW-4 frames assert the id hidden at rest and drawn on hover and focus); this window's captures are the board (14 pairs and 6 rewrite-only frames, 34 images); `task-details-stock` stopped at the Copy click in a drilled Title field: `912b3af` |
| 8 | 14:07, probes only | the whole History section passed (Wide and Compact), then stopped at `Wide, at rest`, Priority P2 against P1 (the parked draft): `27b301c` |
| 9 | | superseded by window 10 before it ran (`6cd2444`, the stock probe's Compact steps) |
| 10 | 14:18, probes only | `task-details-stock` passed to its end (`renderer-proof-passed`, Electron exit 0), then the runner stopped copying a capture into `.scratch/evidence`, a folder the build script did not make (it made only `.scratch/bin`; windows before this never got that far). **Rerun** (14:19:52 to 14:20:07, the folder made in the build clone, nothing pinned changed): **all four probes rc 0**: `task-details-stock` 14:19:58, `task-stock` 14:20:01, `task-stock-tokens` 14:20:04, `auth-controlled` 14:20:06 |

**Window 10 on the head.** Build: a clean clone at `6cd2444` (the product source is that of `3f519a2`; the later commits are tests, probes, the audit driver and this
report). Closing census at 14:20: 14310 free, no scratch root, binaries unchanged (todo `6f64bf3a…`, todo-server `a583c084…`, Electron `113960c9…`); the Keychain watch
reported no notification. The first start's stop was the runner's missing evidence folder, not a verdict on the probes; it is the reason this report names the folder, so the next
window's build script makes it.

**Board:** `.scratch/r4-evidence/round4-board-f1.html` (untracked scratch), from window 7: 14 candidate and rewrite pairs (28 images) and 6 rewrite-only frames
(`dependencies/rows-rest`, `rows-hover`, `rows-focus`, `rows-focus-menu` in Wide Light; `dependencies/rows-menu` and `history/menu-open` in Compact Dark), 34
images, none missing. The UI reviewer's verdict on it (14:08): visual PASS for R1, R2, R3, E1 and L1, with L2 accepted; one non-blocking note, the opaque
"by 6cd4da79", which stays a listed gap (below).

### Not done in this round

The Dependency graph (P1 `4d661598`) and add and remove a Dependency (P1 `8ee817a3`); Revert (drawn disabled: the server's revert endpoint has no client-core
caller); the kind and name of a credential actor ("by 6cd4da79" is opaque; the reviewer asked for the kind: PLATFORM adds `actor_kind` and `actor_label` to
History entries in P2 `d2546c83`, and the Electron line, P2 `fd2230fc`, follows once it lands); a native check that the History arrow's loading span meets
its Budget on a held read.
