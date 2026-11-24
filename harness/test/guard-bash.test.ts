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

// P2 8e5e19ca (STANDING-ORDERS section 10): a recursive rm is refused, alone or in a compound. Its reason comes before the
// compound-deletion reason, so the M6-5 launch below, which also holds `rm -rf /dev/null`, gets this one. Every row runs through the
// hook as a child, the way Claude Code runs it, so the guard's own heredoc stripping applies.
const recursiveReason =
  "Refused by scripts/guard-bash.ts: a recursive rm (-r, -R, --recursive, or any short form that includes them) is refused, alone or in a compound (STANDING-ORDERS section 10). Delete a build folder with `sh scripts/remove-scratch.sh <dir> <prefix>`, run as its own command. Delete a compiled file with `rm` on its literal absolute path and no -r.\n";

const recursiveRefused: ReadonlyArray<readonly [string, string]> = [
  [
    "the M6-5 suite launch, 2026-11-22 02:25, as recorded",
    "date; rm -rf /dev/null; mkdir -p .scratch/m65/run && (perl -e 'alarm 300; exec @ARGV' sh apps/cli/test/packaged/packaged-suite.sh)",
  ],
  [
    "a build folder, as the 8ee817a3 cleanup ran it on 2026-11-22",
    "rm -r .scratch/p1-8ee817a3-evidence/builds/rewrite-85d5200",
  ],
  [
    "a standalone rm -rf on a literal temp path",
    "rm -rf /var/folders/ab/xyz/T/todo-x",
  ],
  ["-r", "rm -r /tmp/x"],
  ["-R", "rm -R /tmp/x"],
  ["-rf", "rm -rf /tmp/x"],
  ["-fr", "rm -fr /tmp/x"],
  ["-Rf", "rm -Rf /tmp/x"],
  ["-rfv", "rm -rfv /tmp/x"],
  ["-vfr", "rm -vfr /tmp/x"],
  ["-fvR", "rm -fvR /tmp/x"],
  ["--recursive", "rm --recursive /tmp/x"],
  ["--recursiv", "rm --recursiv /tmp/x"],
  ["--rec", "rm --rec /tmp/x"],
  ["--r", "rm --r /tmp/x"],
  ["the flag after -f", "rm -f -r /tmp/x"],
  ["the flag after a long flag", "rm --verbose -r /tmp/x"],
  ["the flag after an operand", "rm /tmp/x -r"],
  ["no operand", "rm -rf"],
  ["an absolute rm", "/bin/rm -rf /tmp/x"],
  ["an escaped rm", "\\rm -rf /tmp/x"],
  ["a quoted rm", '"rm" -rf /tmp/x'],
  ["an rm split by quotes", 'r"m" -rf /tmp/x'],
  ["a double-quoted flag", 'rm "-rf" /tmp/x'],
  ["a single-quoted flag", "rm '-r' /tmp/x"],
  ["an escaped flag", "rm \\-r /tmp/x"],
  ["an ANSI-C quoted letter", "rm -$'r' /tmp/x"],
  ["a quote inside the cluster", 'rm -f"r" /tmp/x'],
  ["an unterminated double quote", 'rm -rf "/tmp/x'],
  ["an unterminated single quote", "rm -rf '/tmp/x"],
  ["tabs", "rm\t-rf\t/tmp/x"],
  ["many spaces", "rm    -rf     /tmp/x"],
  ["after a semicolon", "ls; rm -rf /tmp/x"],
  ["after &&", "cd /tmp && rm -rf x"],
  ["after ||", "false || rm -rf x"],
  ["after a pipe", "ls | rm -rf x"],
  ["in the background", "rm -rf x &"],
  ["after a newline", "cd /tmp\nrm -rf x"],
  ["after a comment line", "# one\nrm -rf x"],
  ["a continuation", "rm -rf \\\n  x"],
  ["in a subshell", "(rm -rf x)"],
  ["in a brace group", "{ rm -rf x; }"],
  ["after then", "if true; then rm -rf x; fi"],
  ["after do", "while true; do rm -rf x; done"],
  ["after !", "! rm -rf x"],
  ["behind an assignment", "LC_ALL=C rm -rf x"],
  ["with a redirection", "rm -rf x > /dev/null 2>&1"],
  ["after exec", "exec 2>/dev/null; rm -r x"],
  [
    "in a long compound",
    "git status && git diff | head -3; make; rm -fr build; echo done",
  ],
  ["after a commit", "git commit -m 'x' && rm -rf x"],
  ["behind sudo", "sudo rm -rf x"],
  ["behind sudo -u", "sudo -u root rm -rf x"],
  ["behind env", "env FOO=1 rm -rf x"],
  ["behind command", "command rm -rf x"],
  ["behind builtin", "builtin rm -rf x"],
  ["behind exec", "exec rm -rf x"],
  ["behind nice", "nice -n 5 rm -rf x"],
  ["behind nohup", "nohup rm -rf x &"],
  ["behind time", "time rm -rf x"],
  ["behind doas", "doas rm -rf x"],
  ["behind xargs", "ls | xargs rm -rf"],
  ["behind xargs -I", "ls | xargs -I{} rm -rf {}"],
  ["find -exec", "find /tmp -name x -exec rm -rf {} +"],
  ["find -execdir", "find /tmp -execdir rm -r {} \\;"],
  ["find -ok", "find /tmp -ok rm -rf {} \\;"],
  ["find -exec sh -c", "find /tmp -exec sh -c 'rm -rf \"$0\"' {} \\;"],
  ["inside $( )", "echo $(rm -rf x)"],
  ["inside $( ) in double quotes", 'echo "$(rm -rf x)"'],
  ["inside backticks", "echo `rm -rf x`"],
  ["inside backticks in double quotes", 'echo "`rm -rf x`"'],
  ["inside nested $( )", 'echo "$(echo $(rm -rf x))"'],
  ["bash -c", "bash -c 'rm -rf x'"],
  ["sh -c", 'sh -c "rm -rf x"'],
  ["zsh -c", "zsh -c 'rm -r x'"],
  ["bash -lc", "bash -lc 'rm -rf x'"],
  ["dash -c with a compound inside", "dash -c 'ls; rm -rf x'"],
  ["sudo bash -c", "sudo bash -c 'rm -rf x'"],
  ["a heredoc a shell reads", "bash <<'EOF'\nrm -rf x\nEOF"],
  [
    "a heredoc sh -s reads, with more after it",
    "echo a; sh -s <<EOF\nls\nrm -r x\nEOF\necho b",
  ],
  ["a <<- heredoc a shell reads", "dash <<-EOF\n\trm -rf x\n\tEOF"],
];

