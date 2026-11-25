# Dependencies and SSE

Dependencies and SSE verifies that dependency edges enforce cycle-free DAG invariants and completion blocking under the Writer lock, compute remaining energy and ancestors on `/graph`, and publish ordered Patch envelopes over SSE with `Last-Event-ID` Cursor resumption and Reset on invalid Cursors.

## Sub-features

- `dag-add-edge` adds `Y depends on X` (`POST /profiles/:profile/tasks/:Y/dependencies`), returning `outcome: "added"`, `from_version: 1`, `to_version: 2`.
- `dag-cycle-refusal` rejects `X depends on Y` with `422` (`code: "dependency_cycle"` and non-empty `details.path`).
- `dag-blocked-transition` rejects completing blocked Task `Y` with `422` (`code: "blocked"`).
- `dag-graph-read` verifies `GET /profiles/:profile/tasks/:Y/graph` reports `ancestors` containing `X`, `blocked: true`, and `remaining_energy.energy === 5` (sum of `X` energy `2` + `Y` energy `3`).
- `sse-patch-resume-legacy` verifies live `event: bootstrap` -> `event: patch` with `predecessor === cursor0`, `Last-Event-ID` resume without duplicate Bootstrap, `cursor_invalid` Reset, and legacy `GET /profiles/:profile/events` emission.

## How to get to it (user POV)

- Clients mutate dependency edges via `/profiles/:profile/tasks/:task/dependencies` and read DAG metrics via `/profiles/:profile/tasks/:task/graph`.
- `client-core` syncs live state via `GET /profiles/:profile/patches` (SSE with opaque Cursor `Last-Event-ID`), while legacy consumers read `GET /profiles/:profile/events` (decimal `Last-Event-ID`).

## Driving it with verify-store-server

Preconditions:

- `verify-store-server launch --json` succeeded and `doctor` exited `0`.
- An authenticated Owner Session is active.

- **Seed two Tasks and open Patch stream.** Run `bun --no-install .agents/skills/verify-store-server/scripts/verify.ts drive --state <state.json> --feature dependencies-and-sse --json`. Driver creates blocker `X` (`energy: 2`) and dependent `Y` (`energy: 3`), then opens `GET /profiles/<profile>/patches` without `Last-Event-ID` and captures `event: bootstrap` (`id: cursor0`).
- **Add dependency and receive live Patch.** Driver posts `{"blocker_id":X,"from_version":1}` to `Y`'s dependencies (`200`, `outcome: "added"`, `to_version: 2`) and reads the resulting `event: patch` (`id: cursor1`, `data.predecessor === cursor0`, `data.dependencies.added.length === 1`).
- **Verify cycle and blocked refusals.** Driver attempts `X -> Y` dependency (`422`, `code: "dependency_cycle"`) and `Y` `complete` transition (`422`, `code: "blocked"`), then checks `GET /profiles/<profile>/tasks/:Y/graph` (`200`, `remaining_energy.energy === 5`).
- **Verify Cursor resume and invalid Cursor Reset.** Driver opens a second `GET /profiles/<profile>/patches` request with `Last-Event-ID: <cursor0>` and confirms an SSE comment (`:`) plus `event: patch` (`id: cursor1`, zero `bootstrap` frame); then opens with `Last-Event-ID: invalid-cursor` and confirms `event: reset` (`reason: "cursor_invalid"`).
- **Verify legacy events stream.** Driver opens `GET /profiles/<profile>/events` with `Last-Event-ID: 0` and verifies `200`, `text/event-stream`, `cache-control: no-store`, and committed event frame(s).

## Gotchas

- `POST /profiles/:profile/tasks/:task/dependencies` treats `:task` as `dependent_id` (the blocked task) and payload `blocker_id` as the blocker.
- SSE connections stay open indefinitely (`timeout(request, 0)`); always pass an `AbortController` and abort immediately after capturing expected frames so connections close cleanly.
- Resume tests must target a recent Cursor within the server's in-memory `ReplayCoverage` window (`cursor0` from the same running server), otherwise the server rightly returns `event: reset` (`replay_expired`).
