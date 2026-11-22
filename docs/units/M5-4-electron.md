> Superseded by design round 3 (P1 c9b2fe44, [docs/units/P1-electron-design-fidelity.md](P1-electron-design-fidelity.md), Round 3): the read-only dialog described here was replaced by the locked Series editor.

# M5-4 Electron live Series rule

Slot 2 starts at main `1d39853958764d64870b8ed2c1949f215c0bed47`,
tree `e5238d97d32d0d8ed6769fcb5dcaccbe2a266d13`. The stock CLI
proof and its separate frozen packages remain in [M5-4 CLI](M5-4-cli.md).

## Authorized rule and presentation

TaskWorkspace selects the current Task and calls `seriesRuleForTask` on
the same authorized `ProfileSnapshot`. The descriptor-driven Recurrence
row and dialog both receive that selected rule. The row keeps its
Occurrence date and uses the same preset name as the dialog. The
literal RFC 5545 rule is in the dialog's named row. The dialog also
shows the Series start and any excluded dates. A rule that falls
outside the existing presets shows **Custom rule** and the named
**Rhythm** text “A custom rule, shown as it falls.”

The design source in candidate 16 is
`1a4448eb9838989ac479eebe89021cf29548bdf0`.
`apps/electron/src/renderer.tsx:1835–1840` supplies **Series** and
**Once** in the compact chooser. Its desktop and compact editor
controls use **Edit Series…** and **Create Series…**
(`:4202–4221`, `:4388–4412`).
`apps/electron/src/recurrence.ts:55–91` supplies the preset
classification and **Custom rule** fallback. The candidate dialog
keeps the literal custom rule in **RFC 5545**
(`apps/electron/src/recurrence-dialog.tsx:245–276`).
The custom Rhythm sentence comes from
`apps/electron/src/recurrence-rhythm.tsx:74–93` and is rendered in
the named Rhythm region at `:268–272`.
The rewrite's view uses the current Bootstrap or Patch rule and
keeps the existing inspector structure and ui-sdk dialog behavior.

A sibling Edit replaces the rule in the open dialog without
changing the selected Task. A Series removal closes the dialog and
returns focus to **When** when the Recurrence action disappears.
Escape and Close return focus to the action while it exists. The
existing editor draft stays local through these actions and through
a Compact Back followed by reopening the same Task. Profile
retirement is handled by the existing keyed workspace and scoped
selector. Reset and the supported legacy keys retain the client-core
rules. [Workspace](../../apps/electron/src/tasks/workspace.tsx) ·
[Details](../../apps/electron/src/tasks/task-details-values.tsx) ·
[Dialog](../../apps/electron/src/tasks/series-recurrence.tsx) ·
[Selector](../../packages/client-core/src/profile-store.ts).

## Stock Electron evidence

Each run used a separate verified stock server, a private scratch
HOME and Store, an ephemeral listener, and a stock main, preload and
renderer. The protected driver used the existing §5 controls, in-memory
credential and clipboard, and the three-signature A.6 watch through
drain. The stock sibling calls went through HTTP with served
OpenAPI validation. The raw Bootstrap was followed by the Series
upsert and removal Patches. The successor's entire HTTP Task,
Version 1, Occurrence id and April 2, 2026 date stayed the same.
The Series start in each dialog was April 1, 2026.

The initial renderer source was
`6d7b4c978e47204730f607e6ecac4ec019c45a60`, originating from
the integrated CLI main. Its non-showing run at 54816 exited 0
and produced ten Wide/Compact captures. The single showing review
at 55437 used the same caller and package and the established
`showInactive` entry. The app reported `visible: true`. HID idle
was 486.27–492.79 seconds and the frontmost bundle and PID matched
at the four sampled boundaries through drain. The caller and
supervisor exited 0 at 19:40:09 UTC−05 on 2026-11-21. Native exit
1 was the deliberate external-navigation refusal after the ten
captures. Both runs had A.6 counts 0/0/0, ten empty groups, three
closed ephemeral listeners and one removed root each. This review
shows the earlier Details presentation. Its raw proof and ten PNGs
remain frozen in `window-1/`.

The corrected renderer source is
`576118e092b4260be70873456c393cb977241416`, tree
`a6af31b5fe2c630fc19a5c4a05e7d31098f3cb88`.
It used the original verified CLI, server, Engine and Electron
runtime with a separate renderer package and caller. The protected
non-showing run at 56195 exited 0 at 19:46:48 UTC−05 on 2026-11-21,
with A.6 counts 0/0/0 and an outside census of ten empty groups,
three closed ephemeral listeners and one removed root. The original
showing receipt stayed byte-identical.

