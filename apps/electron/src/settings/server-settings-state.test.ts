import { expect, it } from "@effect/vitest";
import type { ManagedServerReport } from "@todo/client-core";
import { interactionCategories } from "@todo/profiler";
import {
  type ServerSettingsState,
  serverInteractions,
  serverSettingsView,
} from "./server-settings-state.ts";

// The Settings section's states (P2 36eba94c), from literal reports, in candidate 15's words.
const running: ManagedServerReport = {
  label: "com.todo.server",
  path: "/scratch/user-home/Library/LaunchAgents/com.todo.server.plist",
  installed: true,
  loaded: true,
  configuration: {
    executable: "/scratch/user-home/.todo/server/todo-server",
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
  endpoint: null,
};
const report = (
  value: ManagedServerReport,
  extra: Partial<Extract<ServerSettingsState, { kind: "report" }>> = {},
): ServerSettingsState => ({
  kind: "report",
  report: value,
  busy: null,
  error: null,
  confirmUninstall: false,
  ...extra,
});
const controls = (state: ServerSettingsState, database = "/scratch/d.db") =>
  serverSettingsView(state, { database }).controls.map(
    ({ id, label, state: how }) => `${id}:${label}:${how}`,
  );

it("names its interactions after the profiler's own category I29, and invents no subtype", () => {
  const vocabulary = interactionCategories.find(({ id }) => id === "I29");
  for (const interaction of Object.values(serverInteractions)) {
    expect(interaction.inventory_id).toBe("I29");
    expect(vocabulary?.subtypes).toContain(interaction.subtype);
  }
  expect(serverInteractions).toEqual({
    refresh: { inventory_id: "I29", subtype: "serverStatus" },
    install: { inventory_id: "I29", subtype: "installServer" },
    update: { inventory_id: "I29", subtype: "updateServer" },
    repair: { inventory_id: "I29", subtype: "repairServer" },
    restart: { inventory_id: "I29", subtype: "restartServer" },
    uninstall: { inventory_id: "I29", subtype: "uninstallServer" },
  });
});

it("shows only the sentence on the real home folder, with every control drawn 'Not available yet'", () => {
  const view = serverSettingsView({ kind: "real_home" }, { database: "" });
  expect(view.rows).toEqual([]);
  expect(view.note).toBe(
    "The managed server isn't installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.",
  );
  expect(view.form).toBeNull();
  expect(view.progress).toBeNull();
  expect(view.controls).toEqual([
    {
      id: "refresh",
      label: "Refresh status",
      state: "unavailable",
      title: "Not available yet",
    },
    {
      id: "install",
      label: "Install server",
      state: "unavailable",
      title: "Not available yet",
    },
    {
      id: "uninstall",
      label: "Uninstall…",
      state: "unavailable",
      title: "Not available yet",
    },
  ]);
});

it("says it is reading, with every control off", () => {
  const view = serverSettingsView({ kind: "reading" }, { database: "" });
  expect(view.rows).toEqual([["Status", "Status unavailable"]]);
  expect(view.progress).toBe("Reading server lifecycle…");
  expect(controls({ kind: "reading" })).toEqual([
    "refresh:Refresh status:disabled",
    "install:Install server:disabled",
    "uninstall:Uninstall…:disabled",
  ]);
});

it("says the status is unavailable with the failure, and leaves only Refresh status on", () => {
  const state: ServerSettingsState = {
    kind: "unavailable",
    message: "Server status failed (1): no",
  };
  const view = serverSettingsView(state, { database: "/scratch/d.db" });
  expect(view.rows).toEqual([["Status", "Status unavailable"]]);
  expect(view.error).toBe("Server status failed (1): no");
  expect(controls(state)).toEqual([
    "refresh:Refresh status:enabled",
    "install:Install server:disabled",
    "uninstall:Uninstall…:disabled",
  ]);
});

it("offers the fields and Install when nothing is installed, and Install only with a database", () => {
  const view = serverSettingsView(report(nothing), { database: "" });
  expect(view.rows).toEqual([
    ["Status", "Not installed"],
    ["Installed server build", "Not installed / unknown"],
    ["Bundled server build", "b1"],
  ]);
  expect(view.form).toEqual({
    note: "Choose the database explicitly. Install starts the bundled server at this loopback port and keeps it running after the app closes.",
  });
  expect(controls(report(nothing), "")).toEqual([
    "refresh:Refresh status:enabled",
    "install:Install server:disabled",
    "uninstall:Uninstall…:disabled",
  ]);
  expect(controls(report(nothing), "/scratch/d.db")).toEqual([
    "refresh:Refresh status:enabled",
    "install:Install server:enabled",
    "uninstall:Uninstall…:disabled",
  ]);
});

it("keeps Install off, and Uninstall on, for a service that is loaded with no plist", () => {
  expect(controls(report({ ...nothing, loaded: true }))).toEqual([
    "refresh:Refresh status:enabled",
    "install:Install server:disabled",
    "uninstall:Uninstall…:enabled",
  ]);
});

it("shows a running server's rows, with Repair / restart and its help, and no fields", () => {
  const view = serverSettingsView(report(running), { database: "" });
  expect(view.rows).toEqual([
    ["Status", "Running"],
    ["Installed server build", "b1"],
    ["Bundled server build", "b1"],
    ["Database", "/scratch/data/todo.db"],
    ["Executable", "/scratch/user-home/.todo/server/todo-server"],
    ["Managed address", "http://127.0.0.1:4311"],
  ]);
  expect(view.form).toBeNull();
  expect(controls(report(running))).toEqual([
    "refresh:Refresh status:enabled",
    "repair:Repair:enabled",
    "restart:Restart server:enabled",
    "uninstall:Uninstall…:enabled",
  ]);
  expect(view.controls.find(({ id }) => id === "repair")?.title).toBe(
    "Repair the LaunchAgent using its saved configuration and restart the server.",
  );
  expect(view.controls.find(({ id }) => id === "restart")?.title).toBe(
    "Restart the installed managed server using its saved configuration.",
  );
  expect(
    serverSettingsView(
      report(running),
      { database: "" },
      "http://127.0.0.1:4999",
    ).rows,
  ).toContainEqual([
    "Address mismatch",
    "Connected to http://127.0.0.1:4999, configured for http://127.0.0.1:4311",
  ]);
});

it("adds Update server before Repair when the installed build differs", () => {
  const stale = {
    ...running,
    loaded: false,
    needsUpdate: true,
    installedBuild: { build: "b0", contract: "c1" },
  };
  expect(controls(report(stale))).toEqual([
    "refresh:Refresh status:enabled",
    "update:Update server:enabled",
    "repair:Repair:enabled",
    "restart:Restart server:enabled",
    "uninstall:Uninstall…:enabled",
  ]);
  expect(serverSettingsView(report(stale), { database: "" }).rows[0]).toEqual([
    "Status",
    "Installed, not running",
  ]);
});

it("says 'Dynamic port' for port 0 and 'Unknown' for a bundled build it could not read", () => {
  const view = serverSettingsView(
    report({
      ...running,
      bundledBuild: null,
      endpoint: null,
      configuration: {
        executable: "/scratch/user-home/.todo/server/todo-server",
        database: "/scratch/data/todo.db",
        port: 0,
      },
    }),
    { database: "" },
  );
  expect(view.rows).toContainEqual([
    "Managed address",
    "Dynamic port · see server log",
  ]);
  expect(view.rows).toContainEqual(["Bundled server build", "Unknown"]);
});

it("turns every control off and says it is reading while an action runs", () => {
  const state = report(running, { busy: "repair" });
  expect(controls(state)).toEqual([
    "refresh:Refresh status:disabled",
    "repair:Repair:disabled",
    "restart:Restart server:disabled",
    "uninstall:Uninstall…:disabled",
  ]);
  expect(serverSettingsView(state, { database: "" }).progress).toBe(
    "Reading server lifecycle…",
  );
  expect(
    serverSettingsView(report(running), { database: "" }).progress,
  ).toBeNull();
});

it("keeps the last good report under a failure's text", () => {
  const view = serverSettingsView(
    report(running, { error: "Server repair failed (1): no" }),
    { database: "" },
  );
  expect(view.error).toBe("Server repair failed (1): no");
  expect(view.rows[0]).toEqual(["Status", "Running"]);
});

it("asks before it uninstalls, in candidate 15's words", () => {
  expect(
    serverSettingsView(report(running, { confirmUninstall: true }), {
      database: "",
    }).confirm,
  ).toEqual({
    question: "Stop and uninstall the managed server?",
    confirm: "Uninstall server",
  });
  expect(
    serverSettingsView(report(running), { database: "" }).confirm,
  ).toBeNull();
});

it("ends every state with candidate 15's footnote, and names no unit, round or id", () => {
  for (const state of [
    { kind: "real_home" },
    { kind: "reading" },
    report(running),
    report(nothing),
  ] as ServerSettingsState[]) {
    const view = serverSettingsView(state, { database: "" });
    expect(view.footnote).toBe(
      "Uninstall stops the LaunchAgent and removes its plist. The database and server logs remain. No installation runs automatically.",
    );
    const words = JSON.stringify(view);
    expect(words).not.toMatch(/M\d-\d|milestone|round|P[123] [0-9a-f]{8}/i);
  }
});
