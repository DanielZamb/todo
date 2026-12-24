import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { terminalSafe, terminalSafeSgr } from "../src/output.ts";

const ESC = "\u001b";
const BEL = "\u0007";
const mainPath = join(import.meta.dirname, "..", "src", "main.ts");

function normalizePtyOutput(raw: string): string {
  // macOS `script -q /dev/null` echoes EOF as `^D\b\b` and normalizes LF -> CRLF.
  return raw.replaceAll(`^D\u0008\u0008`, "").replaceAll("\r\n", "\n");
}

// `script -q` in this form is the macOS one, and nothing on Windows gives a child a terminal from a test.
const hasPty = process.platform === "darwin";

function runCliInPty(
  argv: readonly string[],
  options: { readonly term?: string; readonly noColorEnv?: string } = {},
) {
  const scratch = createScratchDirectory("todo-help-tty-ansi-");
  try {
    const res = spawnSync(
      "/usr/bin/script",
      ["-q", "/dev/null", process.execPath, "--no-install", mainPath, ...argv],
      {
        encoding: "utf8",
        input: "",
        env: {
          PATH: process.env.PATH ?? "",
          HOME: scratch.path,
          TERM: options.term ?? "xterm-256color",
          ...(options.noColorEnv !== undefined
            ? { NO_COLOR: options.noColorEnv }
            : {}),
        },
        timeout: 15_000,
      },
    );
    return {
      status: res.status,
      signal: res.signal,
      output: normalizePtyOutput(res.stdout),
      homeEntries: readdirSync(scratch.path),
    };
  } finally {
    scratch.remove();
  }
}