Both corrected surfaces matched the candidate labels below. Each
dialog exposed the literal rule and its Series start. The Details row
kept the readable label and the Occurrence date. Both custom shapes
exposed the literal Rhythm sentence. The Compact dialog stayed open
for the COUNT=3→5 upsert. The Wide dialog closed on detach while the
same Version 1 successor and its draft stayed present.

| Rule value | Label |
| --- | --- |
| `FREQ=DAILY` | Daily |
| `FREQ=WEEKLY;BYDAY=WE,FR` | Weekly on chosen days |
| `FREQ=DAILY;COUNT=3`, then `COUNT=5` | Custom rule |
| `FREQ=DAILY;UNTIL=20260420` | Custom rule |

The corrected Wide and Compact captures are 1100×718 and 393×426
CSS pixels at 2×. The full renderer manifest identifies the compiled
bundle, stylesheet, caller, package and all ten PNGs.

| Frozen record in `.scratch/evidence/M5-4-Electron/` | SHA-256 |
| --- | --- |
| Initial non-showing `headless-4/SHA256SUMS` | `69c12485cf200f4d2f45e4846dd6a76e4ac58e0b8d31971976876e2ebe9b6ac5` |
| Showing `window-1/SHA256SUMS` | `e398e51c17d47acce1f48ffc09dfa5f9b10e111a112be8bbbe8aec223389fbdb` |
| Showing raw AX and HTTP `window-1/electron-driver.jsonl` | `5977ec114e8b3c801593264b6cd99bde570e853ebc3ae7fc536a6b5a58a83698` |
| Showing census `window-1/census.json` | `831e56bb42b8450dfa0ba5b5a1d04d240e5f7b03555e931a3730f55535c67fd2` |
| Corrected package receipt | `3d397ea014e52e6ba2ebc8d40917e96e2018400ad40acdf5d7234a79beb71324` |
| Corrected caller | `890479a2bb37764d8ee411559d359256162bfaf75db137bc806813bd5cf09979` |
| Corrected `headless-6/SHA256SUMS` | `bac0d5f981351494efddb8ab95f01b82db8c259cb155e49e95199783a4cc207a` |
| Corrected raw AX and HTTP `headless-6/electron-driver.jsonl` | `92bad57baa329141d7baa4467ff23861da1509b41741e4acd2140113b7e60646` |
| Corrected census `headless-6/census.json` | `b1f3b93b6afb8d454e89e2e60706f640cb51d009ca53c65a34f71ea098d868a2` |

## Checks and sensitivity

- The renderer typecheck, four Task Details tests and three focused
  client-core Series tests exited 0.
- Removing the legacy rule from rendering failed the focused test.
  Restoring the raw RFC value to Details failed the absence assertion.
  The isolated focused runs exited 1.
- The initial protected freshness mutant froze the rule in the
  mounted view. After the live upsert, the open dialog returned
  COUNT=3 where the caller expected COUNT=5. The retirement mutant
  left the dialog open after the removal Patch and failed the native
  AX absence check. Each caller exited 1 on its selected assertion.
  The collector exited 0, both private bundles were released, and
  each outside census found ten empty groups, three closed ephemeral
  listeners and one removed Store root.
- Early private caller receipts remain alongside the passing proofs.
  The first three setup failures came from the private contract id,
  HTTP write reply shape and duplicate Task titles. The first
  corrected caller matched **Custom rule** globally. Its follow-up
  checks the label in the dialog's AX subtree and in the Details row
  separately.
- The report head's author clean-clone receipt is stored in
  `report-gate.log`, with its exit and outside census beside it.
  L2 owns the independent exact gate and integration.

## Spans, Budgets and proof levels

The dialog uses the existing I17 `openSeries` and `closeSeries`
categories and records input, `layout_complete` and completion.
The existing Budget targets are 20 ms median and 300 ms p99.
The stock samples establish the event shape. A paired timing study
was outside this slot. There are no new dependencies, domain files,
transport changes or CLI friction entries.

The photographed row and dialog show the rendered presentation.
The live stock AX, HTTP and Patch evidence and the sensitivity runs
establish the behavior. Owner use remains open. The corrected
presentation has its own non-showing proof and is available for
L3's next scheduled review. Series screens and editing follow their
separate briefs.
