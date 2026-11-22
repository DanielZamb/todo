# P1 b3cc2cc2: the owner-folder guard covers Read, Edit, MultiEdit, Write, NotebookEdit, LS, Glob and Grep

P1 Task `b3cc2cc2-09a2-4dbe-bf03-52b7802f3f46`, branch `surfaces/p1-b3cc2cc2-guard-tools` from main `27ba53d7`. It follows P1 ba1339c6 (`docs/units/P1-ba1339c6.md`):
the hook refused any Bash command that names the owner's real-home Todo folders (STANDING-ORDERS section 4), and left the file tools unwatched. This unit
extends the same hook to them. Brief: P1-b3cc2cc2 of 2026-11-22; plan approved by the L2 and the L3 at 14:30 (Q1 to Q6 all yes); the three shared files'
diffs were shown to the L2 first and approved at 14:38.

**Status:** done on the branch. The matcher change is its own commit, `3658747`, with its own test, so a single `git revert 3658747` takes the extension out of
every session started after it (see "Recovering from a broken hook"). It was the last commit when it was made; one follow-up commit (fix round 1 of 3, below)
came after it and touches only a type in the tables, so recover by that sha, not by "the last commit". Until a session is started on a tree that holds the
matcher commit, no session runs any of this code.

**Fix round 1 of 3.** The L2's gate went red at typecheck: `harness/test/guard-tools.test.ts` (four calls) passed a `string | Record<string, string>` where a
`string | undefined` was expected. The Glob and Grep rows were typed as a readonly tuple, which makes `it.each` type every argument as the union of the three; a
mutable tuple types each position on its own. The author had typechecked only `tsconfig.scripts.json`, not the harness package's own `tsc` (`pnpm -r typecheck`
runs it); both are now run, with Biome, `check-structure` and the four test files, before a head is sent. No test changed, no rule changed.

## What changed

| File | Change |
| --- | --- |
| `scripts/owner-path-rule.ts` (new) | The pure rule for the path tools: which fields each tool is read by, how a path text is resolved, which resolved paths and search roots are refused. No filesystem call, no spawn unless asked. |
| `scripts/guard-bash.ts` | `main` reads `tool_name`, `tool_input` and `cwd`; Bash goes to the existing `refusal` unchanged, a tool in `pathTools` goes to the new `toolRefusal` (the homes memoized, asked for lazily), any other tool passes. New export `ownerToolReason`. `REASON`, `OWNER_REASON`, `refusal`, `realHomes` and `ownerFolderRefusal` are byte-for-byte unchanged. Header updated: tools, gaps, fail-open statement, recovery. |
| `scripts/owner-folder-rule.ts`, `harness/test/owner-folder-rule.test.ts` | One entry each in the exact-path list of files that may hold the folder names as data: `harness/test/guard-tools.test.ts`. |
| `harness/test/guard-tools.test.ts` (new) | The tables: 163 tests, the hook run as Claude Code runs it, never live. |
| `harness/test/guard-matcher.test.ts` (new), `.claude/settings.json` | Their own commit (`3658747`): the matcher `Bash|Read|Edit|MultiEdit|Write|NotebookEdit|Glob|Grep|LS`, one hook command, and the test that fails on any other matcher. |

## The rule

