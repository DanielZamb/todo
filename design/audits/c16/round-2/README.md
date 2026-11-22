# Candidate 16 fidelity, Round 2

Details and editor hierarchy, plus the Copy feedback carried from round 1. The
candidate reference is `1a4448eb`, the Before build is the round 1 merge
`e41519c9` and the After build is `da4dc258`. The [boards](index.html) put the
three side by side at the same fixture, viewport and appearance, with the
measured geometry, the deviations from candidate 16 and the known gaps. The
[unit report](../../../../docs/units/P1-electron-design-fidelity.md#round-2-details-and-editor-hierarchy)
holds the checklist, findings, tests, mutants and skips.

## Protected capture

[Prepare](prepare.mjs) stages the approved audit supervisor and Driver in a
private directory, as in [round 1](../round-1/README.md), and adds the
[Round 2 journey](caller.mjs): the Copy states, the editor at rest, focused,
dirty and saved, the Task id record, the Details picker, the Compact question
and field drill, closing without losing a draft, the Escape-in-menu variants, and
a real-window resize. It records a scratch-clipboard digest, the Task field
readback and an in-page Interaction observer. [Color evidence](color-evidence.mjs)
composites a text node's ancestors to measure contrast. Each interval ran under
the L2's 14310 lease with the supervisor's own controls, scratch Store,
in-memory credentials and A.6 log watch; keep supervisor logs and caller
receipts private. [Publish](publish.mjs) copies inspected frames and the public
parts of each receipt into `frames/` and `manifest.json`, and
[boards](boards.mjs) builds the HTML.

```sh
node design/audits/c16/round-2/prepare.mjs <private dir> <product commit> <before|after>
node design/audits/c16/round-2/publish.mjs <side>,<packet>,<commit>,<tree>,<day>,<appearances|all> ...
node design/audits/c16/round-2/boards.mjs
```

Every published frame, Before and After, is from one clean interval each on
2026-11-22: Before is a rebuild of `e41519c9`, After is `da4dc258` (tree
`b0fdacdf`). Earlier runs that failed a new assertion, or whose caller failed on
its last step, published nothing; see the unit report for each interval.
