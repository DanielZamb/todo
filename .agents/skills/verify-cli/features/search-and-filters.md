# Search, filters, review, export, and Obsidian

Search and planning commands query Tasks through `client-core` using legacy flags or typed `--filter` expressions, format daily/weekly reviews, export Markdown/JSON/Jira context, and update managed Obsidian vault notes.

## Sub-features

- `list-filters` filters Tasks by `--status`, `--project`, `--tag`, `--priority`, `--ready`, `--blocked`, `--today`, `--overdue`, `--inbox`, `--due`, `--scheduled`, `--energy`, `--estimate`, and `--prefix`.
- `list-search` evaluates `--text <query>` and `--filter <typed-words>` expressions (`p1`, `#ops`, `@proj`, `ready`, `est<30`), enforcing `too_broad` limits.
- `list-order-fields` sorts by `--order planning|id|topo|lightest` and trims output via `--fields` and `--compact`.
- `planning-review-export` generates `review daily`, `review weekly`, and `export [--scope ...] [--template jira-context] [--output <file>]`.
- `obsidian-sync` updates the managed projection block in an Obsidian vault note (`sync obsidian --vault <dir> --file <rel>`) while preserving surrounding user text.

## How to get to it (user POV)

- Run `todo list [filter flags] [--text <words>] [--filter <expr>] [--order <mode>] [--fields <csv>] [--compact] --format json`.
- Run `todo review daily --format json|md` or `todo review weekly --format json|md`.
- Run `todo export --scope all|today|weekly|project:<name>|id:<id> [--template default|jira-context] [--output <path>] --format json|md`.
- Run `todo sync obsidian --vault <vault-dir> [--file <relative-path>] --format json`.

## Driving it with todo

Preconditions:

- Scratch profile holds open, done, Ready, Blocked, and Project/Tag-labeled Tasks created via `todo add`.

- **Legacy and typed filter parity.** Run `todo list --status open --project VerifyAlpha --tag smoke --priority P2 --format json` and `todo list --filter "p2 #smoke @VerifyAlpha" --format json`. Both exit `0` and return identical Task IDs in `tasks`.
- **Status `all` and prefix lookup.** Run `todo list --status all --prefix <4-hex> --format json`. Exit code is `0` and includes closed (`done`/`cancelled`) Tasks matching the ID prefix.
- **Dependency ordering.** Run `todo list --order topo --format json` and `todo list --order lightest --format json`. Exit code is `0` and blocker Tasks precede dependents.
- **Review and Jira export.** Run `todo review daily --format json` (exit `0`), `todo export --scope all --template jira-context --output "$SCRATCH/home/export.md" --format md` (exit `0`), and verify `"$SCRATCH/home/export.md"` exists and is non-empty.
- **Obsidian managed block preservation.** Write custom header/footer prose into `"$SCRATCH/vault/Todo/CLI Tasks.md"`, run `todo sync obsidian --vault "$SCRATCH/vault" --file "Todo/CLI Tasks.md" --format json`, and verify exit `0` while surrounding prose remains intact and path traversal (`../escape.md`) exits `2`.

## Gotchas

- `--ready false` or `--blocked false` are invalid arguments (exit `2`); `--ready` and `--blocked` accept true only.
- `--text` is capped at 200 UTF-16 code units (exits `2` above 200).
- Extremely short/wildcard searches exceeding the domain work unit limit refuse with `too_broad` (exit `2`).
- `sync obsidian` rejects empty `--vault`, canonical symlink escapes outside the vault, and non-relative `--file` targets.
