# Dependencies, graph stage, and drag linking

Dependencies and the Graph stage let the user view blockers/dependents, add or remove Dependency edges via picker, batch editor, or drag-and-drop, and inspect the interactive Dependency SVG diagram and Mermaid export.

## Sub-features

- `dep-summary-picker` views blockers/dependents in the `Dependencies` tab and toggles edges in `[data-testid="dependency-picker"]`.
- `dep-batch` opens `Batch dependencies` (`Batch…`) to apply multiple dependency additions or removals atomically.
- `dep-drag` drags Tasks in the list onto compatible targets while refusing self, already-linked, or foreign-Profile targets.
- `dep-graph-stage` opens `[data-testid="dependency-graph"]`, renders SVG nodes/arrows, expands `Graph details`, switches overview mode, and copies Mermaid (`Copy as Mermaid`).

## How to get to it (user POV)

- Open a Task editor and select the `Dependencies` tab (`tab` `Dependencies`).
- Click `Add dependency`, `Batch…`, or `View Dependencies` (`button[aria-label="Open Dependency graph"]` / `View Dependencies`).

## Driving it with verify-electron

Preconditions:

- Profile holds at least two Tasks (`Anchor` and `Companion`), with `Blocker` already blocking `Anchor`.

- **Inspect summary and open picker.** Open `Anchor` in `Edit task`, select tab `Dependencies`, verify `.dependency-summary` contains `Blocker`, then click `Add dependency` (`[data-testid="dependency-add"]`).
- **Toggle dependency edge.** Verify textbox `Search Tasks in this Profile` inside `[data-testid="dependency-picker"]`, click checkbox `Companion`, and wait until `aria-checked="true"` and `[aria-busy="true"]` clears.
- **Open and close Batch dependencies.** Click `Batch…` (`[data-testid="dependency-batch-open"]`), verify heading `Batch dependencies`, then click `Close Batch dependencies` and assert dialog dismissal.
- **Drive Graph stage and Mermaid copy.** Click `View Dependencies`, assert `[data-testid="dependency-graph"]` renders `#graph-stage-title` matching `Anchor` and an `svg`, click `Graph details`, click `Copy as Mermaid`, then click `Close Dependencies`.

## Gotchas

- Picker checkbox mutations wait on `from_version`; wait for `[aria-busy="true"]` to clear before opening `Batch…` or navigating away.
- Drag targets across allowed, already-linked, self, and foreign rows must preserve identical row bounds; verify full relation metadata in accessible attributes.
- Cycle-inducing dependencies are rejected by the server (`dependency-error`) without altering existing graph edges.
