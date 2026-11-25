# Tasks, quick-add parse, recurrence, and transfers

Task commands create, inspect, edit, transition, delete/purge, parse quick-add text, manage recurring Series Occurrences, and move or copy Tasks between Profiles under optimistic concurrency control.

## Sub-features

- `task-crud` creates (`add`), inspects (`show`), updates (`edit`, `--append-desc`), and transitions (`done`, `cancel`, `reopen`) Tasks with `--expected-version`.
- `task-quick-add` previews parsed drafts via `parse` without writing and creates parsed Tasks via `add --parse`.
- `task-recurrence` attaches a recurrence rule (`--recurrence`), skips Occurrences (`skip`), and updates/clears rules via `edit`.
- `task-delete-purge` soft-deletes (`rm`), previews removed dependencies (`rm --dry-run`), and permanently erases (`rm --force`).
- `task-transfer` moves (`move`) and copies (`copy`) Tasks across Profiles with `--dry-run`, conflict checks, and provenance.

## How to get to it (user POV)

- Run `todo add <title> [--priority P1..P4] [--energy 1..5] [--estimate <min>] [--project <name>] [--tag <name>] [--due <date|instant>] [--scheduled <date|instant>] [--recurrence <json>] --format json`.
- Run `todo parse <text> --format json` or `todo add --parse <text> --format json`.
- Run `todo show <id-or-prefix> --format json`, `todo edit <id> --expected-version <N> [...] --format json`, `todo done|cancel|reopen|skip <id> --expected-version <N> --format json`.
- Run `todo rm <id> --expected-version <N> [--dry-run] [--with-dependencies] [--dependency-fingerprint <hex>] [--force] --format json`.
- Run `todo move|copy <id...> --to <profile> [--dry-run] [--expected-version <N>] --format json`.

## Driving it with todo

Preconditions:

- Scratch session is authenticated (`todo login --profile default --password-stdin`).
- Destination Profile `Archive` exists for transfer checks (`todo init --profile Archive`).

- **Literal vs parsed add.** Run `todo add "Literal #tag @proj" --format json` (keeps title literal) and `todo parse "Ship release p1 #ops @Work due:2026-12-01" --format json` (returns `{generated_at, draft}` without writing), then `todo add --parse "Ship release p1 #ops" --format json`. Exit codes are `0`.
- **Edit and OCC refusal.** Run `todo edit <id> --title "Updated" --append-desc "Notes" --expected-version 1 --format json` (exit `0`, `version: 2`). Re-run with `--expected-version 1`; exit code is `4`, `code` is `"occ_conflict"`, and `details.current_version` is `2`.
- **Lifecycle transitions.** Run `todo done <id> --expected-version 2 --format json` (exit `0`, `status: "done"`, `version: 3`), then `todo reopen <id> --expected-version 3 --format json` (exit `0`, `status: "open"`, `version: 4`).
- **Series and skip.** Run `todo add "Standup" --due 2026-12-01 --recurrence '{"kind":"daily","interval":1}' --format json`, then `todo skip <id> --expected-version 1 --format json`. Exit code is `0` and the Series advances cleanly.
- **Cross-Profile copy & move.** Run `todo copy <id> --to Archive --dry-run --format json` (exit `0`, `outcome: "dry-run"`), then `todo move <id> --to Archive --format json` (exit `0`, `outcome: "moved"`).
- **Delete and purge.** Create a scratch Task, run `todo rm <id> --expected-version 1 --format json` (exit `0`), then `todo rm <id> --force --expected-version 2 --format json` (exit `0`, permanently purged).

## Gotchas

- `add <title>` rejects passing both positional `<title>` words and `--parse <text>` (exits `2`).
- Omitting `--expected-version` on `edit`/`done`/`cancel`/`reopen`/`skip`/`rm` refuses with exit `2` and prints the Task's current Version hint rather than mutating silently.
- Clearing a recurrence rule uses `--recurrence ""` on `edit`.
- Non-empty `rm` with Dependency edges requires `--with-dependencies` (and `--dependency-fingerprint` from `--dry-run`) in non-TTY `--format json` mode.
