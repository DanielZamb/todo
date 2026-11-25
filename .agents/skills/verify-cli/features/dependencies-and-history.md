# Dependencies, graph, and history revert

Dependency and history commands manage directed acyclic blocker links (`depend`, `undepend`, `batch-depend`), render graph state (`graph`), inspect per-Task change logs (`history`), and reverse accepted edits (`revert`).

## Sub-features

- `dep-link` adds (`depend --on`) and removes (`undepend --from`) blocker edges with cycle/duplicate detection.
- `dep-batch` applies or dry-runs mixed dependency edge arrays from a JSON file or stdin (`batch-depend --file`).
- `dep-graph` inspects ancestors, descendants, Ready/Blocked status, remaining Energy, and Mermaid diagrams (`graph`).
- `history-read` reads every committed and rejected operation on a Task (`history`).
- `history-revert` creates an inverse operation for an accepted historical sequence (`revert <seq> --expected-version`).

## How to get to it (user POV)

- Run `todo add "Main" --depends-on <blocker-id> --format json`.
- Run `todo depend <dependent-id> --on <blocker-id> --expected-version <N> --format json` or `todo undepend <dependent-id> --from <blocker-id> --expected-version <N> --format json`.
- Run `todo batch-depend --file <path-or-dash> [--dry-run] --format json`.
- Run `todo graph <task-id> --format json|md|mermaid`.
- Run `todo history <task-id> --format json` and `todo revert <seq> --expected-version <N> --format json`.

## Driving it with todo

Preconditions:

- Scratch database has two open Tasks `A` (blocker, Energy `2`) and `B` (dependent, Energy `3`).

- **Add dependency edge.** Run `todo depend <B> --on <A> --expected-version 1 --format json`. Exit code is `0` and stdout JSON reports `outcome: "added"`, `dependent_id: <B>`, `blocker_id: <A>`.
- **Cycle refusal.** Attempt `todo depend <A> --on <B> --expected-version 1 --format json`. Exit code is non-zero (`2` cycle refusal) and `todo graph <A> --format json` confirms no cycle exists.
- **Inspect graph & Mermaid.** Run `todo graph <B> --format json` (verifies `ancestors` contains `<A>`, `ready` / `blocked` status, and `remaining_energy`), and `todo graph <B> --format mermaid` (prints raw Mermaid flowchart text; `--format table` refuses with exit `2`).
- **Batch depend dry-run and apply.** Pass JSON `{"items":[{"action":"undepend","dependent_id":"<B>","blocker_id":"<A>","from_version":2}]}` to `todo batch-depend --file - --dry-run --format json` (exit `0`), then without `--dry-run`.
- **History and revert.** Edit `<A>` (`version: 2`), inspect `todo history <A> --format json` to read the `TaskEdited` operation `seq`, then run `todo revert <seq> --expected-version 2 --format json`. Exit code is `0`, `<A>` restores the prior field value at `version: 3`, and `history` preserves both the original edit and the revert entry.

## Gotchas

- `graph` accepts `--format json`, `md`, or `mermaid` only; passing `--format table` exits `2`.
- `revert` takes an operation `seq` (from `todo history`), not a Task ID, and refuses with `occ_conflict` (exit `4`) if `--expected-version` is stale.
- Cross-Profile dependencies are always rejected; both Tasks must belong to the active `--profile`.
- `batch-depend` writes partial or per-row failure summaries to stdout before exiting with the highest failure code (`2`, `3`, or `4`).
