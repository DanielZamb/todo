import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// The check-structure rule of P1 ba1339c6 (scripts/owner-folder-rule.ts): no tracked code names the owner's real-home
// Todo folders outside five sites. Run as the script it is, the way the guard test runs the guard: the harness may not
// import scripts/ (ADR-0010), and the child reads `[{ path, text }]` on stdin.
const script = fileURLToPath(
  new URL("../../scripts/owner-folder-rule.ts", import.meta.url),
);
const repository = fileURLToPath(new URL("../../", import.meta.url));

type File = { readonly path: string; readonly text: string };
const check = (...files: File[]): string[] => {
  const run = spawnSync(process.execPath, [script], {
    input: JSON.stringify(files),
    encoding: "utf8",
    timeout: 20_000,
  });
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout);
};

const joined =
  "joins a real-home source with a Todo folder outside the five sites";
const shell = "names a real-home Todo folder through a shell form";
const account = "computes the real account home";

// The five sites, as they stand in the tree. Sites 1 and 3 are the two literals in isolation.ts: the profile render,
// and the future-home path that the isolation controls get as an argument.
const sites: ReadonlyArray<readonly [string, string, string]> = [
  [
    "1 profile render, legacy folder",
    "harness/src/isolation.ts",
    'const legacyHome = join(homedir, ".todo-cli");',
  ],
  [
    "1 and 3 profile render and future-home path",
    "harness/src/isolation.ts",
    'const protectedPaths = [legacyHome, join(homedir, ".todo")];',
  ],
  [
    "1 profile text, legacy folder",
    "scripts/packaged/isolation.sb",
    '(deny file-read* file-write* (subpath "@HOME@/.todo-cli"))',
  ],
  [
    "1 profile text, future home",
    "scripts/packaged/isolation.sb",
    '(deny file-read* file-write* (subpath "@HOME@/.todo"))',
  ],
  [
    "2 control 4",
    "scripts/packaged/controls.mjs",
    'readdirSync(join(home, ".todo-cli"));',
  ],
  [
    "4 journey census",
    "harness/scripts/electron/candidate/census.ts",
    'lstatSync(join(home, ".todo"));',
  ],
  [
    "5 position batch",
    "harness/scripts/position-batch.ts",
    'forbidden: [join(homedir(), ".todo")],',
  ],
];

// What each site's file also holds: where its real home comes from.
const context: Record<string, string> = {
  "harness/src/isolation.ts":
    'const homedir = execFileSync(node, ["-p", "require(\'node:os\').userInfo().homedir"]);',
  "harness/scripts/electron/candidate/census.ts":
    '  ["-p", "require(\'node:os\').userInfo().homedir"],',
  "harness/scripts/position-batch.ts": 'import { homedir } from "node:os";',
  "scripts/packaged/isolation.sb": "(version 1)",
  "scripts/packaged/controls.mjs": 'import { join } from "node:path";',
};
const siteFile = (file: string, ...more: string[]): File => ({
  path: file,
  text: [context[file] ?? "", ...more, ""].join("\n"),
});

it.each(sites)("allows site %s as it stands", (_name, file, line) => {
  expect(check(siteFile(file, `    ${line}`))).toEqual([]);
});

const sixth: ReadonlyArray<
  readonly [string, string, string, number, string[]]
> = [
  [
    "a second future-home join in the profile file",
    "harness/src/isolation.ts",
    'const extra = join(homedir, ".todo");',
    2,
    [joined],
  ],
  [
    "site 3's own line with the legacy folder",
    "harness/src/isolation.ts",
    'const protectedPaths = [legacyHome, join(homedir, ".todo-cli")];',
    2,
    [joined],
  ],
  [
    "site 4's line with the legacy folder",
    "harness/scripts/electron/candidate/census.ts",
    'lstatSync(join(home, ".todo-cli"));',
    2,
    [joined],
  ],
  [
    "site 5's line with the legacy folder",
    "harness/scripts/position-batch.ts",
    'forbidden: [join(homedir(), ".todo-cli")],',
    2,
    [joined],
  ],
  [
    "a second join in control 4's file, which holds no visible real home",
    "scripts/packaged/controls.mjs",
    'readdirSync(join(home, ".todo"));',
    2,
    [joined],
  ],
  [
    "a third line in the profile text",
    "scripts/packaged/isolation.sb",
    '(deny file-read* (subpath "@HOME@/.todo-cli/backups"))',
    2,
    [shell],
  ],
];

it.each(sixth)("refuses %s", (_name, file, line, number, kinds) => {
  const found = check(siteFile(file, line));
  expect(found).toHaveLength(kinds.length);
  kinds.forEach((kind, index) => {
    expect(found[index]).toBe(`${file}:${number} ${kind}`);
  });
});

