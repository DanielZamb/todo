import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { prepareArgv } from "../src/argv.ts";
import { firstRun, firstRunNotice } from "../src/first-run.ts";
import {
  hasNonReadOnlyFlag,
  isNonReadOnlyFlag,
} from "../src/read-only-argv.ts";
import { manualPage } from "../src/reference.ts";

// P1 f9e70b82 + P3 2c48a8d1. A read-only or command-less/group-only usage invocation writes nothing under the Todo home,
// so the first-run marker and the notice belong to runnable non-read-only commands (or invocations with write flags or
// trailing `-- <args>`). Never touches `homedir()`: `runCli` checks run inside isolated scratch `HOME` directories.

const readOnly = (argv: readonly string[]) => prepareArgv(argv).readOnly;

it("treats exactly the commands that print text or read local metadata as read-only", () => {
  const read = [
    // The L3's four: help, version, schema and the man page.
    [],
    ["--help"],
    ["-h"],
    ["help"],
    ["help", "list"],
    ["help", "config", "get"],
    ["list", "--help"],
    ["batch-edit", "--help"],
    ["import", "--help"],
    ["add", "-h"],
    ["review", "daily", "--help"],
    ["snapshot", "--help"],
    ["snapshot", "list", "--help"],
    ["help", "snapshot", "show"],
    ["profile", "--help"],
    ["profile", "list", "--help"],
    ["profile", "use", "--help"],
    ["profile", "delete", "--help"],
    ["lookup", "--help"],
    ["init", "--help"],
    ["config", "set", "--help"],
    ["add", "--title", "x", "--help"],
    ["--version"],
    ["-v"],
    ["schema"],
    ["schema", "--list"],
    ["schema", "add"],
    ["schema", "snapshot list"],
    ["man"],
    ["man", "list"],
    ["man", "snapshot list"],
    ["--format", "json", "man"],
    ["completion"],
    ["completion", "bash"],
    ["completion", "zsh"],
    ["completion", "fish"],
    ["--format", "json", "completion", "zsh"],
    // Onboarding text and local metadata: the brief's "anything else that only reads local metadata".
    ["--help-human-flag"],
    ["list", "--help-human-flag"],
    ["config", "show"],
    ["config", "get", "db.path"],
    ["config", "show", "--format", "json"],
    ["--format", "json", "config", "show"],
    ["--profile", "work", "config", "get", "write-mode"],
    ["server", "status"],
    ["server", "status", "--format", "json"],
    ["server", "status", "--label", "com.todo.server.dev"],
    ["whoami"],
    ["whoami", "--format", "json"],
    ["--profile", "work", "whoami"],
    ["whoami", "--credential-profile", "work"],
    ["diagnostics"],
    ["diagnostics", "--server", "http://127.0.0.1:4311"],
    ["diagnostics", "--detail", "--format", "json"],
    ["diagnostics", "--follow", "--interval", "500"],
    ["diagnostics", "runs"],
    ["diagnostics", "runs", "--server", "http://127.0.0.1:4311"],
    ["diagnostics", "show", "--run", "11111111-1111-4111-8111-111111111111"],
    ["diagnostics", "export", "--run", "11111111-1111-4111-8111-111111111111"],
    [
      "diagnostics",
      "compare",
      "--before",
      "11111111-1111-4111-8111-111111111111",
      "--after",
      "22222222-2222-4222-8222-222222222222",
    ],
    ["top"],
    ["top", "--server", "http://127.0.0.1:4311", "--format", "json"],
    ["top", "--interval", "500", "--format", "json"],
    ["profiler", "runs"],
    ["profiler", "show", "11111111-1111-4111-8111-111111111111"],
    ["profiler", "export", "11111111-1111-4111-8111-111111111111"],
    [
      "profiler",
      "compare",
      "--before",
      "11111111-1111-4111-8111-111111111111",
      "--after",
      "22222222-2222-4222-8222-222222222222",
    ],
    // P3 2c48a8d1: command-less and parent-only group calls with no write/interactive flag or trailing `-- <args>`.
    ["--format", "json"],
    ["--no-color"],
    ["--profile", "work"],
    ["--credential-profile", "ops"],
    ["--format", "json", "--no-color"],
    ["--unknown-flag"],
    ["--json"],
    ["-x"],
    ["--"],
    ["--format", "json", "--"],
    ["config"],
    ["config", "--format", "json"],
    ["profile"],
    ["profile", "--no-color"],
    ["remote"],
    ["remote", "--help"],
    ["remote", "add", "--help"],
    ["remote", "list"],
    ["remote", "list", "--format", "json"],
    ["remote", "status"],
    ["remote", "status", "desk"],
    ["remote", "route"],
    ["--remote", "desk"],
    ["--remote", "desk", "whoami"],
    ["server"],
    ["snapshot"],
    ["profiler"],
    ["token"],
    ["review"],
    ["sync"],
  ];
  for (const argv of read) expect(readOnly(argv), argv.join(" ")).toBe(true);
});

