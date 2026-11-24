import { expect, it } from "@effect/vitest";
import type { ManagedServerReport } from "@todo/client-core";
import { Schema } from "effect";
import {
  ServerResponse,
  type ServerResult,
  serverResponse,
  serverText,
} from "../src/server-output.ts";

// What `todo server …` prints (P2 36eba94c), from literal reports.
const folder = "/scratch/user-home/.todo/server";
const running: ManagedServerReport = {
  label: "com.todo.server",
  path: "/scratch/user-home/Library/LaunchAgents/com.todo.server.plist",
  installed: true,
  loaded: true,
  configuration: {
    executable: `${folder}/todo-server`,
    database: "/scratch/data/todo.db",
    port: 4311,
  },
  installedBuild: { build: "b1", contract: "c1" },
  bundledBuild: { build: "b1", contract: "c1" },
  needsUpdate: false,
  endpoint: "http://127.0.0.1:4311",
};
const nothing: ManagedServerReport = {
  ...running,
  installed: false,
  loaded: false,
  configuration: null,
  installedBuild: null,
  needsUpdate: false,
  endpoint: null,
};
const result = (
  action: ServerResult["action"],
  report: ManagedServerReport,
): ServerResult => ({ action, report, copyFolder: folder });

it("prints a running server in candidate 15's words, as markdown", () => {
  expect(serverText(result("status", running), "md")).toBe(
    [
      "# Managed server",
      "",
      "- Status: Running",
      "- Installed server build: b1",
      "- Bundled server build: b1",
      "- Database: /scratch/data/todo.db",
      `- Executable: ${folder}/todo-server`,
      "- Managed address: http://127.0.0.1:4311",
      "",
    ].join("\n"),
  );
});

it("prints a server that is not installed with no database, executable or address", () => {
  expect(serverText(result("status", nothing), "md")).toBe(
    [
      "# Managed server",
      "",
      "- Status: Not installed",
      "- Installed server build: Not installed / unknown",
      "- Bundled server build: b1",
      "",
    ].join("\n"),
  );
});

it("says 'Unknown' for a bundled build it could not read, and 'Dynamic port' for port 0", () => {
  const text = serverText(
    result("status", {
      ...running,
      bundledBuild: null,
      configuration: {
        executable: `${folder}/todo-server`,
        database: "/scratch/data/todo.db",
        port: 0,
      },
      endpoint: null,
    }),
    "md",
  );
  expect(text).toContain("- Bundled server build: Unknown");
  expect(text).toContain("- Managed address: Dynamic port · see server log");
});

it("says an installed server stopped is 'Installed, not running', and tells how to update one that differs", () => {
  const text = serverText(
    result("status", {
      ...running,
      loaded: false,
      installedBuild: { build: "b0", contract: "c1" },
      needsUpdate: true,
    }),
    "md",
  );
  expect(text).toContain("- Status: Installed, not running");
  expect(text).toContain("- Installed server build: b0");
  expect(text).toContain(
    "\nThe installed server is not the bundled build. Run todo server update.\n",
  );
});

it("prints the same rows as tab-separated lines for the table format", () => {
  expect(serverText(result("status", running), "table")).toBe(
    [
      "Status\tRunning",
      "Installed server build\tb1",
      "Bundled server build\tb1",
      "Database\t/scratch/data/todo.db",
      `Executable\t${folder}/todo-server`,
      "Managed address\thttp://127.0.0.1:4311",
      "",
    ].join("\n"),
  );
});

it.each([
  ["install", "Installed. The server keeps running after this command ends."],
  ["update", "Updated and restarted."],
  ["repair", "Repaired from the saved configuration and restarted."],
  ["restart", "Restarted from the saved configuration."],
  [
    "uninstall",
    `Uninstalled. The database and the server logs stay, and so does the server's copy in ${folder}.`,
  ],
] as const)("ends %s with what it did", (action, note) => {
  expect(
    serverText(result(action, running), "md").trimEnd().split("\n").at(-1),
  ).toBe(note);
  expect(
    serverText(result(action, running), "table").trimEnd().split("\n").at(-1),
  ).toBe(`Note\t${note}`);
});

it("adds no note to a status", () => {
  expect(serverText(result("status", running), "md")).not.toContain("Note");
  expect(serverText(result("status", running), "table")).not.toContain("Note");
});

it("gives the JSON in snake_case, with the configuration's keys in candidate 15's order", () => {
  const value = serverResponse(
    result("status", running),
    "2026-11-22T12:00:00Z",
  );
  expect(value).toEqual({
    generated_at: "2026-11-22T12:00:00Z",
    action: "status",
    server: {
      label: "com.todo.server",
      path: "/scratch/user-home/Library/LaunchAgents/com.todo.server.plist",
      installed: true,
      loaded: true,
      configuration: {
        executable: `${folder}/todo-server`,
        database: "/scratch/data/todo.db",
        port: 4311,
      },
      installed_build: { build: "b1", contract: "c1" },
      bundled_build: { build: "b1", contract: "c1" },
      needs_update: false,
      endpoint: "http://127.0.0.1:4311",
    },
    copy_folder: folder,
  });
  expect(Object.keys(value.server)).toEqual([
    "label",
    "path",
    "installed",
    "loaded",
    "configuration",
    "installed_build",
    "bundled_build",
    "needs_update",
    "endpoint",
  ]);
  expect(Object.keys(value.server.configuration ?? {})).toEqual([
    "executable",
    "database",
    "port",
  ]);
  expect(Schema.is(ServerResponse)(value)).toBe(true);
});

it("gives null for what a server that is not installed does not have", () => {
  const value = serverResponse(
    result("uninstall", nothing),
    "2026-11-22T12:00:00Z",
  );
  expect(value.server.configuration).toBeNull();
  expect(value.server.installed_build).toBeNull();
  expect(value.server.endpoint).toBeNull();
  expect(value.action).toBe("uninstall");
  expect(value.copy_folder).toBe(folder);
});
