# Candidate 16 fidelity, Round 2

Details and editor hierarchy, plus the Copy feedback carried from round 1. The
candidate reference is `1a4448eb`, the Before build is the round 1 merge
`e41519c9` and the After build is `3344fa9f`. The [boards](index.html) put the
three side by side at the same fixture, viewport and appearance, with the
measured geometry, the deviations from candidate 16 and the known gaps. The
[unit report](../../../../docs/units/P1-electron-design-fidelity.md#round-2-details-and-editor-hierarchy)
holds the checklist, findings, tests, mutants and skips.

## Protected capture

[Prepare](prepare.mjs) stages the approved audit supervisor and Driver in a
private directory, as in [round 1](../round-1/README.md), and adds the
[Round 2 journey](caller.mjs): the Copy states, the editor at rest, focused,
dirty and saved, the Details picker, the Compact question and field drill, and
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
node design/audits/c16/round-2/publish.mjs <before packet> <after packet> <before commit> <before tree> <after commit> <after tree>
node design/audits/c16/round-2/boards.mjs
```

The Before frames are from a rebuild of `e41519c9`. A first Before run captured
every frame and then failed on its last step, so its frames were not published;
the fixed Driver reran them.
