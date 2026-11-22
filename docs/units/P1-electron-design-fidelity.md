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
`3344fa9f` (tree `83b865ce`); `78718da5` is one CSS selector fixed after the
last capture.

[Boards](../../design/audits/c16/round-2/index.html) ·
[Manifest](../../design/audits/c16/round-2/manifest.json) ·
[Frames](../../design/audits/c16/round-2/frames/) ·
[Capture tooling](../../design/audits/c16/round-2/README.md).

### What changed

- **Wide editor.** The headline and its context come first. When, Details and
  Effort are drawn from the ADR-0016 descriptors with the `--apart` rhythm,
  candidate 16's weights and spacing, Priority and Energy as segmented pickers,
  the Task id with Copy, and a pinned footer that says Saved · Version N,
  Unsaved changes · ⌘S, Saving… or Read only while offline.
- **Compact.** It asks “What do you want to change?” in two columns, each option
  showing its current value. A choice shows that field alone with a field
  toolbar and Back. The draft, the drill and the opener live in one reducer
  (`task-editor-state.ts`); every field stays mounted, so a resize keeps the
  draft and the drill.
- **Writes.** Priority and Energy edit the draft and write through `editTask`
  at the draft base's Version, or the Conflict's. Pressing the checked Energy
  step again writes `energy: null` (candidate 16 renderer.tsx:4440).
- **Row Copy.** One live region and one visible confirmation, whether the menu
  is open or closed.
- **Ids.** The id with Copy is always drawn, in Wide and Compact.
- **Profiler.** `packages/profiler` gained I08 `openField` and `fieldBack`
  (commit `6f632b58`, profiler only, granted by the L3).

### Native intervals

All times are UTC−05 on November 21, 2026, with the protected supervisor
(scratch Store, in-memory credentials, A.6 log watch armed before setup and
drained after, HID idle and foreground checked, one non-showing Electron).
Every interval had A.6 matchCount 0 and voidCount 0, supervisor groups
remaining 0, 14310 empty and the foreground app unchanged afterwards.

| Interval | Time | Build | Result |
| --- | --- | --- | --- |
| A | 23:27:59–23:28:13 | After `2bf3f64`, Wide Light | exit 0, smoke of the journey, superseded |
| B | 23:29:38–23:30:04 | After `2bf3f64`, Wide Dark, Compact Light | Compact Light exit 1: **found** focus loss after Save, fixed |
| C' | 23:31:47–23:32:40 | Before, four appearances | all four exit 1 on my caller's last step; frames not published |
| F1 | 23:39:44–23:40:27 | After `15c472b`, four | exit 0, superseded |
| F2 | 23:41:01–23:41:39 | Before `e41519c9`, four | exit 0, **published** (28 frames) |
| F3 | 23:42:24–23:42:25 | `task-details-stock` probe | exit 1, stale pin, see Skips |
| F1' | 23:47:14–23:47:56 | After `3344fa9f`, four | exit 0, **published** (30 frames) |

The Before frames come from a rebuild of `e41519c9`, byte-identical to the
earlier before-dist (`diff -rq` empty). Every frozen hash (dist, server, CLI,
Engine, runtime, Driver, supervisor, seed, fixture, caller) is in the local
freeze receipts and was re-hashed before each launch.

### Proof levels

- **Looks right in a capture.** 30 After and 28 Before frames. I viewed 21 of
  the 58 individually at full or reduced size: 17 After (Wide rest Dark, dirty
  Light, picker Dark, saved Light, focused Dark, Copy open Light and Dark, Copy
  closed Dark; Compact rest Dark, dirty Light, picker Light and Dark, saved
  Light, Back Light, focused Dark, Copy open Light, Copy closed Dark) and 4
  Before (Wide rest Light, Compact rest Light, Copy open Light, Compact dirty
  Dark). The other 37 are the same state in another appearance and were not
  individually viewed; they are covered by the assertions below and by the
  recorded geometry. The L2 and the UI reviewer score the boards.
- **Logic passes.** `pnpm check` rc 0 three times, apps/electron 107 tests,
  50 mutants, and the Round 2 caller's assertions in the real app.
- **Used for real.** Not shown. Only the owner or a hands-on pass shows it.

### Asserted in the real app (F1', all four appearances)

Opening focuses the editor region, not the title. The header draws
“Version 2”. There is no External id row and no Cancel button. When reads
“November 21” and “November 21 at 10:00 AM”. Save at rest has the foreground
colour with `aria-disabled`. Discard changes appears in the Task actions menu
only while dirty (status changes disabled) and a reopen shows Saved with the
saved title. Save keeps focus after saving. Energy writes at Versions 3, 4, 5
read back through the public API as 2, none, 4. One Priority press, one Energy
set and one Energy clear each make exactly one Interaction. Copy: one live
region, one visible confirmation, the full UUID in the open menu, contrast
14.57:1 in the menu and 19.81:1 in the row (Light), one announcement across
open and close, focus back on the trigger. Compact: nine 64 px cards, the
Version in the menu, Back focus on the last field visited, and in the Wide
appearances a real-window resize that kept the draft and the drill.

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
bar lacks the Search parent (known gap). Red is not used in the editor; amber
marks P2 and the unsaved dot, purple P1. Colour and contrast were measured only
for the Copy states, Save and the primary text, not for every label.

