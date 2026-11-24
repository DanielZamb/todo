import { describe, expect, it } from "@effect/vitest";
import { parseCommand } from "../src/command.ts";

// What todo-server was asked to do, decided from argv alone, in candidate 15's
// order: `--version` alone, then a first word that is not a verb, then
// anything after a verb. argv is the program and its script, then the operands.
const argv = (...operands: string[]) => ["bun", "todo-server", ...operands];
const usage = {
  kind: "refused",
  message: "Usage: todo-server [install|uninstall|status]",
} as const;
const unexpected = {
  kind: "refused",
  message: "Unexpected arguments",
} as const;

describe("todo-server's command line", () => {
  it("serves with no operand and prints its identity for `--version` alone", () => {
    expect(parseCommand(argv())).toEqual({ kind: "serve" });
    expect(parseCommand(argv("--version"))).toEqual({ kind: "version" });
  });

  it("runs each lifecycle verb, and nothing but a verb", () => {
    for (const verb of ["install", "uninstall", "status"] as const)
      expect(parseCommand(argv(verb))).toEqual({ kind: "lifecycle", verb });
  });

  it("refuses a first word that is not a verb with the usage line, even with more after it", () => {
    for (const operands of [
      ["bogus"],
      ["--help"],
      ["-v"],
      ["Install"],
      ["status "],
      [""],
      ["bogus", "extra"],
      ["--version", "extra"],
      ["--version", "--version"],
      ["--version="],
    ])
      expect(parseCommand(argv(...operands)), JSON.stringify(operands)).toEqual(
        usage,
      );
  });

  it("routes `migrate` with remaining operands", () => {
    expect(parseCommand(argv("migrate"))).toEqual({
      kind: "migrate",
      args: [],
    });
    expect(
      parseCommand(
        argv("migrate", "--source", "/a/todo.db", "--target", "/b/todo.db"),
      ),
    ).toEqual({
      kind: "migrate",
      args: ["--source", "/a/todo.db", "--target", "/b/todo.db"],
    });
  });

  it("refuses anything after a verb as unexpected arguments", () => {
    for (const operands of [
      ["install", "extra"],
      ["uninstall", "--version"],
      ["status", "a", "b"],
      ["install", ""],
    ])
      expect(parseCommand(argv(...operands)), JSON.stringify(operands)).toEqual(
        unexpected,
      );
  });
});
