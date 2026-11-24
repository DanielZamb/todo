import { expect, it } from "@effect/vitest";
import { CliFailure } from "../src/output.ts";
import { installRequest, parsePortText } from "../src/server-input.ts";

// The input of `todo server …` (P2 36eba94c).
const home = "/scratch/user-home";

it.each([
  ["4311", 4311],
  ["0", 0],
  ["65535", 65535],
  ["04311", 4311],
])("reads --port %s as %d", (text, port) => {
  expect(parsePortText(text)).toBe(port);
});

it.each([
  "",
  "abc",
  "43 11",
  "-1",
  "4311.5",
  "123456",
  " 4311",
  "0x10",
  "4311\n",
])("refuses --port %j as a bad argument", (text) => {
  try {
    parsePortText(text);
  } catch (error) {
    expect(error).toBeInstanceOf(CliFailure);
    expect((error as CliFailure).exitCode).toBe(2);
    expect((error as CliFailure).code).toBe("invalid_args");
    expect((error as CliFailure).message).toBe(
      "--port must be a whole number from 0 to 65535.",
    );
    return;
  }
  throw new Error("no failure");
});

it("defaults to the rewrite's own database and port 4311", () => {
  expect(
    installRequest({ database: undefined, port: undefined, env: {}, home }),
  ).toEqual({
    database: "/scratch/user-home/.todo/todo.db",
    port: 4311,
  });
});

it("takes TODO_DB when no database is given, and --db over TODO_DB", () => {
  const env = { TODO_DB: "/scratch/env/todo.db" };
  expect(
    installRequest({ database: undefined, port: undefined, env, home })
      .database,
  ).toBe("/scratch/env/todo.db");
  expect(
    installRequest({
      database: "/scratch/flag/todo.db",
      port: undefined,
      env,
      home,
    }).database,
  ).toBe("/scratch/flag/todo.db");
});

it("passes a relative or empty database on as typed, for the module to refuse", () => {
  expect(
    installRequest({ database: "todo.db", port: undefined, env: {}, home })
      .database,
  ).toBe("todo.db");
  expect(
    installRequest({
      database: undefined,
      port: undefined,
      env: { TODO_DB: "" },
      home,
    }).database,
  ).toBe("");
});

it("reads the port text", () => {
  expect(
    installRequest({ database: undefined, port: "5000", env: {}, home }).port,
  ).toBe(5000);
});
