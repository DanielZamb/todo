# Candidate 16 Electron capture

Audit Task `c9b2fe44-9cd4-47d3-948e-26c1303783b0`.

[Capture manifest](capture-manifest.json) lists each PNG and its SHA-256, build,
fixture, native capture interval, viewport, appearance, and target-scoped
public UI observations. Candidate 16 runs the renderer built from
`1a4448eb9838989ac479eebe89021cf29548bdf0`. The rewrite baseline is
`166e900ae7624f2c4c62d16f265e3cf2f9588323`. Held Recurrence is
`56722c3197155c9c6c63052d7eac8a624ec70c2b`, with product commit
`576118e092b4260be70873456c393cb977241416`. The five byte-identical
images under [locked-series](../../reference/c16/locked-series/) came from
the candidate commit and carry their original hashes in the manifest.

## Fixture

The [fixture recipe](tools/fixture.json) uses Work with 16 open Tasks and
one completed Task, three Projects, and an empty Personal Profile. The
Task rows span P1–P4 and Energy 1–5 with estimates. Prepare launch notes is
due and scheduled today and blocks two Tasks. The Series starts tomorrow
and uses a weekly rule. The editor Task has committed History before the
renderer opens it. The Conflict case starts from a new Store with the
same recipe, edits a local draft, then changes the same Task through the
public API before the renderer submits its draft.

The shared day is November 21, 2026 in America/Bogota. The planned fields,
Statuses, Dependencies and planning memberships come from public reads
before each capture. The public Today groups contain four Overdue, four
Due today and five Scheduled today entries. Prepare launch notes appears
in both dated groups, yielding 12 distinct Tasks. Scheduled has six
Tasks and Inbox has three. Profile display casing, generated Task ids
and operation times belong to each run independently.

## Capture boundary

Both sides use Electron 44.9.3 arm64, the owned Renderer target over a
debugging pipe, and 2× content captures at 1280×927 or 393×426 CSS pixels.
The rewrite uses the compiled stock scratch main/preload/renderer behind
a non-showing entry. Candidate 16 uses its compiled production renderer
and a scratch-only verification main and preload. The scratch changes
reuse the M7-8 app I/O policy and inert-blank guard before loading the
app. They set the scratch paths, in-memory credentials and clipboard,
initial theme and non-showing behavior. The rewrite uses the target's
emulated appearance at shell entry and reaches dark sign-in by signing
out of the actual dark shell.

Builds used fresh local pinned sources, frozen offline pnpm installs,
the cached Electron archive and Bun compilation. Each run uses a new
scratch HOME, its own server on port 0, the five §5 controls, the
permanent A.6 watch, and outside frontmost, idle, process-group,
listener and scratch-root receipts. Raw receipts are local. The
publish step verifies capture hashes and PNG geometry, scans the
public receipt and PNG metadata, and copies full-content PNGs after
visual inspection.

## Re-running captures

Build the server, CLI and Electron dist from each pinned source. Use
`TODO_ELECTRON_VERIFY_HOST=1` for the candidate Electron build to skip
app packaging, then run [prepare-candidate.mjs](tools/prepare-candidate.mjs)
on the detached scratch candidate clone and rebuild its verification
entry only. The runner requires its matching pinned Electron runtime,
the selected build's dist, CLI and server, a bundled Driver, a private
evidence folder and the shared local day. Start only after coordinating
the reserved control port. The source tools use the already-installed
pnpm/Bun/Node tools.

```sh
pnpm --dir "$PWD" exec bun build design/audits/c16/tools/drive.mjs \
  --target=node --format=esm --outfile="$AUDIT_EVIDENCE/drive.mjs"
pnpm --dir "$PWD" exec bun design/audits/c16/tools/run.ts \
  "$AUDIT_SIDE" "$AUDIT_RUNTIME" "$AUDIT_DIST" "$AUDIT_CLI" "$AUDIT_SERVER" \
  "$AUDIT_EVIDENCE/drive.mjs" "$AUDIT_PACKET" "$AUDIT_DAY" \
  wide-light wide-dark compact-light compact-dark
```

Redirect supervisor stdout and stderr to `supervisor.jsonl` in the
packet. For the regression audit, each build uses the same checked day.
A later audit date needs a Series start that belongs to the weekly rule
and fresh public proof for both Stores. Run
[the publication tool](tools/publish.mjs) with the names of inspected
private packets to publish accepted frames and update the manifest.
