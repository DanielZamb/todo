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
    outcome?: string;
    render_stage?: string;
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
        observed.push({ name: event.name, category: event.category });
      } else if (event.name === "ui.result.committed") {
        observed.push({ name: event.name, render_stage: event.render_stage });
      } else if (event.name === "ui.action.ended") {
        observed.push({ name: event.name, outcome: event.outcome });
      }
    },
  });
  return { profiler, observed };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

it("drives all six I29 interactions, confirmation step, and layout-committed receipts through the controller", async () => {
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

  // Invalid port does not invoke install IPC and queues a failed layout receipt
  await ctrl.act("install", "/scratch/data/todo.db", "4310");
  expect(state).toMatchObject({
    kind: "report",
    report: uninstalledReport,
  });
  expect(ctrl.pendingReceiptCount()).toBe(1);
  expect(observed.some((entry) => entry.name === "ui.action.ended")).toBe(
    false,
  );
  let measured = 0;
  expect(
    ctrl.flushLayoutReceipts(() => {
      measured += 1;
      expect(
        observed.some((entry) => entry.name === "ui.result.committed"),
      ).toBe(false);
    }),
  ).toBe(1);
  expect(measured).toBe(1);
  expect(ctrl.pendingReceiptCount()).toBe(0);
  expect(observed.filter((entry) => entry.name === "ui.action.ended")).toEqual([
    { name: "ui.action.ended", outcome: "failed" },
  ]);

  for (const run of [
    () => ctrl.act("install", "/scratch/data/todo.db", "4311"),
    () => ctrl.act("refresh", "", "4311"),
    () => ctrl.act("update", "", "4311"),
    () => ctrl.act("repair", "", "4311"),
    () => ctrl.act("restart", "", "4311"),
  ]) {
    await run();
    expect(ctrl.pendingReceiptCount()).toBe(1);
    expect(ctrl.flushLayoutReceipts()).toBe(1);
  }
  expect(state).toMatchObject({
    kind: "report",
    report: expect.objectContaining({ installed: true, needsUpdate: false }),
  });

  await ctrl.act("uninstall", "", "4311");
  expect(state).toMatchObject({ kind: "report", confirmUninstall: true });
  expect(ctrl.flushLayoutReceipts()).toBe(1);
  ctrl.cancelUninstall();
  expect(state).toMatchObject({ kind: "report", confirmUninstall: false });

  await ctrl.act("uninstall", "", "4311");
  expect(ctrl.flushLayoutReceipts()).toBe(1);
  await ctrl.confirmUninstall();
  expect(state).toMatchObject({ kind: "report", report: uninstalledReport });
  expect(ctrl.flushLayoutReceipts()).toBe(1);

  expect(
    observed
      .filter((entry) => entry.name === "ui.input.observed")
      .map((entry) => entry.category),
  ).toEqual([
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

it("fences stale responses and ends superseded or disposed in-flight interactions cleanly", async () => {
  const { profiler, observed } = stubProfiler();
  let state: ServerSettingsState = { kind: "reading" };
  const slowInitial = deferred<ManagedServerBridgeResult>();
  const freshRepair = deferred<ManagedServerBridgeResult>();

  let statusCall = 0;
  const freshReport: ManagedServerReport = {
    ...installedReport,
    installedBuild: { build: "b-fresh", contract: "c1" },
  };
  const bridge: ManagedServerBridge = {
    status: () => {
      statusCall += 1;
      if (statusCall === 1) return slowInitial.promise;
      return Promise.resolve({ ok: true, report: freshReport });
    },
    install: async () => ({ ok: true, report: installedReport }),
    update: async () => ({ ok: true, report: installedReport }),
    repair: () => freshRepair.promise,
    restart: async () => ({ ok: true, report: installedReport }),
    uninstall: async () => ({ ok: true, report: uninstalledReport }),
  };

  const ctrl = createManagedServerController({
    managedServer: bridge,
    profiler,
    onChange(next) {
      state = next;
    },
  });

  // Start slow initial refresh, then start a newer refresh and settle it first
  const initialPromise = ctrl.refreshInitial();
  await ctrl.act("refresh", "", "4311");
  expect(state).toMatchObject({ kind: "report", report: freshReport });
  expect(ctrl.flushLayoutReceipts()).toBe(1);

  // Late slowInitial resolves afterward: must be fenced off and keep freshReport
  slowInitial.resolve({ ok: true, report: uninstalledReport });
  await initialPromise;
  expect(state).toMatchObject({ kind: "report", report: freshReport });
  expect(ctrl.pendingReceiptCount()).toBe(0);

  // Disposing while repair is in flight marks that interaction superseded and ignores late settle
  const repairPromise = ctrl.act("repair", "", "4311");
  ctrl.dispose();
  freshRepair.resolve({ ok: true, report: uninstalledReport });
  await repairPromise;
  expect(state).toMatchObject({
    kind: "report",
    busy: "repair",
    report: freshReport,
  });
  expect(ctrl.pendingReceiptCount()).toBe(0);
  expect(observed.filter((entry) => entry.name === "ui.action.ended")).toEqual([
    { name: "ui.action.ended", outcome: "completed" },
    { name: "ui.action.ended", outcome: "superseded" },
  ]);
});

it("ends un-flushed queued receipts as superseded on dispose()", async () => {
  const { profiler, observed } = stubProfiler();
  let receiptNotifications = 0;
  const ctrl = createManagedServerController({
    managedServer: {
      status: async () => ({ ok: true, report: installedReport }),
      install: async () => ({ ok: true, report: installedReport }),
      update: async () => ({ ok: true, report: installedReport }),
      repair: async () => ({ ok: true, report: installedReport }),
      restart: async () => ({ ok: true, report: installedReport }),
      uninstall: async () => ({ ok: true, report: uninstalledReport }),
    },
    profiler,
    onChange() {},
    onReceipt() {
      receiptNotifications += 1;
    },
  });

  await ctrl.act("restart", "", "4311");
  expect(receiptNotifications).toBe(1);
  expect(ctrl.pendingReceiptCount()).toBe(1);
  ctrl.dispose();
  expect(ctrl.pendingReceiptCount()).toBe(0);
  expect(observed.filter((entry) => entry.name === "ui.action.ended")).toEqual([
    { name: "ui.action.ended", outcome: "superseded" },
  ]);
});

it("renders ManagedServerSection cleanly without DOM during initial read", () => {
  const bridge = {} as Pick<DesktopBridge, "managedServer">;
  const html = renderToStaticMarkup(<ManagedServerSection bridge={bridge} />);
  expect(html).toContain('<h2 id="server-title">Managed local server</h2>');
  expect(html).toContain("Reading server lifecycle…");
});

it("sanitizes raw ENOENT, POSIX codes, and filesystem paths in renderer state and catch paths", async () => {
  const applied = applyManagedServerResult(
    { kind: "reading" },
    {
      ok: false,
      code: "managed_server_failed",
      message:
        "spawn /scratch/App.app/Contents/Resources/bin/todo-server ENOENT",
    },
  );
  expect(applied).toEqual({
    kind: "unavailable",
    message:
      "The bundled local server is not available in this desktop build. Reinstall Todo or configure a Server URL above.",
  });

  let state: ServerSettingsState = { kind: "reading" };
  const throwingBridge: ManagedServerBridge = {
    status: async () => {
      throw Object.assign(
        new Error("spawn /var/tmp/todo-server ECONNREFUSED"),
        {
          code: "ECONNREFUSED",
        },
      );
    },
    install: async () => ({ ok: true, report: uninstalledReport }),
    update: async () => ({ ok: true, report: uninstalledReport }),
    repair: async () => ({ ok: true, report: uninstalledReport }),
    restart: async () => ({ ok: true, report: uninstalledReport }),
    uninstall: async () => ({ ok: true, report: uninstalledReport }),
  };

  const ctrl = createManagedServerController({
    managedServer: throwingBridge,
    onChange(next) {
      state = next;
    },
  });
  await ctrl.refreshInitial();
  expect(state).toEqual({
    kind: "unavailable",
    message:
      "Could not reach the managed local server. Try refreshing or check your Server URL above.",
  });
});
