# Electron audit state supplement

The base capture is frozen at `1d1c437732fda46116d406f276b41ada1e3964d0`.
[The supplement manifest](state-manifest.json) has independent PNG paths,
native intervals, public state readback and build identities. Both products
use the base fixture recipe and the November 21, 2026 America/Bogota day.

## Rendered planning

All four appearances on both products show Today, Overdue, Scheduled, Inbox
and the empty Personal Inbox. The public Today reads match: Prepare launch
notes appears in both Due today and Scheduled today. The renderer reads show
where each product puts it.

| Product | Overdue | Due today | Scheduled today | Prepare launch notes placements |
| --- | ---: | ---: | ---: | --- |
| Candidate 16 | 4 | 4 | 5 | Due today and Scheduled today |
| Rewrite | 4 | 4 | 4 | Due today |

Each appearance includes separate Today frames at the Due today row and
the Scheduled today group. Both products render four Tasks in Overdue,
six in Scheduled, and three in the Work Inbox. The Personal Inbox has zero
Tasks. The rewrite constructs the disjoint Today groups in
`packages/sync/src/projection/planning.ts`.

## History and a disconnected draft

The protected supervisor pauses the owned service after the normal editor
opens. A click on the real History tab or drill starts its public read.
The screenshot records the loading label before the supervisor disconnects
the paused service. The driver returns to the editor and reads the exact
draft title and Save state.

Candidate's Wide frame has the offline footer and disabled Save. The
History tab continues to say Loading History while a separate error appears.
In Compact, the drill-in still shows Loading History at the end of the
wait. Back to the Task and Title show the draft under Read only while
offline. The candidate updates the History panel on a successful reply in
`apps/electron/src/renderer.tsx:1139`. The observed failure leaves its
History loading state open.

Rewrite displays Could not load History in both checked layouts. Returning
to the editor preserves the draft and Save is enabled at the sampled
point. Reconnect leads to Todo is unavailable. The caller does not submit
a write while disconnected, and the receipt covers the draft through the
return to the editor.

## Second competing edit

A first competing write takes the Task to Version 3. The editor's save from
Version 2 produces a public History refusal. The second competing write
takes the same Task to Version 4 before the user uses the visible resolution
action. The proof records the Version on each attempted edit from public
History.

Rewrite picks up Version 4 while the Conflict panel is visible. Resubmit
commits from Version 4 to 5 and preserves the draft title. History has one
refusal, from Version 2. The choice of the newer Task comes from
`apps/electron/src/tasks/task-editor.tsx:112`.

Candidate 16 resubmits from Version 3 and receives a second Conflict at
Version 4. The new fork shows Version 4 and Prepare final release notes
alongside the preserved draft. Selecting Your change again commits from
Version 4 to 5. Public History records two refusals, from 2 and 3. The
Conflict view uses its returned latest Version until refresh replaces
it in `apps/electron/src/renderer.tsx:1161` and `:1182`.

The first candidate attempts got the second public refusal before the
caller proved the new renderer state. The first Compact History caller
looked for History while the property editor hid all drills. Both sets
remain separate private receipts. The accepted Compact run used All
fields to reach History while preserving the draft.

## Native evidence

All times are UTC−05 on November 21, 2026. The supervisor held the
permanent A.6 watch before setup through drain. All five batches ended
with zero matches, exclusions and voids, the same foreground identity,
and the reserved port clear. The expected disconnect kills were confined
to the owned service groups.

| Private packet | Interval | Supervisor exit | Outside census |
| --- | --- | ---: | --- |
| `supplement-candidate-planning` | 20:33:45–20:34:01 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `supplement-rewrite-planning` | 20:37:01–20:37:17 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `supplement-candidate-transients` | 20:38:00–20:38:15 | 1 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `supplement-rewrite-transients` | 20:38:57–20:39:16 | 0 | 25 groups empty, 4 listeners closed, 4 roots gone |
| `supplement-candidate-transients-retry` | 20:43:28–20:43:46 | 0 | 19 groups empty, 3 listeners closed, 3 roots gone |

The supplement has 96 inspected PNGs. The scoped History and second
Conflict checks use Wide Light and Compact Dark on both products. Save
during the outage and draft recovery after a fresh connection were not
exercised. The exact fixture reads, native outcomes and PNG checks form
the logic witness for this audit. Owner hands-on proof remains open.
No product code, dependencies, domain files, Spans, Budget rows or CLI
friction entries changed.
