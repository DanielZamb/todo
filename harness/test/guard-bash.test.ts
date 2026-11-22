import { execFileSync, spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { withScratch } from "../src/scratch.ts";

// The Bash guard in .claude/settings.json, run as Claude Code runs it: the hook
// input as JSON on stdin, exit 2 with the reason on stderr to refuse.
const script = fileURLToPath(
  new URL("../../scripts/guard-bash.ts", import.meta.url),
);
const reason =
  "Refused by scripts/guard-bash.ts: a deletion (rm, rmdir or unlink) shares this command with other commands (;, &&, ||, |, &, a newline, $( or a backtick). Run each deletion as its own Bash call on literal paths, or use `sh scripts/remove-scratch.sh <dir> <prefix>`. `git rm` is allowed.\n";

const hook = (
  input: string,
  where?: { env: NodeJS.ProcessEnv; cwd: string },
) => {
  const run = spawnSync(process.execPath, [script], {
    input,
    encoding: "utf8",
    timeout: 10_000,
    ...where,
  });
  return { status: run.status, stderr: run.stderr };
};
const bash = (
  command: string,
  where?: { env: NodeJS.ProcessEnv; cwd: string },
) =>
  hook(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), where);

const refused: ReadonlyArray<readonly [string, string]> = [
  [
    "the M6-5 suite launch, 2026-11-22 02:25, as recorded",
    "date; rm -rf /dev/null; mkdir -p .scratch/m65/run && (perl -e 'alarm 300; exec @ARGV' sh apps/cli/test/packaged/packaged-suite.sh)",
  ],
  [
    "the bbc3bbd9 bundle launch, 2026-11-22 03:07, verbatim",
    "date; /usr/sbin/lsof -nP -iTCP:14310 | wc -l; git rev-parse HEAD; git status --short | head -3; rm -f /dev/null 2>/dev/null; echo skip; sh .scratch/evidence/M6-3-cli/run-bundle2.sh; date",
  ],
  ["a semicolon after", "rm .scratch/a; ls"],
  ["&& before", "ls && rm .scratch/a"],
  ["|| after", "rm .scratch/a || true"],
  ["a pipe into xargs", "ls .scratch | xargs rm"],
  ["a pipe after", "rm -v .scratch/a | tee log"],
  ["background", "rm .scratch/a &"],
  ["a newline", "cd .scratch\nrm a"],
  ["$( around it", "echo $(rm .scratch/a)"],
  ["a backtick around it", "echo `rm .scratch/a`"],
  ["a computed path in double quotes", 'rm "$(ls -t .scratch | head -1)"'],
  ["a computed path in backticks", "rm `ls .scratch`"],
  ["rmdir after", "ls; rmdir .scratch/a"],
  ["unlink after", "ls; unlink .scratch/a"],
  ["an absolute rm", "/bin/rm .scratch/a && ls"],
  ["an escaped rm", "\\rm .scratch/a; ls"],
  ["behind sudo", "sudo rm .scratch/a; ls"],
  ["behind command", "command rm .scratch/a && ls"],
  ["behind an assignment", "LC_ALL=C rm .scratch/a; ls"],
  ["find -exec rm then more", "find .scratch -name x -exec rm {} \\; ; ls"],
  ["a subshell", "(cd .scratch && rm a)"],
  ["a brace group", "{ rm .scratch/a; }"],
  ["a trailing comment does not hide a later line", "rm a # one\nls"],
];

const allowed: ReadonlyArray<readonly [string, string]> = [
  ["a standalone rm", "rm .scratch/a .scratch/b"],
  ["rm -f with a redirection", "rm -f .scratch/a 2>/dev/null"],
  ["stderr to stdout", "rm .scratch/a 2>&1"],
  ["a line continuation", "rm .scratch/a \\\n  .scratch/b"],
  ["a trailing semicolon", "rm .scratch/a;"],
  ["a standalone rmdir", "rmdir .scratch/a/b .scratch/a"],
  ["remove-scratch.sh", "sh scripts/remove-scratch.sh /tmp/x todo-p1-"],
  ["git rm in a compound", "git rm --cached a && git commit -m x"],
  ["rm inside a quoted commit message", 'git commit -m "Drop rm; tidy" && ls'],
  [
    "rm inside a heredoc commit message",
    'git commit -m "$(cat <<\'EOF\'\nMake rm --force purge; keep "quotes"\n\nEOF\n)" && git log -1',
  ],
  [
    "rm inside a heredoc script",
    "python3 -I - <<'EOF'\nimport os\nos.system('rm x; ls')\nEOF\necho done",
  ],
  ["grep for rm", "git grep -n rm apps | head"],
  ["no deletion", "date; lsof -nP -iTCP:14310 | wc -l"],
  ["a comment after", "rm .scratch/a # then ls; date"],
  ["a word that only contains rm", "npm_rm=1 date; ls"],
];

// P1 ba1339c6: no command names the owner's real-home Todo folders. The account's home is read the way the guard
// reads it, so no machine path is written here; the rest are literal commands.
const ownerReason =
  "Refused by scripts/guard-bash.ts: this command names the owner's real-home Todo folder (the legacy ~/.todo-cli or the future ~/.todo, STANDING-ORDERS section 4). No command names it, not even to list, stat or check it unchanged; the section 5 controls are the proof of isolation. Use a scratch HOME under the user temp folder.\n";
const home = userInfo().homedir;
const scratch = "/var/folders/ab/xyz/T/todo-scratch";

