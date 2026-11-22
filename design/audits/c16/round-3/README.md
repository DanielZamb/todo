# Candidate 16 fidelity, Round 3

The locked Series design as an editable Series editor: Create Series, Save
Series and Skip Occurrence, the Recurrence row of the When well, and a refusal
that keeps the dialog and its drafts. The reference is the five locked originals
in `design/reference/c16/locked-series/` (Candidate 16 at `1a4448eb` where the
originals have no frame for an appearance). The Before build is `d293d62b`
(round 2 plus the held read-only M5-4 dialog). The After frames come from two
builds, and the manifest names the build of every frame: `33797876` (tree
`11a31be6`, after review fix round 2) for the Wide Light and Wide Dark frames and
the Series and editor conflict journeys, and `5a1cf321` (tree `a524bd9c`, after
fix round 1) for the other appearances and the Create, Save and Skip journeys. The
[boards](index.html) put the three side by side at the same fixture, viewport and appearance. The
[unit report](../../../../docs/units/P1-electron-design-fidelity.md#round-3-the-locked-series-editor)
holds the checklist, findings, tests, mutants and skips, and
[M5-7 Series](../../../../docs/units/M5-7.md) names the journeys proved.

## Protected capture

[Prepare](prepare.mjs) stages the approved audit supervisor and Driver in a
private directory, as in [round 2](../round-2/README.md), and adds the
[Round 3 journey](caller.mjs): the Recurrence row of every stored Series Task
(box and text-range overlap), the stored dialog of each of six Series Tasks
including a custom `COUNT` rule, the Create states and the Starts calendar, the
Compact overview scrolled to the id record, and the write journeys with their
public Task and History readbacks. The seed adds five Series Tasks to the Work
fixture on both builds (derivation in the unit report). Each interval ran under
the L2's 14310 lease with the supervisor's own controls, scratch Store,
in-memory credentials and A.6 log watch; keep supervisor logs and caller
receipts private. [Publish](publish.mjs) copies inspected frames and the public
parts of each receipt into `frames/` and `manifest.json`,
[compare](compare.mjs) measures a capture against a locked original from pixels
into `geometry.json`, and [boards](boards.mjs) builds the HTML.

```sh
node design/audits/c16/round-3/prepare.mjs <private dir> <product commit> <before|after>
node design/audits/c16/round-3/publish.mjs <side>,<packet>,<commit>,<tree>,<day>,<frames|create|save|skip|conflict|editorconflict> ...
node design/audits/c16/round-3/compare.mjs geometry.json <name>=<original.png>=<after.png> ...
node design/audits/c16/round-3/boards.mjs
```

Every published frame, Before and After, is from one clean interval on
2026-11-22: the frames and the ten write journeys of fix round 1 (`5a1cf321`),
the frames on the Before rebuild, and, after fix round 2, six keys on
`33797876` (Wide Light and Wide Dark `frames`; `conflict` and `editorconflict`
in Wide Light and Compact Light, each now in three states: refused, reviewed and
started from the latest Version). A later source replaces the frames and
receipts of the same scene and appearance. Earlier runs, including the iteration frames
used to tune the dialog against the originals, are drafting aids and published
nothing; the unit report lists each interval.

## How "exact" is measured

The originals and the captures are both 2560×1854 at 2× (the same 1280×927
window). `compare.mjs` finds the dialog from pixels, so the original needs no
DOM, and reports After minus original in CSS px for the dialog height, every
left-column landmark (title, description, labels, cards, toggles, Starts,
Depends on), the Rhythm panel, the footer rule, the primary button and the
horizontal extents of the cards and the panel. The bar is 1px. The result is in
[geometry.json](geometry.json) and the tables on the boards.

## Sensitive data

The manifest and boards carry no absolute machine path, credential, window title
or personal name; `publish.mjs` refuses a manifest that does.