### Findings, ranked by impact

1. **Focus dropped to the page after Save** (found by the Compact Light caller
   in interval B, fixed). Save disabled itself when clean, so the focused
   button left the tab order and Escape did nothing from the footer. Save is
   now `aria-disabled` and refuses the press (tested); Escape and ⌘S hold
   anywhere in the editor.
2. **Compact drill showed a History row under a single field** (found while
   inspecting the F1' frames). The hide rule lost on specificity to
   `history-view.css`. Fixed in `78718da5`; the caller now asserts it; **not
   captured natively**, so the published After frames still show it.
3. **Known gap: the Compact bar's Search field.** Candidate 16 puts it in the
   Compact editor bar (renderer.tsx:3913, field 2135–2163). Its handler only
   sets the shared query and debounces a list refresh (865–875), and the list
   pane is hidden while editing (shell.css:5090, 5231–5235), so nothing visible
   happens until Back. Mirroring it needs TaskSearch's token-input value,
   controller and chip-edit state lifted out of the list slot
   (`apps/electron/src/search/task-search.tsx:105–108`, a 379-line component).
   Out of scope for a design-fidelity round.
4. **Approved gap: read-only fields.** No renderer write path yet. Each would
   write through these contract fields, to be done in M5-7 or M7-2: Dates
   `due_at` and `scheduled_at` (`TaskPatch`, `packages/domain/src/task-input/task.ts`
   line 25), Project `project_id` and `project_name`, Tags `tags` and
   `tag_names`, Estimate `estimate_min`, External id `external_id` (all
   `TaskPatch`), Recurrence the `setRecurrence` endpoint
   (`/profiles/:profile/tasks/:task/recurrence`, `packages/contract/src/http/tasks.ts`
   line 133), Attachments the `/attachments`, `/attachments/detach`,
   `/attachments/label` and `/attachments/upload` endpoints (same file, 226–256).
5. **Native probes not runnable at the base.** `task-details-stock` and
   `task-stock` fail in `apps/electron/test/auth-seed.ts:35` on a stale pinned
   contract id (pinned `89b67d45…`, current `6ba259dd…`, already so at
   `e41519c9`). I edited both for this round's behaviour without a native run;
   the Round 2 caller covers those behaviours in the real app. Follow-up P2
   Task `006fa67f-e695-4692-b013-2b2221e0e89b`. `auth-seed.ts` is untouched.
6. **Deviations from candidate 16 for the reviewer to accept or reject.** The
   year shows only when a date is not in the current year (c16 `timeText` never
   shows one). “Discard changes” in the Task actions menu replaces the Cancel
   button; c16 has no discard (✕ keeps the draft per Task, renderer.tsx
   318–326). Titles are a wrapping textarea as in c16; the harness selector
   `input[name=title]` became `[name=title]` in three files (`9dfdea6`,
   granted).
7. **Smaller.** Recurrence “—” versus c16's “Create Series…” is round 3;
   Attachments versus c16's tabs is round 4; the Version text keeps “open · ”
   as screen-reader text for two harness parsers; `useSyncExternalStore` takes
   a server snapshot so the editor can be rendered in tests.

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

New or extended test files, all `@effect/vitest` with literal values:
`task-row-actions`, `task-editor-state`, `commands`, `task-editor-fields`,
`task-editor-interactions`, `task-title-input`, `task-time` (also run under
four time zones), `task-editor-footer`, `task-editor`, `task-details`, and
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

`pnpm check` on `ad52305` rc 0 in 24 s; on `f09c18f3` rc 0 in 23 s; on
`68277111` rc 0 in 23 s (957 passed, 169 skipped, 0 failed, biome “Checked 901
files”). The 169 skips are the same each time and none is in apps/electron,
client-core, sync, domain, cli or harness: the packaged store, server and
contract suites need their `TODO_*_TEST_*` fixture binaries (PLATFORM line, this
branch changes none of those packages), and the profiler recorder suite (17
tests) needs `TODO_RECORDER_TEST_DYLIB`. I ran that last one for real against
the compiled Engine on the final profiler tree: rc 0, 50 passed, 0 skipped.
The two native probes above are the only other unverified suites.

### Not done in this round

The Series dialog (round 3), History and Dependencies placement (round 4), the
list and shell (round 1), and writes for the read-only fields. The after-capture
History selector fix has no native frame.
