import { execFileSync, spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { withScratch } from "../src/scratch.ts";

// P1 b3cc2cc2: the owner-folder guard for the Read, Edit, MultiEdit, Write, NotebookEdit, LS, Glob and Grep tools. The
// hook runs as Claude Code runs it (the hook input as JSON on stdin: tool_name, tool_input, cwd; exit 2 with the reason on
// stderr to refuse), by these tables only, never live. The account's home is read at runtime, so no machine path is
// written here.
const script = fileURLToPath(
  new URL("../../scripts/guard-bash.ts", import.meta.url),
);
const home = userInfo().homedir;
const name = basename(home);
// On Windows one folder has several spellings: `C:\x`, `C:/x`, Git Bash's `/c/x`, any case, and %USERPROFILE% in each
// shell's form. The rule reads Git Bash's. Elsewhere all of these are the home itself.
const forward = home.replaceAll("\\", "/");
const gitBash = forward.replace(
  /^([A-Za-z]):/,
  (_, drive: string) => `/${drive.toLowerCase()}`,
);
/** Drops a row about /System/Volumes/Data, a second spelling of the disk, where only macOS has it. */
const onDataVolume = <Row>(row: Row): Row[] =>
  process.platform === "win32" ? [] : [row];
const scratch = "/var/folders/ab/xyz/T/todo-scratch";
// A cwd under the home, four levels deep: `../../../../` from it is the home.
const deep = `${home}/.t3/worktrees/x/y`;

const reason = (tool: string) =>
  `Refused by scripts/guard-bash.ts: this ${tool} call names or reaches the owner's real-home Todo folder (the legacy ~/.todo-cli or the future ~/.todo, STANDING-ORDERS section 4). No tool reads, writes, lists or searches it; the section 5 controls are the proof of isolation. Use a scratch HOME under the user temp folder.\n`;
const refused = (tool: string) => ({ status: 2, stderr: reason(tool) });
const passed = { status: 0, stderr: "" };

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
const call = (
  tool: string,
  toolInput: unknown,
  cwd?: string,
  where?: { env: NodeJS.ProcessEnv; cwd: string },
) =>
  hook(
    JSON.stringify({
      tool_name: tool,
      tool_input: toolInput,
      ...(cwd === undefined ? {} : { cwd }),
    }),
    where,
  );

// The tools that take one path, and the field it is in.
const fileTools: ReadonlyArray<readonly [string, (path: string) => object]> = [
  ["Read", (file_path) => ({ file_path })],
  ["Edit", (file_path) => ({ file_path, old_string: "a", new_string: "b" })],
  [
    "MultiEdit",
    (file_path) => ({
      file_path,
      edits: [{ old_string: "a", new_string: "b" }],
    }),
  ],
  ["Write", (file_path) => ({ file_path, content: "x" })],
  ["NotebookEdit", (notebook_path) => ({ notebook_path, new_source: "x" })],
  ["LS", (path) => ({ path })],
];

// Refused for every one of those tools: the folders by absolute path, by a home form and by a walk.
const core: ReadonlyArray<readonly [string, string]> = [
  [
    "the legacy folder's file by absolute path",
    `${home}/.todo-cli/session_x.json`,
  ],
  ["the future home by absolute path", `${home}/.todo`],
  ["the legacy folder by tilde", "~/.todo-cli/x"],
  ["the future home by tilde", "~/.todo/x"],
  ["a walk that enters it", `${home}/Work/../.todo-cli/x`],
  ["a case spelling", `${home}/.TODO-CLI/x`],
];
const coreAllowed: ReadonlyArray<readonly [string, string]> = [
  ["a scratch HOME's legacy folder", `${scratch}/h/.todo-cli/x`],
  ["the routing folder", `${home}/.todo-routing/x`],
  ["a path in the repository folder", `${home}/Work/todo/package.json`],
];

it.each(
  fileTools.flatMap(([tool, shape]) =>
    core.map(([row, path]) => [tool, row, shape, path] as const),
  ),
)("refuses a %s of %s", (tool, _row, shape, path) => {
  expect(call(tool, shape(path), deep)).toEqual(refused(tool));
});

it.each(
  fileTools.flatMap(([tool, shape]) =>
    coreAllowed.map(([row, path]) => [tool, row, shape, path] as const),
  ),
)("allows a %s of %s", (tool, _row, shape, path) => {
  expect(call(tool, shape(path), deep)).toEqual(passed);
});

// The whole table once, on Read: every way to write the path.
const readRefused: ReadonlyArray<readonly [string, string, string?]> = [
  ["the legacy folder's file", `${home}/.todo-cli/session_x.json`],
  ["the future home itself", `${home}/.todo`],
  ["the legacy folder with a trailing slash", `${home}/.todo-cli/`],
  ["a tilde", "~/.todo-cli/x"],
  ["a tilde and the future home", "~/.todo"],
  ["a tilde and the account's name", `~${name}/.todo-cli/x`],
  ["$HOME", "$HOME/.todo-cli/x"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["braced HOME", "${HOME}/.todo/x"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter, not a template
  ["braced HOME with a default", "${HOME:-/x}/.todo-cli/x"],
  ["a double slash", `${home}//.todo-cli`],
  ["a dot segment", `${home}/./.todo`],
  ["a .. walk that enters the folder", `${home}/Work/../.todo-cli/x`],
  ["a deeper .. walk", `${home}/a/b/../../.todo/x`],
  ["a walk that enters it and comes back out", `${home}/.todo-cli/../Work/x`],
  [
    "a relative .. walk from a cwd under the home",
    "../../../../.todo-cli/x",
    deep,
  ],
  ["a relative path from a cwd that is the home", ".todo-cli/x", home],
  ["a tilde walk", "~/Work/../.todo/x"],
  ["upper case", `${home}/.TODO-CLI/x`],
  ["mixed case", `${home}/.Todo/x`],
  ...onDataVolume<[string, string]>([
    "the data volume's spelling",
    `/System/Volumes/Data${home}/.todo-cli/x`,
  ]),
  ["a backup-named sibling", `${home}/.todo-cli-backup/x`],
  ["a suffix on the future home", `${home}/.todo.bak`],
];
const readAllowed: ReadonlyArray<readonly [string, string, string?]> = [
  ["a scratch legacy folder", `${scratch}/h/.todo-cli/x`],
  ["a relative scratch folder", ".scratch/h/.todo/a", `${home}/Work/todo`],
  ["the repository", `${home}/Work/todo/package.json`],
  [
    "the candidate 16 repository",
    `${home}/Work/todo-cli-candidate-16/DESIGN.md`,
  ],
  ["the user temp folder", `${scratch}/x`],
  ["the routing folder", `${home}/.todo-routing/x`],
  ["a plural", `${home}/.todos`],
  ["an underscore name", `${home}/.todo_x/y`],
  ["Library", `${home}/Library/x`],
  ["a tool folder", `${home}/.t3/worktrees/y`],
  ["a project's own .todo folder, not the home's", `${home}/Work/.todo/x`],
  ["a file named like the folder, deeper", `${home}/Work/todo/notes.todo-cli`],
  ["a tilde into the repository", "~/Work/todo/x"],
  ["a tilde into a tool folder", "~/.t3/x"],
  ["a walk that stays out", `${home}/Work/todo/../notes`],
];

it.each(readRefused)("refuses a Read of %s", (_row, path, cwd) => {
  expect(call("Read", { file_path: path }, cwd ?? scratch)).toEqual(
    refused("Read"),
  );
});

it.each(readAllowed)("allows a Read of %s", (_row, path, cwd) => {
  expect(call("Read", { file_path: path }, cwd ?? scratch)).toEqual(passed);
});

// Glob: the pattern resolves against `path`; a root that is a home or an ancestor reaches the folders without naming them.
// A mutable tuple, so `it.each` types each position on its own (a readonly one makes every argument a union).
type Search = [string, Record<string, string>, string?];
// One more alternative than the rule expands (32).
const manyAlternatives = Array.from({ length: 33 }, (_, i) => `a${i}`).join(
  ",",
);
const globRefused: readonly Search[] = [
  ["a pattern in the legacy folder", { pattern: "~/.todo-cli/**" }],
  [
    "a pattern in the legacy folder by path",
    { pattern: `${home}/.todo-cli/*` },
  ],
  ["a path in the future home", { path: `${home}/.todo`, pattern: "*" }],
  [
    "the folder as the pattern under the home",
    { path: home, pattern: ".todo/*" },
  ],
  [
    "a .. walk in the pattern",
    { path: deep, pattern: "../../../../.todo-cli/*" },
  ],
  [
    "a walk through a wildcard that cancels it",
    { pattern: `${home}/Work/**/../../.todo-cli/*` },
  ],
  ["a wildcard folder name", { pattern: `${home}/.t*/**` }],
  ["the home as the root", { path: home, pattern: "**/*.json" }],
  ["the home as a tilde root", { path: "~", pattern: "*" }],
  ["the home as the root, spelled twice", { path: `${home}//`, pattern: "*" }],
  ["the root of the disk", { path: "/", pattern: "**/session*.json" }],
  ["a root above the home", { path: "/Users", pattern: "**/*.json" }],
  ...onDataVolume<Search>([
    "the data volume as the root",
    { path: "/System/Volumes/Data", pattern: "**" },
  ]),
  ["a brace root", { pattern: `{${home}/.todo-cli,/tmp}/x` }],
  // A brace the expansion cannot resolve is a wildcard segment: the root stays the home, which a search reaches through.
  ["an unbalanced brace under the home", { pattern: `${home}/{x/*.ts` }],
  [
    "more alternatives than the bound under the home",
    { pattern: `${home}/{${manyAlternatives}}/*.ts` },
  ],
  ["no path, the cwd is the home", { pattern: "*.md" }, home],
];
const globAllowed: readonly Search[] = [
  ["the repository", { path: `${home}/Work/todo`, pattern: "**/*.ts" }],
  ["the repository by tilde", { path: "~/Work/todo", pattern: "**/*.ts" }],
  [
    "the candidate 16 repository",
    { path: `${home}/Work/todo-cli-candidate-16`, pattern: "design/**" },
  ],
  ["a scratch root", { path: scratch, pattern: "**/*.json" }],
  [
    "a scratch root's own folder",
    { path: `${scratch}/home`, pattern: ".todo-cli/*" },
  ],
  [
    "no path, the cwd is the repository",
    { pattern: "**/*.ts" },
    `${home}/Work/todo`,
  ],
  [
    "an absolute pattern in a tool folder",
    { pattern: `${home}/.t3/worktrees/**/*.ts` },
  ],
  ["the routing folder", { path: `${home}/.todo-routing`, pattern: "*" }],
  ["a plural", { path: `${home}/.todos`, pattern: "*" }],
  [
    "a walk that stays out",
    { path: `${home}/Work/todo`, pattern: "../todo/*.md" },
  ],
  [
    "a brace pattern in the repository",
    { path: `${home}/Work/todo`, pattern: "{a,b}/*.ts" },
  ],
];

it.each(globRefused)("refuses a Glob of %s", (_row, input, cwd) => {
  expect(call("Glob", input, cwd ?? `${home}/Work/todo`)).toEqual(
    refused("Glob"),
  );
});

it.each(globAllowed)("allows a Glob of %s", (_row, input, cwd) => {
  expect(call("Glob", input, cwd ?? `${home}/Work/todo`)).toEqual(passed);
});

// Grep: the root is `path`; `glob` and `pattern` are text, so only a home form followed by a folder counts there.
const grepRefused: readonly Search[] = [
  ["a legacy folder by tilde", { path: "~/.todo-cli", pattern: "x" }],
  ["a file in the future home", { path: `${home}/.todo/a`, pattern: "x" }],
  ["the home as the root", { path: home, pattern: "x" }],
  ["the home as a tilde root", { path: "~", pattern: "x" }],
  ["the root of the disk", { path: "/", pattern: "x" }],
  ["a root above the home", { path: "/Users", pattern: "x" }],
  ...onDataVolume<Search>([
    "the data volume as the root",
    { path: "/System/Volumes/Data", pattern: "x" },
  ]),
  [
    "a walk to the folder",
    { path: `${deep}/../../../../.todo-cli`, pattern: "x" },
  ],
  [
    "a file filter that names the folder",
    { path: `${home}/Work/todo`, glob: "~/.todo-cli/**", pattern: "x" },
  ],
  [
    "a pattern that names the folder",
    { path: `${home}/Work/todo`, pattern: "~/.todo-cli" },
  ],
  [
    "a pattern that names it by the account's home",
    { path: `${home}/Work/todo`, pattern: `${home}/.todo` },
  ],
  ["no path, the cwd is the home", { pattern: "x" }, home],
  ["no path, the cwd is the root", { pattern: "x" }, "/"],
];
const grepAllowed: readonly Search[] = [
  [
    "the repository",
    { path: `${home}/Work/todo`, pattern: "expected_version" },
  ],
  [
    "the repository with a negated filter, as a real call has it",
    {
      path: `${home}/Work/todo`,
      pattern: "from_version",
      glob: "!node_modules/**",
      output_mode: "files_with_matches",
    },
  ],
  ["the repository by tilde", { path: "~/Work/todo", pattern: "x" }],
  [
    "the candidate 16 repository",
    { path: `${home}/Work/todo-cli-candidate-16`, pattern: "Compact" },
  ],
  ["a scratch root", { path: scratch, pattern: "x" }],
  [
    "a bare folder name as the content pattern",
    { path: `${home}/Work/todo`, pattern: "\\.todo-cli" },
  ],
  ["the routing folder as text", { path: scratch, pattern: "~/.todo-routing" }],
  ["no path, the cwd is the repository", { pattern: "x" }, `${home}/Work/todo`],
  [
    "the routing folder as the root",
    { path: `${home}/.todo-routing`, pattern: "x" },
  ],
];

it.each(grepRefused)("refuses a Grep of %s", (_row, input, cwd) => {
  expect(call("Grep", input, cwd ?? `${home}/Work/todo`)).toEqual(
    refused("Grep"),
  );
});

it.each(grepAllowed)("allows a Grep of %s", (_row, input, cwd) => {
  expect(call("Grep", input, cwd ?? `${home}/Work/todo`)).toEqual(passed);
});

it("never reads a content field: a write that names the folder is allowed", () => {
  expect(
    call("Write", {
      file_path: `${scratch}/notes.md`,
      content: "see ~/.todo-cli",
    }),
  ).toEqual(passed);
  expect(
    call("Edit", {
      file_path: `${scratch}/notes.md`,
      old_string: "~/.todo-cli",
      new_string: `${home}/.todo`,
    }),
  ).toEqual(passed);
  expect(
    call("NotebookEdit", {
      notebook_path: `${scratch}/n.ipynb`,
      new_source: "ls ~/.todo-cli",
    }),
  ).toEqual(passed);
});

it("passes every tool and input it does not read", () => {
  expect(call("WebFetch", { url: "~/.todo-cli/x", path: "~/.todo" })).toEqual(
    passed,
  );
  expect(call("mcp__fs__read", { path: `${home}/.todo-cli/x` })).toEqual(
    passed,
  );
  expect(call("Read", {})).toEqual(passed);
  expect(call("Read", { file_path: 5 })).toEqual(passed);
  expect(call("Read", { file_path: "" })).toEqual(passed);
  expect(call("Glob", { pattern: 5, path: ["x"] })).toEqual(passed);
  expect(hook(JSON.stringify({ tool_name: "Read" }))).toEqual(passed);
  expect(hook(JSON.stringify({ tool_name: "Read", tool_input: null }))).toEqual(
    passed,
  );
  expect(hook(JSON.stringify({ tool_name: "Read", tool_input: "x" }))).toEqual(
    passed,
  );
  expect(
    hook(JSON.stringify({ tool_input: { file_path: "~/.todo" } })),
  ).toEqual(passed);
});

it("fails open on unreadable input, as the Bash hook does", () => {
  expect(hook("not json")).toEqual(passed);
  expect(hook("")).toEqual(passed);
  expect(hook("[]")).toEqual(passed);
  expect(hook("null")).toEqual(passed);
});

it("reads the cwd the hook gives, not the one it was started in", () => {
  // The hook runs in the repository; the relative walk is resolved against the cwd in its input.
  expect(call("Read", { file_path: "../../../../.todo-cli/x" }, deep)).toEqual(
    refused("Read"),
  );
  expect(
    call("Read", { file_path: "../../../../.todo-cli/x" }, scratch),
  ).toEqual(passed);
});

// A hook started with another HOME must still guard the account's home: the guard asks node, which reads the account
// database, and Bun's userInfo follows $HOME.
it("guards the account's home and $HOME's, whichever HOME the hook runs with", async () => {
  const account = execFileSync(
    "node",
    ["-p", "require('node:os').userInfo().homedir"],
    { encoding: "utf8", timeout: 5000 },
  ).trim();
  await withScratch("guard-tools", async (root, scratchEnv) => {
    const where = (HOME: string) => ({
      env: {
        ...process.env,
        HOME,
        USERPROFILE: HOME,
        TMPDIR: scratchEnv.TMPDIR,
      },
      cwd: root,
    });
    expect(
      call(
        "Read",
        { file_path: `${account}/.todo-cli/x` },
        root,
        where(scratchEnv.HOME),
      ),
    ).toEqual(refused("Read"));
    expect(
      call(
        "Read",
        { file_path: `${scratchEnv.HOME}/.todo/x` },
        root,
        where(scratchEnv.HOME),
      ),
    ).toEqual(refused("Read"));
    expect(
      call(
        "Read",
        { file_path: `${scratchEnv.HOME}/.t3/x` },
        root,
        where(scratchEnv.HOME),
      ),
    ).toEqual(passed);
    expect(
      call(
        "Grep",
        { path: account, pattern: "x" },
        root,
        where(scratchEnv.HOME),
      ),
    ).toEqual(refused("Grep"));
    expect(
      call(
        "Grep",
        { path: scratchEnv.HOME, pattern: "x" },
        root,
        where(scratchEnv.HOME),
      ),
    ).toEqual(refused("Grep"));
  });
});

// Every Read, Glob and Grep in the repository goes through the hook, so the real homes (a node child) are asked for only
// when the input could match. The rule is run as a child, like the hook: the harness may not import scripts/ (ADR-0010).
const rule = fileURLToPath(
  new URL("../../scripts/owner-path-rule.ts", import.meta.url),
);
const probe = `import { readFileSync } from "node:fs";
import { ownerPathRefusal } from ${JSON.stringify(rule)};
const { tool, input, cwd, home } = JSON.parse(readFileSync(0, "utf8"));
let asked = 0;
const homes = () => {
  asked += 1;
  return [home];
};
const refused = ownerPathRefusal(tool, input, {
  cwd,
  homes,
  envHome: home,
  names: (text) => homes().some((each) => text.includes(each)),
});
process.stdout.write(JSON.stringify({ refused, asked }));`;
const spawned = (tool: string, input: object, cwd: string) => {
  const run = spawnSync(process.execPath, ["-e", probe], {
    input: JSON.stringify({ tool, input, cwd, home: gitBash }),
    encoding: "utf8",
    timeout: 10_000,
  });
  const out = JSON.parse(run.stdout) as { refused: boolean; asked: number };
  return { refusedCall: out.refused, asked: out.asked };
};

it.each([
  [
    "a Read of a repository file",
    "Read",
    { file_path: `${home}/Work/todo/a.ts` },
  ],
  [
    "a Read by tilde with no folder name",
    "Read",
    { file_path: "~/Work/todo/a.ts" },
  ],
  ["a Write", "Write", { file_path: `${scratch}/a`, content: "~/.todo-cli" }],
  [
    "a tool the rule does not read",
    "WebFetch",
    { file_path: `${home}/.todo-cli/x` },
  ],
  ["a Glob in the repository", "Glob", { pattern: "**/*.ts" }],
  [
    "a Glob with a path",
    "Glob",
    { path: `${home}/Work/todo`, pattern: "src/**" },
  ],
  ["a Grep in the repository", "Grep", { pattern: "x" }],
  [
    "a Grep with a path and a filter",
    "Grep",
    { path: scratch, pattern: "x", glob: "*.ts" },
  ],
])("does not ask for the real homes on %s", (_row, tool, input) => {
  expect(spawned(tool, input, `${home}/Work/todo`)).toEqual({
    refusedCall: false,
    asked: 0,
  });
});

it.each([
  [
    "a path with the folder's name",
    "Read",
    { file_path: `${home}/.todo-cli/x` },
  ],
  [
    "a path with the name in upper case",
    "Read",
    { file_path: `${home}/.TODO/x` },
  ],
  [
    "a Glob root that is the root of the disk",
    "Glob",
    { path: "/", pattern: "*" },
  ],
  ["a Grep root that is /Users", "Grep", { path: "/Users", pattern: "x" }],
  [
    "a Grep root that is a user's home directory",
    "Grep",
    { path: "/Users/someone", pattern: "x" },
  ],
  ["a Grep root that is the env home", "Grep", { path: gitBash, pattern: "x" }],
  ["a Glob root by tilde", "Glob", { path: "~", pattern: "*" }],
  [
    "a Glob root under /System",
    "Glob",
    { path: "/System/Volumes/Data", pattern: "*" },
  ],
  [
    "a Grep content pattern naming the folder",
    "Grep",
    { pattern: "~/.todo-cli" },
  ],
])("asks for the real homes on %s", (_row, tool, input) => {
  expect(spawned(tool, input, `${home}/Work/todo`).asked).toBeGreaterThan(0);
});

const folder = [".todo", ".todo-cli"] as const;

const status = (tool: string, input: unknown, cwd = `${home}\\work\\repo`) =>
  spawnSync(process.execPath, [script], {
    input: JSON.stringify({ tool_name: tool, tool_input: input, cwd }),
    encoding: "utf8",
    timeout: 20_000,
  }).status;

describe.runIf(process.platform === "win32")("the guard on Windows", () => {
  it.concurrent.each([
    ...folder.map((name) => `ls "${home}\\${name}"`),
    ...folder.map((name) => `ls ${forward}/${name}/todo.db`),
    `ls ${gitBash}/${folder[0]}`,
    `ls ${forward.toUpperCase()}/${folder[0]}`,
    `cmd /c dir %USERPROFILE%\\${folder[0]}`,
    `powershell -c "ls $env:USERPROFILE\\${folder[0]}"`,
    `ls "$USERPROFILE/${folder[1]}"`,
  ])(
    "refuses %s",
    (command) => {
      expect(status("Bash", { command })).toBe(2);
    },
    60_000,
  );

  it.concurrent.each([
    `ls ${forward}/work/${folder[0]}`,
    `ls ${forward}/${folder[0]}s`,
    `ls C:/scratch/${folder[0]}/todo.db`,
    "ls",
  ])(
    "passes %s",
    (command) => {
      expect(status("Bash", { command })).toBe(0);
    },
    60_000,
  );

  it("reads the paths of the file and search tools the same way", () => {
    const named = `${home}\\${folder[0]}\\todo.db`;
    expect(status("Read", { file_path: named })).toBe(2);
    expect(status("Edit", { file_path: named.toLowerCase() })).toBe(2);
    expect(status("Read", { file_path: `..\\..\\${folder[0]}\\x` })).toBe(2);
    expect(status("Glob", { path: home, pattern: "**/*.db" })).toBe(2);
    expect(status("Grep", { path: "C:\\", pattern: "x" })).toBe(2);
    expect(status("Read", { file_path: `${home}\\work\\a.ts` })).toBe(0);
    expect(status("Glob", { path: `${home}\\work`, pattern: "*.ts" })).toBe(0);
    expect(basename(home)).not.toBe("");
  }, 60_000);

  it("reads a path from the drive's root, and the long form of one", () => {
    const long = `\\\\?\\${home}\\${folder[0]}\\todo.db`;
    expect(status("Read", { file_path: long })).toBe(2);
    expect(status("Grep", { path: "\\Users", pattern: "x" })).toBe(2);
    expect(status("Glob", { pattern: "/Users/**/*.db" })).toBe(2);
    expect(status("Grep", { path: "\\scratch", pattern: "x" })).toBe(0);
  }, 60_000);

  it("knows a search above the account's home when it runs with another", () => {
    const other = "C:\\scratch";
    const search = (path: string) =>
      call("Grep", { path, pattern: "x" }, other, {
        env: { ...process.env, HOME: other, USERPROFILE: other },
        cwd: process.cwd(),
      });
    expect(search("C:\\Users")).toEqual(refused("Grep"));
    expect(search("C:\\")).toEqual(refused("Grep"));
    expect(search("C:\\Windows")).toEqual(passed);
  }, 60_000);
});