it("leaves every command that can write, and every argv it cannot place, not read-only", () => {
  const write = [
    ["init"],
    ["init", "--password-stdin"],
    ["login"],
    ["logout"],
    ["reset-passphrase"],
    ["reset-passphrase", "--password-stdin"],
    ["token", "list"],
    ["token", "issue", "ci"],
    ["token", "revoke", "ci"],
    ["list"],
    ["list", "--format", "json"],
    ["catalog"],
    ["catalog", "--view", "today"],
    ["catalog", "--known-generation", "initial"],
    ["add", "--title", "x"],
    ["depend", "t1", "--on", "t2", "--expected-version", "1"],
    ["undepend", "t1", "--from", "t2", "--expected-version", "1"],
    ["graph", "t1"],
    ["graph", "t1", "--format", "mermaid"],
    ["batch-depend", "--file", "edges.json"],
    ["batch-edit", "changes.json"],
    ["import", "tasks.json"],
    ["attach", "task-1", "notes.txt"],
    ["detach", "task-1", "att-1", "--dry-run"],
    ["label-attachment", "task-1", "att-1"],
    ["attach-many", "attachments.json", "--dry-run"],
    ["upload-attachment", "task-1", "shot.png"],
    ["attachment-image", "task-1", "att-1"],
    ["skip", "task-1", "--expected-version", "1"],
    ["parse", "buy milk"],
    ["review", "daily"],
    ["sync", "obsidian"],
    ["snapshot", "create"],
    ["snapshot", "create", "--reason", "manual"],
    ["snapshot", "list"],
    ["snapshot", "show", "00000000-0000-0000-0000-000000000000"],
    ["snapshot", "restore", "00000000-0000-0000-0000-000000000000"],
    ["snapshot", "prune"],
    ["profile", "list"],
    ["profile", "use", "work"],
    ["profile", "use", "--clear"],
    ["profile", "delete", "work"],
    ["lookup", "--prefix", "ab"],
    ["diagnostics", "import", "--file", "batch.json"],
    ["diagnostics", "import", "--file", "batch.json", "--dry-run"],
    ["profiler", "ingest", "batch.json"],
    ["profiler", "ingest", "batch.json", "--dry-run"],
    ["config", "set", "write-mode", "direct"],
    ["server", "install"],
    ["server", "update"],
    ["server", "repair"],
    ["server", "restart"],
    ["server", "uninstall"],
    // `schema`, `man`, `completion` and `config show` only read when they are the command, not when a command precedes them.
    ["list", "schema"],
    ["list", "man"],
    ["list", "completion"],
    ["list", "whoami"],
    ["list", "diagnostics"],
    ["list", "top"],
    ["list", "profiler", "runs"],
    ["list", "config", "get"],
    ["manual"],
    ["schemas"],
    ["completions"],
    ["config", "bogus"],
    ["profile", "bogus"],
    ["server", "bogus"],
    // `--version` and `-v` count only alone, as the runner treats them.
    ["--version", "list"],
    ["list", "--version"],
    ["-v", "list"],
    // `--` ends the options: what follows is a value, not a flag.
    ["list", "--", "--help"],
    ["add", "--", "-h"],
    ["config", "set", "db.path", "--", "--help"],
    ["--", "list"],
    ["--", "--help"],
    ["config", "--", "--help"],
    // A value that looks like a flag is a value.
    ["add", "--title", "-h"],
    ["add", "--title=-h"],
    ["add", "--title=--help"],
    // Command-less or group-only invocations carrying write, routing, interactive, or negated write flags stay non-read-only.
    ["--db", "/tmp/x"],
    ["config", "--db", "/tmp/x"],
    ["--wizard"],
    ["config", "--wizard"],
    ["--direct"],
    ["--direct", "list"],
    ["--require-server"],
    ["--title", "x"],
    ["--password-stdin"],
    ["--force"],
    ["--no-direct"],
    ["--no-require-server"],
    ["--no-wizard"],
    ["--no-force"],
    ["config", "--no-direct"],
    ["remote", "add", "desk", "http://192.168.1.20:4311"],
    ["remote", "link", "desk", "http://192.168.1.20:4311"],
    ["remote", "use", "desk"],
    ["remote", "use", "--clear"],
    ["remote", "token", "desk"],
    ["remote", "remove", "desk"],
    ["remote", "unlink", "desk"],
    ["remote", "route", "add", "desk", "http://192.168.1.20:4311"],
    ["remote", "route", "remove", "desk", "1"],
    ["remote", "route", "reorder", "desk", "2", "1"],
    ["list", "--remote", "desk"],
  ];
  for (const argv of write) expect(readOnly(argv), argv.join(" ")).toBe(false);
});