describe("CLI --no-color, SGR sanitization, and TTY --help ANSI output", () => {
  it("exposes noColor from prepareArgv for --no-color spellings and respects -- delimiter", () => {
    for (const argv of [
      ["--no-color"],
      ["--no-color=true"],
      ["help", "--no-color"],
      ["add", "--help", "--no-color"],
    ]) {
      expect(prepareArgv(argv).noColor, argv.join(" ")).toBe(true);
    }

    for (const argv of [
      ["--help"],
      ["--no-color=false"],
      ["add", "--help", "--", "--no-color"],
    ]) {
      expect(prepareArgv(argv).noColor, argv.join(" ")).toBe(false);
    }
  });

  it("keeps terminalSafe strict while terminalSafeSgr preserves only strict SGR sequences", () => {
    const sgrInputs = [
      `${ESC}[0m`,
      `${ESC}[1mbold${ESC}[0m`,
      `${ESC}[36mcyan${ESC}[0m`,
      `${ESC}[1;32m✓ ready${ESC}[0m`,
      `${ESC}[mreset${ESC}[0m`,
    ];
    for (const sample of sgrInputs) {
      expect(terminalSafeSgr(sample)).toBe(sample);
      expect(terminalSafe(sample)).not.toContain(ESC);
      expect(terminalSafe(sample)).toContain("\\u001b");
    }

    const unsafeVectors: ReadonlyArray<{
      readonly input: string;
      readonly expected: string;
    }> = [
      {
        input: `${ESC}]0;evil-title${BEL}`,
        expected: `\\u001b]0;evil-title\\u0007`,
      },
      {
        input: `${ESC}]8;;https://evil.test${ESC}\\link`,
        expected: `\\u001b]8;;https://evil.test\\u001b\\link`,
      },
      {
        input: `${ESC}[2J${ESC}[H${ESC}[?25l`,
        expected: `\\u001b[2J\\u001b[H\\u001b[?25l`,
      },
      {
        input: `${ESC}[`,
        expected: `\\u001b[`,
      },
      {
        input: `${ESC}[${ESC}[1mok${ESC}[0m`,
        expected: `\\u001b[${ESC}[1mok${ESC}[0m`,
      },
      {
        input: `a${BEL}b\u202ec\u009b1m`,
        expected: `a\\u0007b\\u202ec\\u009b1m`,
      },
      {
        input: `${ESC}[1mOK${ESC}]0;evil${BEL}${ESC}[2J\u202e!${ESC}[0m`,
        expected: `${ESC}[1mOK\\u001b]0;evil\\u0007\\u001b[2J\\u202e!${ESC}[0m`,
      },
    ];

    for (const { input, expected } of unsafeVectors) {
      expect(terminalSafe(input)).not.toContain(ESC);
      expect(terminalSafe(input)).toBe(
        expected
          .replaceAll(`${ESC}[1m`, "\\u001b[1m")
          .replaceAll(`${ESC}[0m`, "\\u001b[0m"),
      );
      expect(terminalSafeSgr(input)).toBe(expected);
    }
  });

  it.skipIf(!hasPty)(
    "emits real SGR ANSI on color TTY help and disables color on --no-color, NO_COLOR, TERM=dumb, and --format json",
    () => {
      for (const argv of [["--help"], ["add", "--help"], ["man", "--help"]]) {
        const res = runCliInPty(argv);
        expect(res.signal, argv.join(" ")).toBeNull();
        expect(res.status, argv.join(" ")).toBe(0);
        expect(res.homeEntries, argv.join(" ")).not.toContain(".todo");
        expect(res.output, argv.join(" ")).toContain(
          `${ESC}[1mDESCRIPTION${ESC}[0m`,
        );
        expect(res.output, argv.join(" ")).not.toContain("\\u001b");
      }

      for (const testCase of [
        { label: "--no-color root", argv: ["--no-color", "--help"] },
        {
          label: "--no-color subcommand",
          argv: ["add", "--help", "--no-color"],
        },
        { label: "NO_COLOR=1", argv: ["--help"], noColorEnv: "1" },
        { label: "NO_COLOR empty", argv: ["--help"], noColorEnv: "" },
        { label: "TERM=dumb", argv: ["--help"], term: "dumb" },
      ]) {
        const res = runCliInPty(testCase.argv, {
          ...(testCase.term !== undefined ? { term: testCase.term } : {}),
          ...(testCase.noColorEnv !== undefined
            ? { noColorEnv: testCase.noColorEnv }
            : {}),
        });
        expect(res.signal, testCase.label).toBeNull();
        expect(res.status, testCase.label).toBe(0);
        expect(res.homeEntries, testCase.label).not.toContain(".todo");
        expect(res.output.startsWith("DESCRIPTION\n"), testCase.label).toBe(
          true,
        );
        expect(res.output, testCase.label).not.toContain(ESC);
        expect(res.output, testCase.label).not.toContain("\\u001b");
      }

      for (const argv of [
        ["--help", "--format", "json"],
        ["add", "--help", "--format", "json"],
      ]) {
        const res = runCliInPty(argv);
        expect(res.signal, argv.join(" ")).toBeNull();
        expect(res.status, argv.join(" ")).toBe(0);
        expect(res.homeEntries, argv.join(" ")).not.toContain(".todo");
        const parsed = JSON.parse(res.output) as {
          generated_at: string;
          text: string;
        };
        expect(parsed.text.startsWith("DESCRIPTION\n"), argv.join(" ")).toBe(
          true,
        );
        expect(parsed.text, argv.join(" ")).not.toContain(ESC);
        expect(parsed.text, argv.join(" ")).not.toContain("\\u001b");
      }
    },
    30_000,
  );

  it.skipIf(!hasPty)(
    "keeps error and untrusted output escaped via terminalSafe even on a color TTY",
    () => {
      const res = runCliInPty(["list", `--bad${ESC}[31mred${ESC}[0m`]);
      expect(res.signal).toBeNull();
      expect(res.status).toBe(2);
      expect(res.output).not.toContain(ESC);
      expect(res.output).toContain("\\u001b[31mred\\u001b[0m");
    },
    30_000,
  );
});
