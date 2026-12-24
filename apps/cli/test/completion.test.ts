import { spawnSync } from "node:child_process";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Command } from "effect/cli";
import type { CommandHost } from "../src/command-context.ts";
import {
  completionCommands,
  completionGlobalFlags,
  completionScript,
  completionShells,
  completionSubcommands,
  parseCompletionShell,
} from "../src/completion.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { cliCommandTree } from "../src/program.ts";
import { cliTrace } from "../src/trace.ts";

async function runCompletion(argv: readonly string[]) {
  const chunks: string[] = [];
  let localCalled = false;
  const host: CommandHost = {
    local: () => {
      localCalled = true;
      throw new Error("completion must not touch local database or server");
    },
    write: (text) =>
      Effect.sync(() => {
        chunks.push(text);
      }),
    trace: cliTrace(undefined, "dev"),
    graphMermaid: false,
  };
  const program = cliCommandTree(host, "/nonexistent-todo-home");
  const format = argv.includes("json")
    ? "json"
    : argv.includes("table")
      ? "table"
      : "md";
  try {
    await Effect.runPromise(
      Command.runWith(program as never, {
        version: "test",
        renderErrors: false,
      })([...argv]).pipe(Effect.provide(BunServices.layer)) as never,
    );
    return { exitCode: 0, text: chunks.join(""), localCalled };
  } catch (error) {
    const cliError = asCliFailure(error);
    return {
      exitCode: cliError.exitCode,
      text: renderFailure(cliError, format),
      localCalled,
    };
  }
}

/** Has the shell itself parse the script. Windows need not have the shell; macOS has both. */
function checkSyntax(shell: string, script: string) {
  const check = spawnSync(shell, ["-n"], { input: script, encoding: "utf8" });
  if (process.platform === "win32" && check.error) return;
  expect(check.status, check.stderr).toBe(0);
}

it("validates supported completion shells and rejects missing or unsupported values with exit 2", () => {
  expect(completionShells).toEqual(["bash", "zsh", "fish"]);
  for (const shell of completionShells) {
    expect(parseCompletionShell(shell)).toBe(shell);
  }
  for (const bad of [undefined, "", "pwsh", "BASH"]) {
    expect(() => parseCompletionShell(bad)).toThrowError(
      /Unsupported shell; use bash, zsh, or fish\./u,
    );
  }
});

it("generates deterministic, syntactically valid completion scripts for bash, zsh, and fish", () => {
  for (const shell of completionShells) {
    const script = completionScript(shell);
    expect(completionScript(shell)).toBe(script);
    expect(script.endsWith("\n")).toBe(true);
    for (const { name } of completionCommands) {
      expect(script, `${shell} missing ${name}`).toContain(name);
    }
    for (const [group, subs] of Object.entries(completionSubcommands)) {
      expect(script, `${shell} missing group ${group}`).toContain(group);
      for (const { name } of subs) {
        expect(
          script,
          `${shell} missing subcommand ${group} ${name}`,
        ).toContain(name);
      }
    }
    for (const flag of completionGlobalFlags) {
      const needle =
        shell === "fish"
          ? flag.startsWith("--")
            ? `-l ${flag.slice(2)}`
            : `-s ${flag.slice(1)}`
          : flag;
      expect(script, `${shell} missing flag ${flag}`).toContain(needle);
    }
  }

  const bash = completionScript("bash");
  expect(bash).toContain("complete -F _todo_completions todo");
  expect(bash).toContain('compgen -W "md json table"');
  checkSyntax("bash", bash);

  const zsh = completionScript("zsh");
  expect(zsh).toContain("#compdef todo");
  expect(zsh).toContain("_arguments -C");
  checkSyntax("zsh", zsh);

  const fish = completionScript("fish");
  expect(fish).toContain("# fish completion for todo");
  expect(fish).toContain("complete -c todo -e");
  expect(fish).toContain("__fish_use_subcommand");
  expect(fish).toContain("__fish_seen_subcommand_from token");
  expect(fish).toContain("__fish_seen_subcommand_from snapshot");
  expect(fish).toContain("__fish_seen_subcommand_from profile");
  expect(fish).toContain("__fish_seen_subcommand_from review");
  expect(fish).toContain("__fish_seen_subcommand_from profiler");
  expect(fish).toContain("__fish_seen_subcommand_from sync");
  expect(fish).toContain("__fish_seen_subcommand_from config");
  expect(fish).toContain("__fish_seen_subcommand_from completion");
}, 30_000);

it("executes mounted todo completion across formats without touching local storage or server", async () => {
  const bashRes = await runCompletion(["completion", "bash"]);
  expect(bashRes.exitCode).toBe(0);
  expect(bashRes.localCalled).toBe(false);
  expect(bashRes.text).toBe(completionScript("bash"));

  const zshJson = await runCompletion([
    "completion",
    "zsh",
    "--format",
    "json",
  ]);
  expect(zshJson.exitCode).toBe(0);
  expect(zshJson.localCalled).toBe(false);
  expect(JSON.parse(zshJson.text)).toMatchObject({
    text: completionScript("zsh"),
  });

  const fishTable = await runCompletion([
    "completion",
    "fish",
    "--format",
    "table",
  ]);
  expect(fishTable.exitCode).toBe(0);
  expect(fishTable.localCalled).toBe(false);
  expect(fishTable.text).toBe(completionScript("fish"));

  for (const args of [
    ["completion", "--format", "json"],
    ["completion", "pwsh", "--format", "json"],
  ]) {
    const failed = await runCompletion(args);
    expect(failed.exitCode, args.join(" ")).toBe(2);
    expect(failed.localCalled).toBe(false);
    expect(JSON.parse(failed.text)).toMatchObject({
      code: "invalid_args",
      message: "Unsupported shell; use bash, zsh, or fish.",
    });
  }
});
