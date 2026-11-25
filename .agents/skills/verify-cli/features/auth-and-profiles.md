# Auth, sessions, tokens, and profiles

Auth, sessions, tokens, and profiles manage the Owner's passphrase-backed authentication, scoped or unscoped Access Tokens, Profile creation/listing/deletion, and cross-Profile Task prefix discovery.

## Sub-features

- `auth-init` initializes a database and Owner passphrase via stdin and creates Profiles.
- `auth-session` signs in (`login`), inspects session state (`whoami`), signs out (`logout`), and resets passphrases (`reset-passphrase`).
- `auth-tokens` issues, lists, and revokes Owner-only Access Tokens (including Profile-scoped tokens).
- `profiles-manage` lists Profiles (`profile list --projects`) and deletes empty or populated Profiles (`profile delete --dry-run` / `--with-tasks`).
- `profile-lookup` searches Tasks across visible Profiles by ID prefix (`lookup --prefix`).

## How to get to it (user POV)

- Run `todo init [--profile <name>] --password-stdin --format json` to initialize the database or add a Profile.
- Run `todo login --password-stdin --format json`, `todo whoami --format json`, `todo logout --format json`, or `todo reset-passphrase --password-stdin --format json`.
- Run `todo token issue <name> [--scope read-only|read-write] [--target-profile <name>] [--expires-at <iso>] --format json`, `todo token list --format json`, or `todo token revoke <name> --format json`.
- Run `todo profile list [--projects] --format json` or `todo profile delete <name> [--dry-run] [--with-tasks] --format json`.
- Run `todo lookup --prefix <hex-prefix> --format json`.

## Driving it with todo

Preconditions:

- Scratch `HOME`, `TMPDIR`, `TODO_DB="$SCRATCH/home/t.db"`, and `TODO_PORT=0` are exported inside a §5 `sandbox-exec` run.
- `scripts/doctor.ts` passed with exit `0`.

- **Initialize Owner and default Profile.** Pipe a synthetic 12+ character passphrase into `todo init --profile default --password-stdin --format json`. Exit code is `0` and stdout JSON has `"status":"initialized"`; sibling `todo-server` auto-starts on an ephemeral port.
- **Create secondary Profile.** Run `todo init --profile Work --format json`. Exit code is `0` and `"status":"initialized"`.
- **Sign in and inspect session.** Pipe the passphrase into `todo login --profile default --password-stdin --format json`, then run `todo whoami --profile default --format json`. Exit code is `0`, `owner` is `"owner"`, and `profile` is `"default"`.
- **Issue and revoke an Access Token.** Run `todo token issue bot-read --scope read-only --target-profile default --format json`, verify with `todo token list --format json`, then run `todo token revoke bot-read --format json`. Exit codes are `0` and the revoked token leaves `token list`.
- **Cross-Profile lookup.** Create a Task in `Work`, then run `todo lookup --prefix <first-6-chars-of-id> --format json`. Exit code is `0` and `matches` lists the Task with its owning Profile ID and name.
- **Delete Profile guardrails.** Run `todo profile delete Work --dry-run --format json`. If `Work` has visible Tasks, live delete without `--with-tasks` exits `2`; with `--with-tasks` (or on an empty Profile), exit is `0`.
- **Sign out and verify refusal.** Run `todo logout --format json` (exit `0`), then run `todo whoami --format json`. Exit code is `3` (`auth_required`) with a recovery hint.

## Gotchas

- `login` reads the passphrase from stdin when `--format json` or `--password-stdin` is used; passing both `--password` and `--password-stdin` on `init` exits `2`.
- Passing `--credential-profile` changes which stored Session file authenticates the request independently of `--profile` (tested in cross-Profile recovery flows).
- The last remaining Profile cannot be deleted even with `--with-tasks` (exits `2`).
- Token secret values (`tok_...`) are shown only once on `todo token issue`; mask them in captured evidence.