it("is read-only for the manual's commands exactly where the set says, so a new command starts as a writer", () => {
  const index = manualPage("index") ?? "";
  const names = [...index.matchAll(/^- todo man '?([^'\n]+)'?$/gmu)].map(
    (match) => match[1] as string,
  );
  expect(names).toEqual([
    "init",
    "login",
    "logout",
    "whoami",
    "reset-passphrase",
    "token",
    "token issue",
    "token list",
    "token revoke",
    "add",
    "list",
    "show",
    "edit",
    "done",
    "cancel",
    "reopen",
    "skip",
    "rm",
    "move",
    "copy",
    "revert",
    "depend",
    "undepend",
    "graph",
    "batch-depend",
    "batch-edit",
    "import",
    "attach",
    "label-attachment",
    "detach",
    "attach-many",
    "upload-attachment",
    "attachment-image",
    "history",
    "catalog",
    "review",
    "review daily",
    "review weekly",
    "export",
    "sync",
    "sync obsidian",
    "snapshot",
    "snapshot create",
    "snapshot list",
    "snapshot show",
    "snapshot restore",
    "snapshot prune",
    "profile",
    "profile list",
    "profile create",
    "profile delete",
    "profile use",
    "lookup",
    "parse",
    "diagnostics",
    "diagnostics rejections",
    "diagnostics import",
    "diagnostics runs",
    "diagnostics show",
    "diagnostics export",
    "diagnostics compare",
    "top",
    "profiler",
    "profiler ingest",
    "profiler runs",
    "profiler show",
    "profiler export",
    "profiler compare",
    "config",
    "config show",
    "config get",
    "config set",
    "man",
    "schema",
    "completion",
    "server",
    "server status",
    "server install",
    "server update",
    "server repair",
    "server restart",
    "server uninstall",
    "remote",
    "remote add",
    "remote list",
    "remote status",
    "remote use",
    "remote token",
    "remote remove",
    "remote route",
    "remote route add",
    "remote route remove",
    "remote route reorder",
  ]);
  const reads = names.filter((name) => readOnly(name.split(" "))).sort();
  expect(reads).toEqual([
    "completion",
    "config",
    "config get",
    "config show",
    "diagnostics",
    "diagnostics compare",
    "diagnostics export",
    "diagnostics rejections",
    "diagnostics runs",
    "diagnostics show",
    "man",
    "profile",
    "profiler",
    "profiler compare",
    "profiler export",
    "profiler runs",
    "profiler show",
    "remote",
    "remote list",
    "remote route",
    "remote status",
    "review",
    "schema",
    "server",
    "server status",
    "snapshot",
    "sync",
    "token",
    "top",
    "whoami",
  ]);
});

