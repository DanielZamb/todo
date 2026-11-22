# Electron design references

[Open the ten side-by-side audit boards](audits/c16/index.html). Each board pairs genuine native captures at the same viewport and appearance, scores the nine meaningful-ui review questions, and links to the design and implementation lines that explain the result. Select a state or open either image at its original resolution.

Candidate 16 at `1a4448eb` is the visual reference. The shipping baseline is `166e900a`. The Recurrence board also shows the held product at `576118e0`. The same fixture has 16 open Tasks, one completed Task, one weekly Series and real Dependencies. Each product used its own private Store. The base contains 190 frames: 162 from the audit and 28 of the Dependency dialog (the resting dialog in all four appearances and five states in Wide Light and Compact Dark, P1 8ee817a3, [Dependency dialog board](audits/c16/dependency-dialog.html)). A separate 96-frame supplement covers planning, empty Personal Inbox, interrupted History, offline drafts and a second competing edit. The ordinary screens have Wide and Compact captures in Light and Dark. Interruption and second-Conflict captures use Wide Light and Compact Dark. [Base manifest](audits/c16/capture-manifest.json) · [Supplement and observations](audits/c16/state-supplement/README.md)

## Locked designs

The five desktop Series images carry the owner's original design lock. The other captures establish the reference for visual review under the design-fidelity ruling. Compare future changes to the same screen, width, appearance and fixture. Where a capture and a written rule disagree, follow the written rule and record the observed difference.

| Screen | Reference | What to compare |
| --- | --- | --- |
| Create Series and Series recurrence | [Five approved desktop originals](reference/c16/locked-series/) · [Series board](audits/c16/recurrence.html) | Pattern glyphs, the rhythm sentence and counts, the twelve-week grid or monthly ribbons, skipped months, and the next five dates. In Compact each pattern takes a full row. |
| Task list and planning | [Candidate captures](reference/c16/list/) · [Task list board](audits/c16/list.html) | Two-line rows, weight, priority and date colors, Energy, Dependency cues, selection, headings and counts. |
| Editor | [Candidate captures](reference/c16/editor/) · [Editor board](audits/c16/editor.html) | Headline, lead field, property groups, saved or dirty footer, and question-first Compact editing. |
| Details | [Candidate captures](reference/c16/details/) · [Details board](audits/c16/details.html) | When, Details and Effort groups, segmented pickers and room around the active field. |
| Conflict | [Candidate captures](reference/c16/conflict/) · [Conflict board](audits/c16/conflict.html) | Version fork, the two titles, choice and result in a dedicated view. |
| Sign-in | [Candidate captures](reference/c16/sign-in/) · [Sign-in board](audits/c16/sign-in.html) | Reading order, field grouping, empty submit state and theme. |
| Profile menu | [Candidate captures](reference/c16/profile-menu/) · [Profile menu board](audits/c16/profile-menu.html) | Active Profile, grouped navigation and the destructive action. |
| Search | [Candidate captures](reference/c16/search/) · [Search board](audits/c16/search.html) | Title highlights, spotlight reasons, row signals and recovery from zero results. |
| History and Dependencies | [History captures](reference/c16/history/) · [Dependency captures](reference/c16/dependencies/) · [History and Dependencies board](audits/c16/history.html) | Wide detail tabs with arrows to full views and Compact drill-ins. |
| Dependency dialog | [Dependency captures](reference/c16/dependencies/) · [Dependency dialog board](audits/c16/dependency-dialog.html) | A modal dialog: the Task and direction in its title, a flat Depends on / Blocks pill, a filled search box, rows with the Status and Project, and a footer with Batch… and Close. States: a search with a match and with none, Blocks, a row mid-write, and a refused write. |

## Findings for the first five repair rounds

1. **Task rows and selection.** The shipping title span measured 650 across all five sampled Tasks. Reference weights varied with Energy and relationship state. Both lists already have a 10px gutter. Restore the 58px row, five-bar meter, ordered metadata, importance and overdue rings, blocked and closed cues, and remove the green leading stripe. [Task list board](audits/c16/list.html)
2. **Pane header and toolbar.** Restore the eyebrow date, pulses, Compact, More, Quick add, Filters and Order, then the section counts, Projects and footer. Today exposes a genuine discrepancy in the references. Candidate 16 shows the shared Task twice and the rewrite places it under Due today once, as STATES.md specifies. [Planning comparison](audits/c16/list.html#state=today) · [State matrix](reference/c16/rules/STATES.md)
3. **Editor and Details.** Lead with the Task and give its field, planning groups and save state a visible order. The current task id, Copy and generic heading take prime space in Compact. [Editor board](audits/c16/editor.html) · [Details board](audits/c16/details.html)
4. **Series.** The held build displays the correct weekly rule and start date. It still needs the locked pattern controls and rhythm display. For the fixture, the reference shows four active days per week, three free and 45 Occurrences across twelve weeks. [Series board](audits/c16/recurrence.html)
5. **History and Dependencies.** DESIGN.md specifies a first-level tab in Wide and an arrow to the deeper view. The prototype implements both. Shipping goes straight to full History and has no Dependencies entry. Compact requires both drill-ins. [History and Dependencies board](audits/c16/history.html) · [Detail panel specification](reference/c16/rules/DESIGN.md#detail-panel)

The interruption and conflict receipts also distinguish recovery behavior. Candidate 16 disables Save after disconnection but leaves Loading History on screen. Shipping settles the read to Could not load History and leaves Save enabled at the sampled point. In the second-conflict fixture both builds resolve at Version 5. Candidate 16 records refusals from Versions 2 and 3. Shipping receives Version 4 and submits against it. [State supplement](audits/c16/state-supplement/README.md)

## How to read a score

**Meets** means the captured behavior or appearance satisfies the cited rule. **Partial** means the observation covers part of it. **Gap** names a visible or source-confirmed omission. **Unverified** identifies a claim the capture cannot establish. **Not applicable** marks a question outside that state or viewport. The scores apply to the displayed comparison and the scoped source evidence. They carry no parity or owner-use credit.

[Design](reference/c16/rules/DESIGN.md) · [Tokens](reference/c16/rules/TOKENS.md) · [States](reference/c16/rules/STATES.md) · [Capture and reproduction notes](audits/c16/README.md)
