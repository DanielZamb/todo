import { readdirSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { renderFailure } from "../src/failure-output.ts";
import { unrecognizedFlagHint } from "../src/flag-hints.ts";
import { type CliFailure, ErrorResponse } from "../src/output.ts";
import { runCli } from "../src/program.ts";
import { manualPage, schemaOutput } from "../src/reference.ts";
import { guides } from "../src/reference-guides.ts";

function captureCliFailure(fn: () => void): CliFailure {
  try {
    fn();
  } catch (error) {
    return error as CliFailure;
  }
  throw new Error("Expected CliFailure");
}

async function captureRunCli(argv: readonly string[]) {
  const scratch = createScratchDirectory("todo-help-hints-");
  const priorHome = process.env.HOME;
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];

  process.env.HOME = scratch.path;
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stdoutChunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    const cb = rest.find((arg) => typeof arg === "function") as
      | ((err?: Error | null) => void)
      | undefined;
    cb?.(null);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stderrChunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    const cb = rest.find((arg) => typeof arg === "function") as
      | ((err?: Error | null) => void)
      | undefined;
    cb?.(null);
    return true;
  }) as typeof process.stderr.write;

  try {
    const exitCode = await runCli(argv, "test", { home: scratch.path });
    const homeEntries = readdirSync(scratch.path);
    return {
      exitCode,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
      homeEntries,
    };
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    if (priorHome === undefined) delete process.env.HOME;
    else process.env.HOME = priorHome;
    scratch.remove();
  }
}