const recursiveAllowed: ReadonlyArray<readonly [string, string]> = [
  [
    "remove-scratch.sh on a temp folder",
    "sh scripts/remove-scratch.sh /tmp/x todo-p1-",
  ],
  [
    "remove-scratch.sh on a .scratch folder",
    "sh scripts/remove-scratch.sh .scratch/p1-x-evidence p1-x-",
  ],
  ["a single file", "rm /abs/literal/file"],
  ["two files with -f", "rm -f /abs/a /abs/b"],
  ["-fv", "rm -fv /abs/a"],
  ["-d on a folder, which is one level", "rm -d /abs/empty"],
  ["-i", "rm -i /abs/a"],
  ["-I", "rm -I /abs/a"],
  ["--force", "rm --force /abs/a"],
  ["--verbose", "rm --verbose /abs/a"],
  ["a file named -r after --", "rm -- -r"],
  ["flags, then -- and a file named -r", "rm -f -- -r x"],
  ["a flag after -- is an operand", "rm -f a -- b -r"],
  ["a directory operand after --, which rm itself refuses", "rm -- /abs/dir"],
  ["a directory operand with no flag", "rm /abs/dir"],
  ["rm -f with a redirection", "rm -f /abs/a 2>/dev/null"],
  ["rmdir", "rmdir /abs/a/b /abs/a"],
  ["rmdir -p", "rmdir -p /abs/a/b"],
  ["unlink", "unlink /abs/a"],
  ["git rm -r", "git rm -r --cached a"],
  ["git rm -rf", "git rm -rf a"],
  ["npm rm", "npm rm -r x"],
  ["pnpm rm", "pnpm rm -r x"],
  ["grep -r for rm", "grep -r rm ."],
  ["git grep for rm", "git grep -n rm apps | head"],
  ["xargs -r before rm, reading a file", "xargs -r rm -f < files.txt"],
  ["xargs rm on files, reading a file", "xargs rm < files.txt"],
  ["ls -r", "ls -r /tmp"],
  ["cp -r", "cp -r a b"],
  ["mv", "mv a b"],
  ["chmod -R", "chmod -R u+w a"],
  ["sort -r", "sort -r file"],
  ["an echo of it", "echo rm -rf x"],
  ["a double-quoted echo of it", 'echo "rm -rf x"'],
  ["a printf of it", "printf 'rm -rf x\\n'"],
  [
    "a commit message that mentions it",
    'git commit -m "Drop rm -rf; tidy" && ls',
  ],
  [
    "a heredoc commit message that mentions it",
    "git commit -m \"$(cat <<'EOF'\nMake rm -rf purge\nEOF\n)\" && git log -1",
  ],
  ["a comment that mentions it", "ls # rm -rf x"],
  ["words that only contain rm", "format -r x; harm -r y; alarm -r z"],
  ["a variable named like rm", "npm_rm=1 date"],
  ["find -exec rm on files", "find /tmp -name x -exec rm {} +"],
  ["find -exec echo", "find /tmp -exec echo rm -rf {} \\;"],
  ["a script run by bash", "bash scripts/foo.sh -r"],
  ["bash -c that only echoes it", "bash -c 'echo rm -rf x'"],
  ["sudo ls -r", "sudo ls -r"],
  ["an unexpanded variable, which the guard cannot read", "echo $RM -rf"],
  [
    "a python heredoc that mentions it",
    "python3 -I - <<'EOF'\nimport os\nos.system('rm -rf x')\nEOF",
  ],
  ["a cat heredoc that mentions it", "cat <<'EOF'\nrm -rf x\nEOF"],
  [
    "a bash heredoc with no recursive rm",
    "bash <<'EOF'\necho hi\nrm -f /abs/a\nEOF",
  ],
  ["a comment with a semicolon", "ls # tidy; rm -rf x"],
  [
    "a text heredoc after a shell heredoc",
    "bash <<'A'\nls\nA\ncat <<'B'\nrm -rf x\nB",
  ],
  [
    "a text heredoc after a tab-indented <<- shell heredoc",
    "bash <<-A\n\tls\n\tA\ncat <<'B'\nrm -rf x\nB",
  ],
  ["a build and a test", "tsc -b && vitest run"],
];

it.each(recursiveRefused)("refuses a recursive rm: %s", (_name, command) => {
  expect(bash(command)).toEqual({ status: 2, stderr: recursiveReason });
});

it.each(recursiveAllowed)("allows %s", (_name, command) => {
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
