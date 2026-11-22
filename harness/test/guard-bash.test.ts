import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// The Bash guard in .claude/settings.json, run as Claude Code runs it: the hook
// input as JSON on stdin, exit 2 with the reason on stderr to refuse.
const script = fileURLToPath(
  new URL("../../scripts/guard-bash.ts", import.meta.url),
);
const reason =
  "Refused by scripts/guard-bash.ts: a deletion (rm, rmdir or unlink) shares this command with other commands (;, &&, ||, |, &, a newline, $( or a backtick). Run each deletion as its own Bash call on literal paths, or use `sh scripts/remove-scratch.sh <dir> <prefix>`. `git rm` is allowed.\n";

const hook = (input: string) => {
  const run = spawnSync(process.execPath, [script], {
    input,
    encoding: "utf8",
    timeout: 10_000,
  });
  return { status: run.status, stderr: run.stderr };
};
const bash = (command: string) =>
  hook(JSON.stringify({ tool_name: "Bash", tool_input: { command } }));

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