describe("CLI --help and man decluttering (P2 98645661)", () => {
  it("keeps read-only-home --help prefix invariants while showing globals once on root todo and putting command flags and examples first on subcommands", async () => {
    for (const rootArgv of [[], ["--help"], ["-h"], ["help"]]) {
      const res = await captureRunCli(rootArgv);
      expect(res.exitCode, rootArgv.join(" ")).toBe(0);
      expect(res.stderr).toBe("");
      expect(res.homeEntries).toEqual([]);
      expect(res.stdout).toMatch(
        /^DESCRIPTION\n {2}Purpose:\nManage Tasks in a Profile\.\n\nDefaults and flags:\n/u,
      );
      expect(res.stdout).toContain(
        "--db <path> (default TODO_DB, config db.path, then ~/.todo/todo.db)",
      );
      expect(res.stdout).toContain("--direct | --require-server");
      expect(res.stdout).toContain("Common filters & discovery:");
      expect(res.stdout).toContain("--ready");
      expect(res.stdout).toContain("--blocked");
      expect(res.stdout).toContain("--fields <a,b,...>");
      expect(res.stdout).toContain("--compact");
      expect(res.stdout).toContain("todo man index");
    }

    const checks: ReadonlyArray<{
      readonly argv: readonly string[];
      readonly name: keyof typeof guides;
      readonly expectedFlag: string;
    }> = [
      { argv: ["list", "--help"], name: "list", expectedFlag: "--ready" },
      { argv: ["help", "list"], name: "list", expectedFlag: "--blocked" },
      { argv: ["add", "-h"], name: "add", expectedFlag: "--parse <text>" },
      {
        argv: ["edit", "--help"],
        name: "edit",
        expectedFlag: "--append-desc <text>",
      },
      {
        argv: ["show", "--help"],
        name: "show",
        expectedFlag: "--fields <a,b,...>",
      },
      {
        argv: ["init", "--help"],
        name: "init",
        expectedFlag: "--password-stdin",
      },
      {
        argv: ["config", "set", "--help"],
        name: "config set",
        expectedFlag: "(none — command-specific)",
      },
      {
        argv: ["review", "daily", "--help"],
        name: "review daily",
        expectedFlag: "(none — command-specific)",
      },
      {
        argv: ["logout", "--help"],
        name: "logout",
        expectedFlag: "(none — command-specific)",
      },
    ];

    for (const check of checks) {
      const res = await captureRunCli(check.argv);
      const guide = guides[check.name];
      expect(res.exitCode, check.argv.join(" ")).toBe(0);
      expect(res.stderr).toBe("");
      expect(res.homeEntries).toEqual([]);

      // Exact read-only-home.test.ts prefix check:
      expect(
        res.stdout.startsWith(
          `DESCRIPTION\n  Purpose:\n${guide.purpose}\n\nDefaults and flags:\n`,
        ),
        check.name,
      ).toBe(true);

      // No repeated global-flag wall in DESCRIPTION
      const descriptionEnd = res.stdout.indexOf("\n\nUSAGE\n");
      const description =
        descriptionEnd >= 0 ? res.stdout.slice(0, descriptionEnd) : res.stdout;
      expect(description).not.toContain("--direct | --require-server");
      expect(description).not.toContain(
        "--db <path> (default TODO_DB, config db.path, then ~/.todo/todo.db)",
      );
      expect(description).not.toContain(
        "Global --credential-profile <name> selects",
      );

      // Command flags and Examples appear before the single-line Global flags pointer
      const flagIdx = description.indexOf(check.expectedFlag);
      const examplesIdx = description.indexOf("\n\nExamples:\n");
      const globalRefIdx = description.indexOf("\n\nGlobal flags: ");
      expect(flagIdx, check.name).toBeGreaterThan(-1);
      expect(examplesIdx, check.name).toBeGreaterThan(flagIdx);
      expect(globalRefIdx, check.name).toBeGreaterThan(examplesIdx);
    }

    const jsonHelp = await captureRunCli([
      "list",
      "--help",
      "--format",
      "json",
    ]);
    expect(jsonHelp.exitCode).toBe(0);
    expect(jsonHelp.stderr).toBe("");
    const parsedJson = JSON.parse(jsonHelp.stdout) as {
      generated_at: string;
      text: string;
    };
    expect(parsedJson.text).not.toContain("--direct | --require-server");
    expect(parsedJson.text).toContain("--ready");
  });

  it("centralizes global flags, routing, credential selection, quick filters, and Profile counts in todo man index", () => {
    const index = manualPage("index") ?? "";
    expect(
      index.startsWith(
        "# Todo CLI Manual\n\nAvailable manual pages:\n- todo man init\n",
      ),
    ).toBe(true);
    expect(index).toContain("## Global flags");
    expect(index).toContain(
      "--db <path> (default TODO_DB, config db.path, then ~/.todo/todo.db)",
    );
    expect(index).toContain("--direct | --require-server");
    expect(index).toContain(
      "Global --credential-profile <name> selects the saved credential",
    );
    expect(index).toContain("### Quick filters & discovery");
    expect(index).toContain("--ready");
    expect(index).toContain("--blocked");
    expect(index).toContain("open_task_count");
    expect(index).toContain("inbox_task_count");
    expect(index).toContain("visible_task_count");
  });

  it("declutters per-command manual pages, puts flags and examples near the top, and keeps schema $comment unchanged", () => {
    for (const name of [
      "list",
      "add",
      "edit",
      "show",
      "done",
      "init",
      "logout",
      "profile list",
      "depend",
      "graph",
      "snapshot create",
      "diagnostics",
    ] as const) {
      const page = manualPage(name) ?? "";
      const guide = guides[name];
      expect(
        page.startsWith(
          `# todo man ${name}\n\n## Synopsis\n\n${guide.synopsis}\n`,
        ),
        name,
      ).toBe(true);
      expect(page, name).not.toContain("--direct | --require-server");
      expect(page, name).not.toContain(
        "--db <path> (default TODO_DB, config db.path, then ~/.todo/todo.db)",
      );
      expect(page, name).not.toContain(
        "Global --credential-profile <name> selects the saved credential",
      );
      expect(page, name).toContain("todo man index");

      const flagsIdx = page.indexOf("## Flags");
      const examplesIdx = page.indexOf("## Practical examples");
      const outputIdx = page.indexOf("## Output contracts");
      const concurrencyIdx = page.indexOf("## Concurrency");
      const authIdx = page.indexOf("## Auth");
      expect(flagsIdx, name).toBeGreaterThan(-1);
      expect(examplesIdx, name).toBeGreaterThan(flagsIdx);
      expect(outputIdx, name).toBeGreaterThan(examplesIdx);
      expect(concurrencyIdx, name).toBeGreaterThan(outputIdx);
      expect(authIdx, name).toBeGreaterThan(concurrencyIdx);
    }

    const profileListPage = manualPage("profile list") ?? "";
    expect(profileListPage).toContain("open_task_count");
    expect(profileListPage).toContain("inbox_task_count");
    expect(profileListPage).toContain("visible_task_count");

    // schemaOutput retains full credentialSelection & routing in $comment
    const listSchema = schemaOutput("list", false) as { $comment?: string };
    expect(listSchema.$comment).toContain(
      "Global --credential-profile <name> selects the saved credential",
    );
    expect(listSchema.$comment).toContain(
      "Global --direct and --require-server are mutually exclusive.",
    );
  });
});

