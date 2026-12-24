import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// P2 026f04a4: the Bash guard refuses a Bun script from outside the repository without --no-install (STANDING-ORDERS section 6),
// run as Claude Code runs it: the hook input as JSON on stdin, exit 2 with the reason on stderr to refuse. The rule is
// scripts/bun-script-rule.ts; this reads it only through the hook, because the harness may not import scripts/ (ADR-0010).
// Every path is text: nothing is created or run. The repository is this checkout, so a "sibling" is a folder next to it.
const script = fileURLToPath(
  new URL("../../scripts/guard-bash.ts", import.meta.url),
);
const windows = process.platform === "win32";
// In a Bash command a backslash is an escape, so a Windows path is written with slashes there.
const root = fileURLToPath(new URL("../..", import.meta.url))
  .replaceAll(windows ? "\\" : "/", "/")
  .replace(/\/+$/, "");
const reason =
  "Refused by scripts/guard-bash.ts: this command runs a Bun script from outside the repository without --no-install (STANDING-ORDERS section 6). Bun auto-installs a bare import it cannot find, and that is a request to the package registry. Put a throwaway probe in a git-ignored .scratch folder inside the workspace, or pass --no-install before the script.\n";

const hook = (command: string, cwd: string) => {
  const run = spawnSync(process.execPath, [script], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
    encoding: "utf8",
    timeout: 10_000,
    cwd: root,
  });
  return { status: run.status, stderr: run.stderr };
};

type Row = readonly [name: string, command: string, cwd?: string];
const refused: Row[] = [
  ["a script in the temp folder", "bun /tmp/probe.ts"],
  ["run, then the script", "bun run /tmp/probe.ts"],
  ["a quoted path with a space", 'bun "/tmp/my probe.ts"'],
  ["a single-quoted path", "bun '/tmp/probe.ts'"],
  ["behind an assignment", "TMPDIR=/tmp bun /tmp/probe.ts"],
  ["behind env", "env FOO=1 bun /tmp/probe.ts"],
  ["behind timeout", "timeout 60 bun /tmp/probe.ts"],
  ["behind sudo", "sudo bun /tmp/probe.ts"],
  [
    "behind perl's alarm, as the suites launch it",
    "perl -e 'alarm 280; exec @ARGV' bun /tmp/probe.ts a b",
  ],
  ["behind pnpm exec", `pnpm --dir ${root} exec bun /tmp/probe.ts`],
  ["after another command", "ls && bun /tmp/probe.ts"],
  ["after a semicolon", "date; bun /tmp/probe.ts"],
  ["in a brace group", "{ bun /tmp/probe.ts; }"],
  ["in a subshell", "(bun /tmp/probe.ts)"],
  ["a path with an unknown variable", "bun $TMPDIR/probe.ts"],
  ["a path with a braced unknown variable", "bun $\u007bSCRATCH}/probe.ts"],
  ["a computed path", 'bun "$(mktemp -d)/probe.ts"'],
  ["a path in the home folder", "bun ~/probe.ts"],
  ["a sibling of the repository", `bun ${root}-other/probe.ts`],
  ["the folder above the repository", "bun ../probe.ts"],
  ["a walk out of the repository", `bun ${root}/.scratch/../../probe.ts`],
  ["a walk out of a subfolder", `bun ${root}/apps/../../probe.ts`],
  ["a relative path from a folder outside", "bun probe.ts", "/tmp"],
  [
    "--no-install after the script is the script's flag",
    "bun /tmp/probe.ts --no-install",
  ],
  ["--no-install is not --install", "bun --install=auto /tmp/probe.ts"],
  ["--cwd moves the working directory", "bun --cwd /tmp probe.ts"],
  ["--cwd=, as one word", "bun --cwd=/tmp probe.ts"],
  ["a cd out, then a relative script", "cd /tmp && bun probe.ts"],
  ["a cd to a computed path", 'cd "$(mktemp -d)" && bun probe.ts'],
  ["a cd -", "cd - && bun probe.ts"],
  ["an eval from a folder outside", 'bun -e "console.log(1)"', "/tmp"],
  ["a print from a folder outside", 'bun --print "1"', "/tmp"],
  ["a package script from a folder outside", "bun run dev", "/tmp"],
  [
    "a flag with a value before the script",
    "bun --preload ./a.ts /tmp/probe.ts",
  ],
  ["--bun does not make it inside", "bun --bun /tmp/probe.ts"],
  ["two commands, the second outside", "bun a.ts && bun /tmp/probe.ts"],
  ["a continued line", "bun \\\n  /tmp/probe.ts"],
  ["a bun after a comment line", "# one\nbun /tmp/probe.ts"],
];

