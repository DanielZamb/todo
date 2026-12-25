import { readdirSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { prepareArgv } from "../src/argv.ts";
import { hideCredentials } from "../src/failure-output.ts";
import {
  host,
  scratchHome,
  session,
  todo,
  todoWithInput,
  token,
} from "./remote-home.ts";

const words = ["true", "yes", "on", "1", "y", "false", "no", "off", "0", "n"];
const shared = [
  "--no-color",
  "--direct",
  "--require-server",
  "--help-human-flag",
  "--wizard",
];

async function withDefaultDesk() {
  const home = scratchHome();
  const server = await host();
  await todo(home, "remote", "add", "desk", server.origin);
  await todo(home, "remote", "use", "desk");
  return { home, server };
}

describe("the word after a Boolean flag", () => {
  it.each(shared)("is its value, and never the command: %s", (flag) => {
    for (const word of words) {
      const { command } = prepareArgv([flag, word, "server", "status"]);
      expect(command, word).toBe("server.status");
      expect(prepareArgv(["server", flag, word, "status"]).command).toBe(
        "server.status",
      );
      expect(prepareArgv([flag, word]).command).toBeUndefined();
    }
    expect(prepareArgv([flag, "add", "Buy milk"]).command).toBe("add");
    expect(prepareArgv([`${flag}=true`, "true"]).command).toBe("true");
  });

  it("decides what the flag says", () => {
    expect(prepareArgv(["--no-color", "yes", "list"]).noColor).toBe(true);
    expect(prepareArgv(["--no-color", "off", "list"]).noColor).toBe(false);
    expect(prepareArgv(["--direct", "1", "list"]).direct).toBe(true);
    expect(prepareArgv(["--no-direct", "list"]).direct).toBe(false);
    expect(prepareArgv(["--require-server", "n", "list"]).requireServer).toBe(
      false,
    );
    expect(prepareArgv(["--help-human-flag", "on"]).humanHelp).toBe(true);
  });

  it("is a value for the flags that the parser adds itself", () => {
    expect(prepareArgv(["--log-level", "debug", "man", "add"]).command).toBe(
      "man",
    );
    expect(prepareArgv(["--completions", "zsh"]).command).toBeUndefined();
  });

  it.each([
    [["--no-color", "true", "--wizard"]],
    [["--no-color", "TRUE", "--wizard"]],
    [["--no-color=true", "--wizard"]],
    [["--no-color", "x", "--wizard"]],
    [["--direct", "yes", "--wizard"]],
    [["--require-server", "on", "--wizard"]],
    [["--wizard", "--no-color", "1"]],
    [["--log-level", "debug", "--wizard"]],
    [["--completions", "zsh", "--wizard"]],
    [["bogus", "--wizard"]],
    [["true", "--wizard"]],
    [["profile", "bogus", "--wizard"]],
  ])(
    "does not let the wizard write to this computer: %j",
    async (argv) => {
      const { home, server } = await withDefaultDesk();
      // Bun keeps its own cache in the home of the child.
      const files = () =>
        home.files().filter(([name]) => !String(name).startsWith("Library"));
      const before = files();
      const refused = await todoWithInput(home, "", ...argv);
      expect(refused.exitCode).toBe(2);
      expect(refused.stderr).toContain("your commands use desk");
      expect(files()).toEqual(before);
      expect(server.calls()).toEqual([]);
    },
    30_000,
  );

  it("does not let a host-only command name another host", async () => {
    const { home, server } = await withDefaultDesk();
    for (const flag of ["--no-color", "--direct", "--require-server"]) {
      const refused = await todoWithInput(
        home,
        "",
        ...[flag, "true", "server", "status", "--remote", "desk"],
      );
      expect(refused.exitCode, flag).toBe(2);
      expect(refused.stderr).toContain(
        "todo server manages the server on this computer",
      );
    }
    expect(server.calls()).toEqual([]);
  }, 30_000);

  it("does not make a command that only prints write to the home", async () => {
    const home = scratchHome();
    const printed = await todo(home, "--no-color", "true", "man", "add");
    expect(printed).toMatchObject({ exitCode: 0, stderr: "" });
    expect(printed.stdout).toContain("todo man add");
    expect(readdirSync(home.home)).toEqual([]);
  });
});

describe("a credential on the command line", () => {
  it.each([
    [["remote", "token", "desk", token]],
    [["remote", "token", "desk", "tok_0123456789abcdeZ"]],
    [["remote", "token", "desk", "correct horse battery"]],
    [["remote", token]],
    [[session]],
    [["login", "correct horse battery", "--remote", "desk"]],
    [["list", "--limit", session]],
  ])("is not repeated by the refusal: %j", async (argv) => {
    const home = scratchHome();
    await todo(home, "remote", "add", "desk", "https://desk.example");
    for (const format of ["md", "table", "json"]) {
      const refused = await todo(home, ...argv, "--format", format);
      expect(refused.exitCode).toBe(2);
      const written = refused.stdout + refused.stderr;
      expect(written).toContain("invalid_args");
      expect(written).not.toMatch(/(?:tok|ses)_[0-9a-f]/u);
      expect(written).not.toContain("horse");
    }
  });

  it("is named, so that the reader knows what was wrong", async () => {
    const home = scratchHome();
    const { stderr } = await todo(home, "remote", token);
    expect(stderr).toContain(
      'Unknown subcommand "tok_[hidden]" for "todo remote"',
    );
    const other = await todo(home, "list", "tomorrow", "--remote", "desk");
    expect(other.stderr).toContain(
      'Unexpected positional argument: "tomorrow"',
    );
    expect(
      hideCredentials(`"${token}" and ses_${"A".repeat(16)}, tok_ or ses_1`),
    ).toBe('"tok_[hidden]" and ses_[hidden], tok_ or ses_1');
  });
});