it("names the command the trace uses by its subcommand, config included", () => {
  expect(prepareArgv(["config", "show"]).command).toBe("config.show");
  expect(prepareArgv(["config", "set", "write-mode", "direct"]).command).toBe(
    "config.set",
  );
  expect(prepareArgv(["review", "daily"]).command).toBe("review.daily");
  expect(prepareArgv(["sync", "obsidian"]).command).toBe("sync.obsidian");
  expect(prepareArgv(["snapshot", "list"]).command).toBe("snapshot.list");
  expect(prepareArgv(["snapshot", "restore", "id"]).command).toBe(
    "snapshot.restore",
  );
  expect(prepareArgv(["profile", "list"]).command).toBe("profile.list");
  expect(prepareArgv(["profile", "delete", "work"]).command).toBe(
    "profile.delete",
  );
  expect(prepareArgv(["lookup", "--prefix", "ab"]).command).toBe("lookup");
  expect(prepareArgv(["batch-edit", "changes.json"]).command).toBe(
    "batch-edit",
  );
  expect(prepareArgv(["import", "tasks.json"]).command).toBe("import");
  expect(prepareArgv(["token", "list"]).command).toBe("token.list");
  expect(prepareArgv(["diagnostics"]).command).toBe("diagnostics");
  expect(prepareArgv(["diagnostics", "--follow"]).command).toBe(
    "diagnostics.follow",
  );
  expect(
    prepareArgv(["diagnostics", "import", "--file", "b.json"]).command,
  ).toBe("diagnostics.import");
  expect(prepareArgv(["diagnostics", "runs", "--cursor", "10"]).command).toBe(
    "diagnostics.runs",
  );
  expect(prepareArgv(["diagnostics", "show", "--run", "run-1"]).command).toBe(
    "diagnostics.show",
  );
  expect(
    prepareArgv(["diagnostics", "export", "--run", "run-1", "--cursor", "2"])
      .command,
  ).toBe("diagnostics.export");
  expect(
    prepareArgv(["diagnostics", "compare", "--before", "a", "--after", "b"])
      .command,
  ).toBe("diagnostics.compare");
  expect(prepareArgv(["top"]).command).toBe("top");
  expect(prepareArgv(["profiler", "ingest", "b.json"]).command).toBe(
    "profiler.ingest",
  );
  expect(prepareArgv(["profiler", "runs", "--cursor", "10"]).command).toBe(
    "profiler.runs",
  );
  expect(prepareArgv(["profiler", "show", "run-1"]).command).toBe(
    "profiler.show",
  );
  expect(
    prepareArgv(["profiler", "export", "run-1", "--cursor", "2"]).command,
  ).toBe("profiler.export");
  expect(
    prepareArgv(["profiler", "compare", "--before", "a", "--after", "b"])
      .command,
  ).toBe("profiler.compare");
  expect(prepareArgv(["help", "list"]).command).toBe("list");
});

// Every entry under `directory`, with its kind, mode and size, so a test sees a changed byte and a changed mode.
const listing = (directory: string, base = directory): string[] =>
  readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const path = join(directory, name);
      const info = statSync(path);
      const kind = info.isDirectory() ? "dir" : "file";
      const open = process.platform === "win32" && !isPrivate(path);
      const mode =
        process.platform === "win32"
          ? { dir: "700", file: "600" }[kind] + (open ? " open to others" : "")
          : (info.mode & 0o777).toString(8);
      const entry = `${path.slice(base.length).replaceAll("\\", "/")} ${kind} ${mode} ${info.isDirectory() ? 0 : info.size}`;
      return info.isDirectory() ? [entry, ...listing(path, base)] : [entry];
    });

it("shows the notice once and writes exactly the marker into a directory it creates", () => {
  const scratch = createScratchDirectory("todo-first-run-");
  try {
    const directory = join(scratch.path, ".todo");
    const notices: string[] = [];
    expect(listing(scratch.path)).toEqual([]);

    expect(firstRun(directory, (text) => notices.push(text))).toBe(true);
    expect(notices).toEqual([firstRunNotice]);
    const marker = readFileSync(
      join(directory, ".first_run_disclaimer_seen"),
      "utf8",
    );
    expect(marker).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u,
    );
    expect(listing(scratch.path)).toEqual([
      "/.todo dir 700 0",
      `/.todo/.first_run_disclaimer_seen file 600 ${marker.length}`,
    ]);

    // The second call shows nothing and leaves every byte and mode as it was.
    const before = listing(scratch.path);
    expect(firstRun(directory, (text) => notices.push(text))).toBe(false);
    expect(notices).toEqual([firstRunNotice]);
    expect(listing(scratch.path)).toEqual(before);
    expect(
      readFileSync(join(directory, ".first_run_disclaimer_seen"), "utf8"),
    ).toBe(marker);
  } finally {
    scratch.remove();
  }
}, 60_000);