const allowed: Row[] = [
  ["a probe in .scratch", "bun .scratch/probe.ts"],
  ["a script in the workspace", "bun harness/scripts/position-batch.ts a b"],
  ["run, then a script in the workspace", "bun run scripts/check-structure.ts"],
  ["an absolute path inside", `bun ${root}/harness/scripts/x.ts`],
  ["an absolute path in .scratch", `bun ${root}/.scratch/p/probe.ts`],
  ["a dotted path that stays inside", `bun ${root}/apps/../harness/x.ts`],
  [
    "the checkout's own tsc, from a package",
    "bun --bun ../../node_modules/typescript/bin/tsc --noEmit -p .",
    `${root}/apps/cli`,
  ],
  [
    "vitest by name, in the workspace",
    "bun --bun ./node_modules/vitest/vitest.mjs run",
    `${root}/apps/cli`,
  ],
  ["a package script, in the workspace", "bun run check"],
  ["--no-install before an outside script", "bun --no-install /tmp/probe.ts"],
  ["--no-install after run", "bun run --no-install /tmp/probe.ts"],
  [
    "--no-install behind env and timeout",
    "env A=1 timeout 60 bun --no-install /tmp/probe.ts",
  ],
  ["--no-install with other flags", "bun --bun --no-install /tmp/probe.ts"],
  ["an eval in the workspace", 'bun -e "console.log(1)"'],
  [
    "a cd inside, then a relative script",
    "cd apps/cli && bun .scratch/probe.ts",
  ],
  ["--cwd inside", "bun --cwd apps/cli .scratch/probe.ts"],
  [
    "perl's alarm, inside",
    "perl -e 'alarm 280; exec @ARGV' bun harness/scripts/position-batch.ts a",
  ],
  ["pnpm exec, inside", `pnpm --dir ${root} exec bun harness/scripts/x.ts`],
  ["bun test from a folder outside", "bun test", "/tmp"],
  ["bun install is no script run", "bun install", "/tmp"],
  ["bun pm is no script run", "bun pm ls", "/tmp"],
  ["bun build is no script run", "bun build /tmp/probe.ts --outfile /tmp/x.js"],
  ["the version", "bun --version", "/tmp"],
  ["bun alone", "bun", "/tmp"],
  ["bun as an argument of grep", "grep bun /tmp/notes.txt"],
  ["bun as an argument of echo", "echo bun /tmp/probe.ts"],
  ["bun as an argument of which", "which bun"],
  ["bun in a commit message", 'git commit -m "run bun /tmp/probe.ts less"'],
  ["bun in a comment", "ls # bun /tmp/probe.ts"],
  ["a semicolon inside a comment", "ls # one; bun /tmp/probe.ts"],
  ["an eval whose code is computed", 'bun -e "$(cat /tmp/code.txt)"'],
  ["bun in a heredoc body", "cat <<EOF\nbun /tmp/probe.ts\nEOF"],
  ["a path to bun as an argument", "ls /usr/local/bin/bun /tmp/x"],
  ["pnpm without exec", "pnpm install bun /tmp/x"],
  [
    "a cd outside, then a script inside by its absolute path",
    `cd /tmp && bun ${root}/.scratch/probe.ts`,
  ],
];

// How Windows spells a path in Git Bash and in the hook's `cwd`.
const windowsRefused: ReadonlyArray<Row> = [
  ["a drive path outside", "bun D:/probe/x.ts"],
  ["a quoted path with backslashes", 'bun "D:\\probe\\x.ts"'],
  ["a script from a folder outside", "bun x.ts", "D:\\probe"],
];
const windowsAllowed: ReadonlyArray<Row> = [
  [
    "a relative script, from the checkout as Windows writes it",
    "bun scripts/check-structure.ts",
    root.replaceAll("/", "\\"),
  ],
  [
    "Git Bash's drive form, in another case",
    `bun ${root.replace(/^([A-Za-z]):/u, "/$1").toUpperCase()}/scripts/x.ts`,
  ],
];
if (windows) {
  refused.push(...windowsRefused);
  allowed.push(...windowsAllowed);
}

// Each row as an object, so `it.each` types its arguments one by one (a tuple with an optional element makes them a union).
const rowsOf = (list: ReadonlyArray<Row>) =>
  list.map(([name, command, cwd]) => ({ name, command, cwd: cwd ?? root }));

it.each(rowsOf(refused))("refuses $name", ({ command, cwd }) => {
  expect(hook(command, cwd)).toEqual({ status: 2, stderr: reason });
});

it.each(rowsOf(allowed))("allows $name", ({ command, cwd }) => {
  expect(hook(command, cwd)).toEqual({ status: 0, stderr: "" });
});

it("falls back to the process's own directory when the hook input names none", () => {
  const run = spawnSync(process.execPath, [script], {
    input: JSON.stringify({
      tool_name: "Bash",
      tool_input: { command: "bun probe.ts" },
    }),
    encoding: "utf8",
    timeout: 10_000,
    cwd: tmpdir(),
  });
  expect({ status: run.status, stderr: run.stderr }).toEqual({
    status: 2,
    stderr: reason,
  });
});
