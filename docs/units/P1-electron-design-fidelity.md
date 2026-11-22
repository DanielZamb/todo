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
