import { expect, it } from "@effect/vitest";
import {
  ensureBinInPath,
  serverEnvironment,
} from "../../src/managed-server/index.ts";

// The environment a server verb runs with (P2 36eba94c).
const base = {
  HOME: "/accounts/real",
  PATH: "/usr/bin:/bin:/opt/tools",
  LANG: "en_US.UTF-8",
  TODO_DB: "/accounts/real/other.db",
  TODO_PORT: "4310",
  TODO_ALLOWED_HOSTS: "example.test",
  TODO_SERVICE_LABEL: "com.todo-cli.server",
  todo_lowercase: "kept",
  TODO: "kept",
};

it("drops every TODO_ variable, sets HOME, PATH and the label, and keeps the rest", () => {
  expect(
    serverEnvironment({
      base,
      home: "/scratch/user-home",
      path: "/bin",
      label: "com.todo.server",
    }),
  ).toEqual({
    HOME: "/scratch/user-home",
    PATH: "/bin",
    LANG: "en_US.UTF-8",
    todo_lowercase: "kept",
    TODO: "kept",
    TODO_SERVICE_LABEL: "com.todo.server",
  });
});

it("adds the database and the port, as text, for an install or a repair", () => {
  expect(
    serverEnvironment({
      base,
      home: "/scratch/user-home",
      path: "/bin",
      label: "com.todo.server",
      configuration: { database: "/scratch/data/todo.db", port: 0 },
    }),
  ).toEqual({
    HOME: "/scratch/user-home",
    PATH: "/bin",
    LANG: "en_US.UTF-8",
    todo_lowercase: "kept",
    TODO: "kept",
    TODO_SERVICE_LABEL: "com.todo.server",
    TODO_DB: "/scratch/data/todo.db",
    TODO_PORT: "0",
  });
});

it("leaves the host's own environment as it was", () => {
  const before = { ...base };
  serverEnvironment({
    base,
    home: "/scratch/user-home",
    path: "/bin",
    label: "com.todo.server",
  });
  expect(base).toEqual(before);
});

it("ensures /bin is present in PATH while preserving leading directories and omitting unset label", () => {
  expect(ensureBinInPath("/bin")).toBe("/bin");
  expect(ensureBinInPath("/usr/local/bin")).toBe("/usr/local/bin:/bin");
  expect(ensureBinInPath("/fake/bin:/usr/bin")).toBe("/fake/bin:/usr/bin:/bin");
  expect(ensureBinInPath("")).toBe("/bin");
  expect(ensureBinInPath(undefined)).toBe("/bin");
  expect(
    serverEnvironment({
      base: { LANG: "C", TODO_DB: "/x" },
      home: "/scratch/user-home",
      path: "/fake/bin",
    }),
  ).toEqual({
    LANG: "C",
    HOME: "/scratch/user-home",
    PATH: "/fake/bin:/bin",
  });
});