it("classifies negated write flags directly and keeps command-less/group-only usage errors out of scratch HOME", () => {
  expect(isNonReadOnlyFlag("--no-color")).toBe(false);
  expect(isNonReadOnlyFlag("--no-direct")).toBe(true);
  expect(isNonReadOnlyFlag("--no-wizard")).toBe(true);
  expect(hasNonReadOnlyFlag(new Map([["--format", ["json"]]]))).toBe(false);
  expect(hasNonReadOnlyFlag(new Map([["--db", ["/tmp/x"]]]))).toBe(true);

  const scratch = createScratchDirectory("todo-commandless-");
  try {
    const runner = join(scratch.path, "run.ts");
    const programUrl = new URL("../src/program.ts", import.meta.url).href;
    writeFileSync(
      runner,
      `import { runCli } from ${JSON.stringify(programUrl)}; process.exitCode = await runCli(process.argv.slice(2), "test");\n`,
    );

    const refusals: ReadonlyArray<{
      readonly argv: readonly string[];
      readonly format: "json" | "md";
      readonly message: string;
    }> = [
      {
        argv: ["config"],
        format: "md",
        message: "a subcommand is required; run todo --help",
      },
      {
        argv: ["profile"],
        format: "md",
        message: "a subcommand is required; run todo --help",
      },
      {
        argv: ["server"],
        format: "md",
        message: "a subcommand is required; run todo --help",
      },
      {
        argv: ["--format", "json"],
        format: "json",
        message: "a subcommand is required; run todo --help",
      },
      {
        argv: ["--no-color"],
        format: "md",
        message: "a subcommand is required; run todo --help",
      },
      {
        argv: ["--profile", "work"],
        format: "md",
        message: "a subcommand is required; run todo --help",
      },
      {
        argv: ["--unknown-flag"],
        format: "md",
        message: "Unrecognized flag: --unknown-flag in command todo",
      },
    ];

    for (const [index, entry] of refusals.entries()) {
      const home = join(scratch.path, `home-${index}`);
      mkdirSync(home, { recursive: true, mode: 0o700 });
      const res = spawnSync("bun", ["--no-install", runner, ...entry.argv], {
        cwd: scratch.path,
        encoding: "utf8",
        env: {
          HOME: home,
          USERPROFILE: home,
          NO_COLOR: "1",
          PATH: process.env.PATH ?? "",
        },
      });
      expect(res.status, entry.argv.join(" ")).toBe(2);
      expect(res.stderr).not.toContain(firstRunNotice);
      expect(existsSync(join(home, ".todo"))).toBe(false);
      expect(
        readdirSync(home).filter(
          (name) => name !== "Library" && name !== ".bun",
        ),
      ).toEqual([]);
      if (entry.format === "json") {
        expect(res.stderr).toBe("");
        expect(JSON.parse(res.stdout)).toMatchObject({
          code: "invalid_args",
          message: entry.message,
          exit_code: 2,
        });
      } else {
        expect(res.stdout).toBe("");
        expect(res.stderr).toContain("- code: invalid_args");
        expect(res.stderr).toContain(`- message: ${entry.message}`);
      }
    }

    // Runnable non-read-only command still writes marker + notice once.
    const writeHome = join(scratch.path, "home-write");
    mkdirSync(writeHome, { recursive: true, mode: 0o700 });
    const writeRes = spawnSync(
      "bun",
      ["--no-install", runner, "config", "set", "write-mode", "direct"],
      {
        cwd: scratch.path,
        encoding: "utf8",
        env: {
          HOME: writeHome,
          USERPROFILE: writeHome,
          NO_COLOR: "1",
          PATH: process.env.PATH ?? "",
        },
      },
    );
    expect(writeRes.status).toBe(0);
    expect(writeRes.stderr).toBe(firstRunNotice);
    expect(
      existsSync(join(writeHome, ".todo", ".first_run_disclaimer_seen")),
    ).toBe(true);
  } finally {
    scratch.remove();
  }
}, 60_000);