const ownerRefused: ReadonlyArray<readonly [string, string]> = [
  ["a tilde list of the legacy folder", "ls ~/.todo-cli"],
  ["a tilde list of the future home", "ls ~/.todo"],
  ["a read of a Session file", "cat ~/.todo-cli/session_x.json"],
  ["a stat of the backups", "stat ~/.todo-cli/backups"],
  ["a cd into the legacy folder", "cd ~/.todo-cli"],
  ["a backup-named sibling", "ls ~/.todo-cli-backup"],
  ["a suffix on the future home", "ls ~/.todo.bak"],
  ["a double slash", "ls ~//.todo"],
  ["quoted $HOME with the folder inside", 'ls "$HOME/.todo-cli"'],
  ["quoted $HOME closed before the slash", 'ls "$HOME"/.todo'],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["braced HOME and the future home", "ls ${HOME}/.todo"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["braced HOME with a double slash", "ls ${HOME}//.todo-cli"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["braced HOME with a default", "ls ${HOME:-/x}/.todo-cli"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["braced HOME closed before the slash", 'ls "${HOME}"/.todo-cli'],
  ["the absolute home and the legacy folder", `ls ${home}/.todo-cli`],
  ["the absolute home and the future home", `ls ${home}/.todo`],
  [
    "the absolute home, a double slash and the backups",
    `ls ${home}//.todo-cli/backups`,
  ],
  ["an echo of the folder", 'echo "~/.todo"'],
  ["a heredoc that names it", "cat <<'EOF'\nlook at ~/.todo-cli\nEOF"],
  ["a commit message that names it", 'git commit -m "check ~/.todo-cli"'],
  ["a sh -c that names it", "sh -c 'ls ~/.todo-cli'"],
  ["an assignment of it", "FOO=~/.todo-cli ls"],
  ["two names in one command", "ls ~/.todo ~/.todo-cli"],
  [
    "a scratch HOME with a tilde, which the guard cannot prove",
    `HOME=${scratch} ls ~/.todo`,
  ],
  [
    "a scratch HOME with $HOME, same reason",
    `HOME=${scratch} ls "$HOME/.todo"`,
  ],
  ["a deletion of it, where the owner rule comes first", "rm -rf ~/.todo"],
];

const ownerAllowed: ReadonlyArray<readonly [string, string]> = [
  ["a scratch legacy folder", `ls ${scratch}/home/.todo-cli`],
  ["a scratch future home", "ls .scratch/home/.todo"],
  [
    "a database under a scratch .todo",
    `TODO_DB=${scratch}/.todo/a.db todo list`,
  ],
  ["a script that only names it by file", "sh run.sh"],
  ["the routing folder", "ls ~/.todo-routing"],
  ["a plural", "ls ~/.todos"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["an underscore name", "ls ${HOME}/.todo_x"],
  ["Library", "ls ~/Library"],
  ["quoted $HOME and Library", 'ls "$HOME/Library"'],
  ["a path under the home that is not the folder", `ls ${home}/.t3/worktrees`],
  ["todo-server", "todo-server --help"],
  ["a bare folder name", "echo .todo-cli"],
  ["a grep pattern", "grep -c '\\.todo' script.sh"],
  [
    "a scratch HOME and a scratch path",
    `HOME=${scratch}/home ls ${scratch}/home/x`,
  ],
];

it.each(ownerRefused)("refuses %s", (_name, command) => {
  expect(bash(command)).toEqual({ status: 2, stderr: ownerReason });
});

it.each(ownerAllowed)("allows %s", (_name, command) => {
  expect(bash(command)).toEqual({ status: 0, stderr: "" });
});

// The hook runs with Claude's HOME, but a hook started with another HOME must still guard the account's home: Bun's
// userInfo() follows $HOME, so the guard asks node, which reads the account database.
it("reads $HOME's value and the account's home, whatever HOME is, and a trailing slash does not hide either", async () => {
  const account = execFileSync(
    "node",
    ["-p", "require('node:os').userInfo().homedir"],
    { encoding: "utf8", timeout: 5000 },
  ).trim();
  await withScratch("guard-home", async (root, scratchEnv) => {
    const where = (HOME: string) => ({
      env: { ...process.env, HOME },
      cwd: root,
    });
    const refusedOnce = { status: 2, stderr: ownerReason };
    expect(
      bash(`ls ${scratchEnv.HOME}/.todo-cli`, where(scratchEnv.HOME)),
    ).toEqual(refusedOnce);
    expect(
      bash(`ls ${scratchEnv.HOME}/.todo`, where(`${scratchEnv.HOME}/`)),
    ).toEqual(refusedOnce);
    expect(bash(`ls ${account}/.todo-cli`, where(scratchEnv.HOME))).toEqual(
      refusedOnce,
    );
    expect(bash(`ls ${account}/.todo`, where(`${scratchEnv.HOME}/`))).toEqual(
      refusedOnce,
    );
    expect(bash(`ls ${scratchEnv.HOME}/.t3/x`, where(scratchEnv.HOME))).toEqual(
      { status: 0, stderr: "" },
    );
  });
});

it.each(refused)("refuses %s", (_name, command) => {
  expect(bash(command)).toEqual({ status: 2, stderr: reason });
});

it.each(allowed)("allows %s", (_name, command) => {
  expect(bash(command)).toEqual({ status: 0, stderr: "" });
});

it("lets other tools and unreadable input through", () => {
  expect(
    hook(
      JSON.stringify({
        tool_name: "Write",
        tool_input: { command: "rm a; ls" },
      }),
    ),
  ).toEqual({ status: 0, stderr: "" });
  expect(hook("not json")).toEqual({ status: 0, stderr: "" });
  expect(hook("")).toEqual({ status: 0, stderr: "" });
});