**Fields read.** Read, Edit, MultiEdit, Write: `file_path`. NotebookEdit: `notebook_path`. LS: `path`. Glob: `path` (the search root, default the hook's `cwd`) and
`pattern` (a path glob resolved against `path`). Grep: `path` (root or file, default `cwd`), `glob` (a file filter) and `pattern` (a content regex). Content fields
(`content`, `old_string`, `new_string`, `new_source`) are never read: a document that mentions the folders stays writable. A missing or non-string field passes.
Grep's `glob` and `pattern` get only the Bash rule's text test (a home form followed by a folder), so a bare `\.todo-cli` content search of the repository passes.

**Resolution, text only.** Nothing the tool names is ever statted, resolved by the filesystem or listed: a check that touched the folder to prove it was not
touching it would be what the rule forbids.
- A leading `~`, `~/x`, `~<name>/x` (where `<name>` is the basename of a real home, the account's own user), `$HOME/x` or `${HOME...}/x` expands to each real
  home (the Bash rule's `realHomes()`: `$HOME`, Bun's account view and the account database through a node child). A relative path resolves against the `cwd`
  the hook input carries.
- `.`, `..` and repeated slashes are walked left to right, so a walk that enters a protected folder and comes back out (`<home>/<folder>/../x`) is still a visit,
  as it is for the kernel, which looks the folder up.
- The compare ignores case (APFS does) and a leading `/System/Volumes/Data` (a second spelling of the same absolute path).
- A path is refused when a step passes through `<home>/<segment>` and the segment is the Bash rule's `folderSource`, anchored: the legacy folder with any suffix
  (its backups), and the future home followed by a non-name character. `.todo-routing`, `.todos` and `.todo_x` pass; `.todo.bak` and `.todo-cli-backup` do not.
  Only a direct child of a real home counts: a project's own `.todo` folder deeper in the tree passes.

**Search roots.** Glob and Grep search recursively and include hidden entries, so a search whose root is a real home or one of its ancestors (`/`, `/Users`,
`~`, `/System/Volumes/Data`) reaches the folders without naming them; it is refused (L2 and L3 approved, Q1). A Glob pattern is resolved against its root, its
braces are expanded first (bounded to 32 alternatives, so `{<home>/<folder>,/tmp}/x` is two roots) and its literal root, the segments before the first
`* ? [ {`, is what is tested. A brace the expansion cannot resolve (unbalanced, or more alternatives than the bound) is a wildcard segment. With no `path`, the
root is the `cwd`.

**Cost.** Every Read, Glob and Grep in the repository goes through the hook, so the real homes (a node child) are asked for only when the input could match: a
path field that holds `.todo` in any case, a home form used as a root, or a root that is `/`, `/Users`, a user's home directory, a path under `/System`, or a
path covering `$HOME`. Measured below.

**Message.** The Bash rule's wording with the subject changed: "Refused by scripts/guard-bash.ts: this <Tool> call names or reaches the owner's real-home Todo
folder (the legacy folder or the future home, STANDING-ORDERS section 4). No tool reads, writes, lists or searches it; the section 5 controls are the proof of
isolation. Use a scratch HOME under the user temp folder." It names the rule, the folder and section 4.

## Fail-open, as the Bash hook has it

Only exit code 2 blocks a call. Unreadable hook input, a missing tool name, a non-object input and a non-string field exit 0. A crash inside the rule exits 1,
and a missing `bun` or a missing script gives a non-2 exit: Claude Code treats none of those as a block. A mutant that turns the unreadable-input case into exit 2
is killed (T32).

## Recovering from a broken hook

A hook that crashes blocks nothing. A hook that wrongly refuses blocks only the matched tools: Bash stays usable, so the way out is a Bash call:
- `git revert 3658747` (the matcher commit, the only one that touches `.claude/settings.json`; `git log -1 -- .claude/settings.json` names it), or
- `git checkout <a good commit> -- .claude/settings.json` (the matcher goes back to `Bash`), or, if the script itself is the problem,
  `git checkout <a good commit> -- scripts/guard-bash.ts scripts/owner-path-rule.ts`.

Claude Code reads the hooks when a session starts, so a session already running keeps the matcher it started with; a new session reads the reverted file.
Because the matcher is its own commit, nothing else has to be reverted with it.

## Tests and mutants

**Tables (`harness/test/guard-tools.test.ts`, 163 tests; `guard-matcher.test.ts`, 1; all through the hook script as Claude Code runs it, never live).** Refused and
passing rows for every tool: the core rows (six refused, three passing) run on Read, Edit, MultiEdit, Write, NotebookEdit and LS; the full table on Read (22
refused: absolute, tilde, `~<name>`, `$HOME`, braced HOME, double slash, dot segment, `..` walks, a walk that enters and leaves, a relative walk from a `cwd` under
the home, case, the data-volume spelling, backups and suffixes; 15 passing: a scratch HOME's folder, the repository, the candidate 16 repository, the user temp
folder, `.todo-routing`, `.todos`, `.todo_x`, Library, a project's own folder, a file named like the folder deeper in the tree, a tilde into the repository, a walk
that stays out); Glob (17 refused, 11 passing) and Grep (13 refused, 9 passing). The passing rows for Glob and Grep include the three roots the L3 asked for, each
computed from the home at runtime (no machine path in the file): the repository (`<home>/Work/todo`, also by tilde), the candidate 16 repository
(`<home>/Work/todo-cli-candidate-16`) and a scratch root. Also: content fields are never read; every tool and input the rule does not read passes; unreadable input
passes; the hook's `cwd` is the one resolved against; a hook started with another HOME still guards the account's home and `$HOME`'s; the prefilter rows (a
harmless Read, Write, Glob and Grep ask for no real home, and the matching inputs do), run as a child because the harness may not import `scripts/` (ADR-0010).

**Mutants (each alone on a green baseline, the file restored after each; the guard is never run live).** 37 on the rule and the hook, 7 on the matcher:
- **One per tool:** Read (T01), Edit (T02), MultiEdit (T03), Write (T04), NotebookEdit (T05), LS (T06), Glob (T07), Grep (T08), and each field: Glob's pattern
  (T09), Grep's path (T10), file filter (T11) and content pattern (T12).
- **The four the brief named:** the `..` walk not walked (T13), the tilde form dropped (T14), the matcher not extended (M1), fail-open turned fail-closed (T32).
- **The rest:** the HOME forms dropped (T15); `~<name>` dropped (T16); the `cwd` ignored for a relative path (T17) and for the hook's input (T33); a case-sensitive
  compare (T18); the data-volume strip dropped (T19); the boundary lost so `.todos` and `.todo-routing` are refused (T20); the account home not asked for (T21);
  the ancestor-root rule dropped (T22); Grep's text rule dropped (T23); braces not expanded (T24) and braces taken as a literal (T25); **the prefilter skips a real
  match** (T26: the folder-text test; T27: no root may cover; T34: the env home is not given to it); a walk that enters and leaves a folder accepted (T28);
  Write's content read (T29); no `path` not rooted at the `cwd` (T30); an unknown tool not passed (T31); a Glob pattern ignoring its `path` (T35); the path tools
  not routed (T36); a path tool refused with the Bash message (T37). On the matcher: not extended (M1), every tool (M2), no Glob (M3), no Grep (M4), no Read (M5),
  another script (M6), another timeout (M7).
- **First run: 35 of 37 killed.** T25 (a brace segment taken as a literal) and T31 (an unknown tool not passed by the rule) survived: the expansion resolves most
  braces, and the hook never routes an unknown tool. Two rows killed them (a pattern under the home with an unbalanced brace, and with more alternatives than the
  bound; the rule run as a child with a tool it does not read), commit `052d684`, and both were rerun alone: killed. **All 44 are killed.** None is equivalent.

## Cost per call

Method: the hook script run as Claude Code runs it (`bun scripts/guard-bash.ts`, the hook input on stdin), 21 runs per row after two warm-ups, median with the
range, on the author's machine while nothing else heavy ran. A harmless input is prefiltered (no node child); a matching one asks for the real homes.

| Input | Median | Range |
| --- | --- | --- |
| `bun -e ""`, the floor | 2.9 ms | 2.6 to 3.6 |
| Bash, a harmless command (the existing hook, which always asks for the homes) | 29.4 ms | 28.3 to 36.8 |
| Read of a repository file | 7.1 ms | 6.7 to 7.3 |
| Read by tilde with no folder name | 7.1 ms | 6.9 to 8.3 |
| Write of a scratch file | 7.0 ms | 6.7 to 7.8 |
| Glob, a pattern in the repository | 7.3 ms | 7.0 to 10.5 |
| Glob, a pattern and a path | 7.3 ms | 7.1 to 8.1 |
| Grep, a pattern in the repository | 7.5 ms | 7.1 to 8.0 |
| Grep, a path and a filter | 7.5 ms | 7.0 to 8.1 |
| **Matching:** Read of the legacy folder | 32.5 ms | 30.8 to 33.9 |
| **Matching:** Grep rooted at the home | 32.8 ms | 31.4 to 34.8 |
| **Matching:** Glob rooted at a tilde | 32.9 ms | 31.7 to 33.9 |

A harmless Read, Glob or Grep costs about 7 ms, under a quarter of what a Bash call already pays; a matching input costs about 33 ms, as a Bash call does.

## Known gaps, stated

These only the standing order covers; they are in the guard's header too. A symlink or hard link into the folder (a text check cannot see it). A `cd` in an earlier
Bash call followed by a relative path (the hook's `cwd` is the session's, not the shell's). An environment variable other than HOME in a path. A `..` after a
wildcard segment, which cancels that segment as for one match. A `file://` form. The Bash rule's own compare is still case-sensitive (this rule's is not; the Bash
rule is unchanged here). Tools the matcher does not name (an MCP filesystem server's tools) are not read. A session already running keeps the matcher it started
with. A Grep content pattern that spells a home form followed by a folder is refused as text, as the Bash rule does for a command.

## What this changes for everyone

After the matcher commit merges, every session started on a tree that holds it is bound: a Read, Edit, Write, Glob, Grep or LS that names or reaches a real-home
Todo folder is refused before it runs, and so is a Glob or Grep whose root is the home or an ancestor of it (search the repository, a scratch root or a project
folder instead). Nothing else changes for the L3, the L2s or the workers.

## Proof levels

"Logic passes": the tables and all 44 mutants. "Used for real": not shown, and not by design: the guard was never run live (a live refusal would put the folder's
name in a tool call); the first real use is the first session started after the matcher commit, where the L2 or the L3 can see a harmless Read pass.
"Looks right in a capture": not applicable.

## Friction

No `todo` CLI error and no Python or Bash workaround for a missing CLI capability. One note on the guard itself: while writing this unit, the Bash hook refused
two of the author's own commands because a heredoc spelled the folder names out (the intended behaviour: the whole command text is read); the edits were made with
the Edit and Write tools instead.
