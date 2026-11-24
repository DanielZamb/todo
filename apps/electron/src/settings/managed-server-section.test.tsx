import { expect, it } from "@effect/vitest";
import {
  createClientProfiler,
  type ManagedServerReport,
} from "@todo/client-core";
import { DiagnosticRunId } from "@todo/profiler";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  DesktopBridge,
  ManagedServerBridge,
  ManagedServerBridgeResult,
} from "../../desktop/bridge.ts";
import {
  applyManagedServerResult,
  createManagedServerController,
  ManagedServerSection,
  parseServerPortInput,
} from "./managed-server-section.tsx";
import type { ServerSettingsState } from "./server-settings-state.ts";

const installedReport: ManagedServerReport = {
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
  bundledBuild: { build: "b2", contract: "c1" },
  needsUpdate: true,
  endpoint: "http://127.0.0.1:4311",
};

const uninstalledReport: ManagedServerReport = {
  ...installedReport,
  installed: false,
  loaded: false,
  configuration: null,
  installedBuild: null,
  needsUpdate: false,
  endpoint: null,
};

function stubProfiler() {
  const observed: Array<{
    name: string;
    category?: { inventory_id: string; subtype: string };
  }> = [];
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make(crypto.randomUUID()),
      process_role: "electron.renderer",
      build_id: "dev",
      contract_id: "unknown",
      mode: "unknown",
      input_kind: "pointer",
      workload: "unknown",
    },
    observe(event) {
      if (event.name === "ui.input.observed") {
        observed.push({
          name: event.name,
          category: event.category,
        });
      }
    },
  });
  return { profiler, observed };
}

it("validates port strings and rejects reserved candidate ports before IPC", () => {
  expect(parseServerPortInput("4311")).toEqual({ ok: true, port: 4311 });
  expect(parseServerPortInput("0")).toEqual({ ok: true, port: 0 });
  for (const bad of ["4310", "14310", "abc", "-1", "70000", ""]) {
    expect(parseServerPortInput(bad).ok).toBe(false);
  }
});

it("transitions real_home_refused to real_home notice and preserves prior report on action failure", () => {
  expect(
    applyManagedServerResult(
      { kind: "reading" },
      { ok: false, code: "real_home_refused", message: "blocked" },
    ),
  ).toEqual({ kind: "real_home" });

  const prior: ServerSettingsState = {
    kind: "report",
    report: installedReport,
    busy: "repair",
    error: null,
    confirmUninstall: false,
  };
  expect(
    applyManagedServerResult(prior, {
      ok: false,
      code: "managed_server_failed",
      message: "Repair failed",
    }),
  ).toEqual({
    kind: "report",
    report: installedReport,
    busy: null,
    error: "Repair failed",
    confirmUninstall: false,
  });
});

it("drives all six I29 interactions and confirmation step through the controller", async () => {
  const { profiler, observed } = stubProfiler();
  let state: ServerSettingsState = { kind: "reading" };
  let current: ManagedServerBridgeResult = {
    ok: true,
    report: uninstalledReport,
  };

  const bridge: ManagedServerBridge = {
    status: async () => current,
    install: async (input) => {
      expect(input).toEqual({ database: "/scratch/data/todo.db", port: 4311 });
      current = { ok: true, report: installedReport };
      return current;
    },
    update: async () => {
      current = {
        ok: true,
        report: {
          ...installedReport,
          installedBuild: installedReport.bundledBuild,
          needsUpdate: false,
        },
      };
      return current;
    },
    repair: async () => current,
    restart: async () => current,
    uninstall: async () => {
      current = { ok: true, report: uninstalledReport };
      return current;
    },
  };

  const ctrl = createManagedServerController({
    managedServer: bridge,
    profiler,
    onChange(next) {
      state = next;
    },
  });

  await ctrl.refreshInitial();
  expect(state).toMatchObject({ kind: "report", report: uninstalledReport });
  expect(observed).toEqual([]);

  // Invalid port does not invoke install IPC and marks interaction failed
  await ctrl.act("install", "/scratch/data/todo.db", "4310");
  expect(state).toMatchObject({
    kind: "report",
    report: uninstalledReport,
  });

  await ctrl.act("install", "/scratch/data/todo.db", "4311");
  expect(state).toMatchObject({ kind: "report", report: installedReport });

  await ctrl.act("refresh", "", "4311");
  await ctrl.act("update", "", "4311");
  await ctrl.act("repair", "", "4311");
  await ctrl.act("restart", "", "4311");

  await ctrl.act("uninstall", "", "4311");
  expect(state).toMatchObject({ kind: "report", confirmUninstall: true });
  ctrl.cancelUninstall();
  expect(state).toMatchObject({ kind: "report", confirmUninstall: false });

  await ctrl.act("uninstall", "", "4311");
  await ctrl.confirmUninstall();
  expect(state).toMatchObject({ kind: "report", report: uninstalledReport });

  expect(observed.map((entry) => entry.category)).toEqual([
    { inventory_id: "I29", subtype: "installServer" },
    { inventory_id: "I29", subtype: "installServer" },
    { inventory_id: "I29", subtype: "serverStatus" },
    { inventory_id: "I29", subtype: "updateServer" },
    { inventory_id: "I29", subtype: "repairServer" },
    { inventory_id: "I29", subtype: "restartServer" },
    { inventory_id: "I29", subtype: "uninstallServer" },
    { inventory_id: "I29", subtype: "uninstallServer" },
    { inventory_id: "I29", subtype: "uninstallServer" },
  ]);
});

it("renders ManagedServerSection cleanly without DOM during initial read", () => {
  const bridge = {} as Pick<DesktopBridge, "managedServer">;
  const html = renderToStaticMarkup(<ManagedServerSection bridge={bridge} />);
  expect(html).toContain('<h2 id="server-title">Managed local server</h2>');
  expect(html).toContain("Reading server lifecycle…");
});