describe("Wrong-flag recovery hints (P2 98645661)", () => {
  it("hints on all 8 common wrong-flag guesses in both prepareArgv and end-to-end runCli without writing HOME", async () => {
    const cases: ReadonlyArray<{
      readonly argv: readonly string[];
      readonly expectedSubstrings: readonly string[];
      readonly unexpectedSubstrings?: readonly string[];
    }> = [
      {
        argv: ["list", "--all"],
        expectedSubstrings: [
          "Unrecognized flag: --all in command todo list.",
          "todo list --status all",
          "already returns all statuses",
        ],
      },
      {
        argv: ["list", "--no-all"],
        expectedSubstrings: [
          "Unrecognized flag: --no-all in command todo list.",
          "already returns all statuses",
        ],
      },
      {
        argv: ["list", "--search", "round 3"],
        expectedSubstrings: [
          "Unrecognized flag: --search in command todo list.",
          "--text <query>",
          "--filter <typed words>",
        ],
      },
      {
        argv: ["list", "--search=round3"],
        expectedSubstrings: [
          "Unrecognized flag: --search in command todo list.",
          "--text <query>",
        ],
      },
      {
        argv: ["list", "--no-search"],
        expectedSubstrings: [
          "Unrecognized flag: --no-search in command todo list.",
          "--text <query>",
        ],
      },
      {
        argv: ["list", "--query", "diagnostics"],
        expectedSubstrings: [
          "Unrecognized flag: --query in command todo list.",
          "--text <query>",
          "--filter <typed words>",
        ],
      },
      {
        argv: ["list", "--no-query"],
        expectedSubstrings: [
          "Unrecognized flag: --no-query in command todo list.",
          "--text <query>",
        ],
      },
      {
        argv: ["add", "--title", "Buy milk"],
        expectedSubstrings: [
          "Unrecognized flag: --title in command todo add.",
          "positional words instead",
          "todo edit <task-id> --title",
        ],
      },
      {
        argv: ["add", "--title=Buy"],
        expectedSubstrings: [
          "Unrecognized flag: --title in command todo add.",
          "positional words instead",
        ],
      },
      {
        argv: ["add", "--no-title"],
        expectedSubstrings: [
          "Unrecognized flag: --no-title in command todo add.",
          "positional words instead",
        ],
      },
      {
        argv: ["add", "Buy milk", "--description", "details"],
        expectedSubstrings: [
          "Unrecognized flag: --description in command todo add.",
          "Use --desc <text> instead.",
        ],
      },
      {
        argv: ["add", "Buy milk", "--no-description"],
        expectedSubstrings: [
          "Unrecognized flag: --no-description in command todo add.",
          "Use --desc <text> instead.",
        ],
      },
      {
        argv: [
          "edit",
          "task-123",
          "--description",
          "details",
          "--expected-version",
          "1",
        ],
        expectedSubstrings: [
          "Unrecognized flag: --description in command todo edit.",
          "--desc <text>",
          "--append-desc <text>",
        ],
      },
      {
        argv: [
          "edit",
          "task-123",
          "--no-description",
          "--expected-version",
          "1",
        ],
        expectedSubstrings: [
          "Unrecognized flag: --no-description in command todo edit.",
          "--append-desc <text>",
        ],
      },
      {
        argv: ["show", "--prefix", "461b5b5b"],
        expectedSubstrings: [
          "Unrecognized flag: --prefix in command todo show.",
          "todo show <hex-prefix>",
          "todo list --prefix <hex-prefix>",
          "todo lookup --prefix <hex-prefix>",
        ],
      },
      {
        argv: ["show", "--prefix=461b5b5b"],
        expectedSubstrings: [
          "Unrecognized flag: --prefix in command todo show.",
          "todo show <hex-prefix>",
        ],
      },
      {
        argv: ["show", "--no-prefix"],
        expectedSubstrings: [
          "Unrecognized flag: --no-prefix in command todo show.",
          "todo show <hex-prefix>",
        ],
      },
      {
        argv: ["list", "--json"],
        expectedSubstrings: [
          "Unrecognized flag: --json in command todo list.",
          "Use --format json instead.",
        ],
      },
      {
        argv: ["show", "461b5b5b", "--no-json"],
        expectedSubstrings: [
          "Unrecognized flag: --no-json in command todo show.",
          "Use --format json instead.",
        ],
      },
      {
        argv: ["--json"],
        expectedSubstrings: [
          "Unrecognized flag: --json in command todo.",
          "Use --format json instead.",
        ],
      },
      {
        argv: ["rm", "task-123", "--force", "--json"],
        expectedSubstrings: [
          "Unrecognized flag: --json in command todo rm.",
          "Use --format json instead.",
        ],
        unexpectedSubstrings: ["purge"],
      },
      {
        argv: ["diagnostics", "--follow", "--json"],
        expectedSubstrings: [
          "Unrecognized flag: --json in command todo diagnostics.",
          "Use --format json instead.",
        ],
        unexpectedSubstrings: ["diagnostics.follow"],
      },
    ];

    for (const item of cases) {
      const failure = captureCliFailure(() =>
        prepareArgv(item.argv).validate(),
      );
      expect(failure.exitCode, item.argv.join(" ")).toBe(2);
      expect(failure.code, item.argv.join(" ")).toBe("invalid_args");
      for (const expected of item.expectedSubstrings) {
        expect(failure.message, item.argv.join(" ")).toContain(expected);
      }
      for (const unexpected of item.unexpectedSubstrings ?? []) {
        expect(failure.message, item.argv.join(" ")).not.toContain(unexpected);
      }

      const jsonErr = Schema.decodeUnknownSync(ErrorResponse)(
        JSON.parse(renderFailure(failure, "json")),
      );
      expect(jsonErr.exit_code).toBe(2);
      expect(jsonErr.code).toBe("invalid_args");
      expect(jsonErr.message).toBe(failure.message);
    }

    // End-to-end runCli check in md and json modes leaving fresh HOME completely empty
    const mdRes = await captureRunCli(["add", "--title", "Buy milk"]);
    expect(mdRes.exitCode).toBe(2);
    expect(mdRes.stdout).toBe("");
    expect(mdRes.stderr).toContain("- code: invalid_args");
    expect(mdRes.stderr).toContain(
      "Pass the title as positional words instead",
    );
    expect(mdRes.homeEntries).toEqual([]);

    const jsonRes = await captureRunCli([
      "list",
      "--search",
      "round 3",
      "--format",
      "json",
    ]);
    expect(jsonRes.exitCode).toBe(2);
    expect(jsonRes.stderr).toBe("");
    expect(JSON.parse(jsonRes.stdout)).toMatchObject({
      code: "invalid_args",
      exit_code: 2,
    });
    expect(JSON.parse(jsonRes.stdout).message).toContain("--text <query>");
    expect(jsonRes.homeEntries).toEqual([]);

    const showPrefixRes = await captureRunCli([
      "show",
      "--prefix",
      "461b",
      "--format",
      "json",
    ]);
    expect(showPrefixRes.exitCode).toBe(2);
    expect(showPrefixRes.stderr).toBe("");
    expect(JSON.parse(showPrefixRes.stdout).message).toContain(
      "todo show <hex-prefix>",
    );
    expect(showPrefixRes.homeEntries).toEqual([]);
  });

  it("bypasses hints for --help/-h/--help-human-flag, -- delimiter, value payloads, and valid flags on owning commands", async () => {
    for (const argv of [
      ["add", "--title", "x", "--help"],
      ["add", "--title", "x", "-h"],
      ["list", "--search", "x", "--help"],
      ["list", "--json", "-h"],
      ["show", "--prefix", "461b", "--help"],
      ["add", "--title", "x", "--help-human-flag"],
      ["add", "--", "--title", "x"],
      ["add", "--", "--description", "x"],
      ["list", "--", "--search", "x"],
      ["list", "--", "--query", "x"],
      ["list", "--", "--json"],
      ["show", "--", "--prefix", "461b"],
      ["list", "--text=--search"],
      ["list", "--text=--query"],
      ["list", "--text=--json"],
      ["add", "x", "--desc=--title"],
      ["add", "x", "--desc=--description"],
      ["edit", "task-123", "--title", "Updated", "--expected-version", "1"],
      ["list", "--prefix", "461b"],
      ["lookup", "--prefix", "461b"],
      ["add", "Buy milk", "--desc", "details"],
      ["edit", "task-123", "--desc", "details", "--expected-version", "1"],
      ["edit", "task-123", "--append-desc", "more", "--expected-version", "1"],
    ]) {
      expect(() => prepareArgv(argv).validate(), argv.join(" ")).not.toThrow();
    }

    // End-to-end help still exits 0 even with a hinted wrong flag present
    for (const helpArgv of [
      ["add", "--title", "x", "--help"],
      ["list", "--search", "x", "--help"],
      ["list", "--json", "-h"],
      ["add", "--title", "x", "--help-human-flag"],
    ]) {
      const res = await captureRunCli(helpArgv);
      expect(res.exitCode, helpArgv.join(" ")).toBe(0);
      expect(res.stderr).toBe("");
      expect(res.homeEntries).toEqual([]);
    }

    // Ambiguous value-flag error takes precedence over wrong-flag hints
    const ambig = captureCliFailure(() =>
      prepareArgv(["add", "x", "--desc", "--title"]).validate(),
    );
    expect(ambig.exitCode).toBe(2);
    expect(ambig.message).toContain("--desc requires a value");

    // Pure helper unit check
    expect(
      unrecognizedFlagHint({
        command: "profile.list",
        flags: new Map([["--json", ["true"]]]),
      }),
    ).toBe(
      "Unrecognized flag: --json in command todo profile list. Use --format json instead.",
    );
  });
});
