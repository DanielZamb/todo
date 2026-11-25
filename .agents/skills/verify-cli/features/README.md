# CLI verification map

This directory is the maintained source for verifying the user-facing behavior of the rewrite `todo` CLI and its auto-started `todo-server`. Read the index before driving the CLI, then use the matching feature file as the recipe.

## Baseline preconditions

- Hold an exclusive `PORT 14310` lease before running `scripts/verify.ts` or any `sandbox-exec` isolation control (`openControlLease`).
- Compile `todo`, `todo-server`, and `libtodo-sqlite3.dylib` into `.scratch/bin` (or pass `--bin-dir <dir>`).
- Allocate a private scratch directory inside `$(getconf DARWIN_USER_TEMP_DIR)` and set `HOME="$SCRATCH/home"`, `TMPDIR="$SCRATCH/tmp"`, `TODO_DB="$SCRATCH/home/t.db"`, and `TODO_PORT=0`.
- Run `bun --no-install .agents/skills/verify-cli/scripts/doctor.ts --bin-dir "$BIN_DIR"` and require exit `0`.
- Never open, stat, or modify the owner's real-home Todo directories or ports `4310` / `14310`.

## Driving conventions

- Start every recipe from a freshly initialized scratch database unless its preconditions say otherwise.
- Pass `--format json` on all programmatic checks and parse the single JSON object on stdout; diagnostics go to stderr.
- Supply passphrases solely via `--password-stdin`, never on argv in real assertions.
- Always pass `--expected-version <N>` from the view/readback for Task mutations (`edit`, `done`, `cancel`, `reopen`, `skip`, `rm`, `depend`, `undepend`, `revert`).
- Leave durable proof artifacts outside scratch in `--evidence-dir`; never delete proof artifacts during teardown.

## Proof and skip reporting

- Capture every command's argv, exit code, stdout, stderr, and parsed JSON schema/fields.
- Mutation proof includes a read-only second view (`todo show`, `todo list`, or `todo history`) confirming the SQLite projection and History.
- Refusal proof asserts exact non-zero exit codes (`2` invalid_args / validation, `3` not_found / auth_required / forbidden, `4` occ_conflict) and unchanged Task Version.
- Never mask or omit secret leak checks: verify passphrases and `ses_` / `tok_` values are absent from evidence files.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user CLI entry point.
3. `Driving it with todo` starts with `Preconditions:` and uses labeled bullets pairing each command with its observable JSON result and exit code.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Auth, sessions, tokens, and profiles](./auth-and-profiles.md) covers `init`, `login`, `whoami`, `logout`, `reset-passphrase`, `token`, `profile`, and `lookup`.
- [Tasks, quick-add parse, recurrence, and transfers](./tasks-and-recurrence.md) covers `add`, `add --parse`, `parse`, `show`, `edit`, lifecycle transitions, `skip`, `rm`, `move`, and `copy`.
- [Dependencies, graph, and history revert](./dependencies-and-history.md) covers `depend`, `undepend`, `batch-depend`, `graph`, `history`, and `revert`.
- [Search, filters, review, export, and Obsidian](./search-and-filters.md) covers `list` queries, `--filter` typed words, `review`, `export`, and `sync obsidian`.
- [Batch operations, attachments, snapshots, and diagnostics](./batch-and-snapshots.md) covers `batch-edit`, `import`, `attach`/`detach`/`attach-many`, `snapshot`, `diagnostics`, `profiler`, and `schema`.
