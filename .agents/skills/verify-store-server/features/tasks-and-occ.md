# Tasks and OCC

Tasks and OCC verifies the single write path through `store/append`: creating a Task, reading it back, updating it with matching `from_version`, rejecting a stale `from_version` with `409 Conflict` carrying the latest state, recording both committed and rejected attempts in `op_log` History, transitioning status, and soft-deleting with Version confirmation.

## Sub-features

- `task-create-read` creates a Task at `version: 1` (`status: "open"`) and verifies `GET /profiles/:profile/tasks/:task`.
- `task-occ-edit` updates title and priority when `from_version` matches (`1 -> 2`).
- `task-occ-conflict` rejects a stale write carrying `from_version: 1` with HTTP `409`, `exit_code: 4`, and `latest.version === 2`.
- `task-history-audit` confirms `GET /profiles/:profile/tasks/:task/history/with-actors` records both committed operations and the rejected conflict entry (`outcome: "rejected"`).
- `task-transition-delete` transitions `open -> done -> open` (`version` `2 -> 3 -> 4`) and deletes via `DELETE /profiles/:profile/tasks/:task?from_version=4` (`version: 5`, `deleted_at !== null`).

## How to get to it (user POV)

- Every client mutation targets `/profiles/:profile/tasks` (`POST`), `/profiles/:profile/tasks/:task` (`PATCH` / `DELETE`), and `/profiles/:profile/tasks/:task/transition` (`POST`), carrying the `Version` the user or caller observed.
- Callers inspect full audit history at `/profiles/:profile/tasks/:task/history/with-actors`.

## Driving it with verify-store-server

Preconditions:

- `verify-store-server launch --json` succeeded and `doctor` exited `0`.
- An authenticated Owner Session is stored in `<runtimeDir>/auth.json`.

- **Create and read.** Run `bun --no-install .agents/skills/verify-store-server/scripts/verify.ts drive --state <state.json> --feature tasks-and-occ --json`. Driver creates `"Verify task A"` (`POST /profiles/<profile>/tasks` -> `200`, `version === 1`), then verifies `GET /profiles/<profile>/tasks/<id>` returns matching fields.
- **Versioned edit.** Driver patches with `{"from_version":1,"changes":{"title":"Verify task A v2","priority":"P1"}}`. Server returns `200` with `version === 2` and updated fields.
- **Stale CAS refusal.** Driver replays `{"from_version":1,"changes":{"title":"Stale write"}}`. Server returns `409` with `_tag: "Conflict"`, `exit_code: 4`, `latest.version === 2`, and `latest.title === "Verify task A v2"`.
- **History readback.** Driver reads `GET /profiles/<profile>/tasks/<id>/history/with-actors` (`200`) and asserts at least one `committed` entry and one `rejected` entry with `actor_kind: "session"`.
- **Lifecycle and delete.** Driver posts `complete` (`from_version: 2` -> `version: 3`, `status: "done"`), `reopen` (`from_version: 3` -> `version: 4`, `status: "open"`), and `DELETE /profiles/<profile>/tasks/<id>?from_version=4` (`200`, `version: 5`, `deleted_at !== null`).

## Gotchas

- `DELETE /profiles/:profile/tasks/:task` reads `from_version` as a query parameter (`?from_version=<n>`), not a JSON body field.
- Always pass `Content-Type: application/json` on `POST`/`PATCH` bodies or admission middleware rejects with `415 unsupported_media_type`.
- A `Conflict` (`409`) still appends a `rejected` row to `op_log`, advancing `op_log.seq` without changing `task.version`.