it("refuses a sixth site in a new file, whichever way it reaches the real home", () => {
  expect(
    check({
      path: "harness/scripts/new-check.ts",
      text: 'import { homedir } from "node:os";\n\nexport const gone = join(homedir(), ".todo");\n',
    }),
  ).toEqual([
    `harness/scripts/new-check.ts:1 ${account}`,
    `harness/scripts/new-check.ts:3 ${joined}`,
    `harness/scripts/new-check.ts:3 ${account}`,
  ]);
  expect(
    check({ path: "scripts/new-check.sh", text: "ls ~/.todo-cli\n" }),
  ).toEqual([`scripts/new-check.sh:1 ${shell}`]);
  expect(
    check({ path: "scripts/new-check.sh", text: 'ls "$HOME/.todo"\n' }),
  ).toEqual([`scripts/new-check.sh:1 ${shell}`]);
  expect(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
    check({ path: "scripts/new-check.sh", text: "ls ${HOME}//.todo-cli\n" }),
  ).toEqual([`scripts/new-check.sh:1 ${shell}`]);
  expect(
    check({
      path: "harness/scripts/new-check.ts",
      text: 'const a = join(process.env.HOME, ".todo");\n',
    }),
  ).toEqual([`harness/scripts/new-check.ts:1 ${joined}`]);
  expect(
    check({
      path: "harness/scripts/new-check.ts",
      text: 'const a = join(Bun.env.HOME, ".todo-cli");\n',
    }),
  ).toEqual([`harness/scripts/new-check.ts:1 ${joined}`]);
  expect(
    check({
      path: "harness/scripts/new-check.ts",
      text: 'const home = process.env.HOME;\nconst a = join(home, ".todo");\n',
    }),
  ).toEqual([`harness/scripts/new-check.ts:2 ${joined}`]);
});

it("lets a site's file compute the real home, and nobody else", () => {
  expect(
    check({
      path: "harness/test/receipt-version.test.ts",
      text: "expect(out).not.toContain(userInfo().homedir);\n",
    }),
  ).toEqual([]);
  expect(
    check({
      path: "harness/scripts/new-check.ts",
      text: "const real = userInfo().homedir;\n",
    }),
  ).toEqual([`harness/scripts/new-check.ts:1 ${account}`]);
  expect(
    check({
      path: "scripts/new-check.ts",
      text: 'import { homedir } from "node:os";\n',
    }),
  ).toEqual([`scripts/new-check.ts:1 ${account}`]);
});

it("passes a join under a scratch HOME, however it is spelled", () => {
  expect(
    check(
      {
        path: "harness/src/m63-setup.ts",
        text: '  const directory = home && join(home, ".todo-cli");\n',
      },
      {
        path: "harness/test/position-batch.test.ts",
        text: 'const forbidden = (root: string) => [join(root, "home", ".todo")];\n',
      },
      {
        path: "harness/test/position-recipes.test.ts",
        text: '    mkdirSync(join(root, ".todo-cli"));\n',
      },
      {
        path: "apps/cli/test/read-only.test.ts",
        text: 'const directory = join(scratch.path, ".todo");\n',
      },
      {
        path: "harness/scripts/cli-fixture.mjs",
        text: 'const credential = join(process.env.HOME, "fixture-session");\nprocess.chdir(process.env.HOME);\n',
      },
    ),
  ).toEqual([]);
});

it("reads the folder names by their boundary: -routing, s and _x are not the folder, a suffix on .todo-cli still is", () => {
  expect(
    check({
      path: "harness/scripts/new-check.ts",
      text: [
        "const home = process.env.HOME;",
        'join(home, ".todo-routing");',
        'join(home, ".todos");',
        'join(home, ".todo_x");',
        'join(home, ".todo-clients");',
        "",
      ].join("\n"),
    }),
  ).toEqual([`harness/scripts/new-check.ts:5 ${joined}`]);
});

it("does not read comment lines or markdown, or code outside harness and scripts", () => {
  expect(
    check(
      {
        path: "harness/scripts/position-batch.ts",
        text: "// holds the lease and checks the disk, ~/.todo and the builds.\n/**\n * the real HOME's ~/.todo-cli\n */\n",
      },
      { path: "scripts/new-check.sh", text: "# ~/.todo-cli\n" },
      { path: "scripts/packaged/isolation.sb", text: "; @HOME@/.todo\n" },
      {
        path: "harness/README.md",
        text: "checks ~/.todo and `$HOME/.todo-cli`\n",
      },
      {
        path: "apps/cli/src/x.ts",
        text: 'import { homedir } from "node:os";\njoin(homedir(), ".todo");\n',
      },
      { path: "docs/x.sh", text: "ls ~/.todo\n" },
    ),
  ).toEqual([]);
});

it("exempts the rule's own files by exact path, not by directory or name", () => {
  const text = 'ls ~/.todo-cli\nconst a = join(homedir(), ".todo");\n';
  expect(
    check(
      { path: "scripts/guard-bash.ts", text },
      { path: "scripts/owner-folder-rule.ts", text },
      { path: "harness/test/guard-bash.test.ts", text },
      { path: "harness/test/guard-tools.test.ts", text },
      { path: "harness/test/owner-folder-rule.test.ts", text },
    ),
  ).toEqual([]);
  expect(check({ path: "harness/test/other.test.ts", text })).toEqual([
    `harness/test/other.test.ts:1 ${shell}`,
    `harness/test/other.test.ts:2 ${joined}`,
    `harness/test/other.test.ts:2 ${account}`,
  ]);
  expect(check({ path: "scripts/guard-bash.test.ts", text })).toHaveLength(3);
});

it("finds nothing in the real tracked tree, and every site is still there exactly once", () => {
  const listed = spawnSync("git", ["ls-files", "-z"], {
    cwd: repository,
    encoding: "utf8",
  }).stdout.split("\0");
  const files: File[] = [];
  for (const path of listed) {
    if (!/^(?:harness|scripts)\//.test(path)) continue;
    try {
      files.push({
        path,
        text: readFileSync(join(repository, path), "utf8"),
      });
    } catch {
      // a deleted or unreadable tracked path is not code to read
    }
  }
  expect(files.length).toBeGreaterThan(100);
  expect(check(...files)).toEqual([]);
  for (const [name, file, line] of sites) {
    const text = files.find((entry) => entry.path === file)?.text ?? "";
    const seen = text.split("\n").filter((each) => each.trim() === line);
    expect(seen, name).toHaveLength(1);
  }
});
