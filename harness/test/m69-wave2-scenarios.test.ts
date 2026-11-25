import { describe, expect, it } from "@effect/vitest";
import {
  createM69ScenarioDriver,
  type DesktopShellCheckInput,
  type DesktopShellCheckResult,
  FORBIDDEN_M69_PORTS,
  runM69ScenarioSuite,
  validateM69Config,
} from "../scripts/electron/m6-9/driver.ts";
import {
  buildAllM69Scenarios,
  M69_WAVE2_AREAS,
} from "../scripts/electron/m6-9/scenarios.ts";
import { rewriteElectronBoundary } from "../scripts/electron/rewrite-task-boundary.ts";
import type {
  AccessibleElement,
  ElectronWindow,
} from "../src/electron/driver.ts";
import { decodeScenario } from "../src/scenario.ts";

function fakeWave2Window(
  elementsList: readonly AccessibleElement[],
): ElectronWindow {
  const elements = elementsList.map((entry, index) => ({
    ...entry,
    node: entry.node ?? index + 1,
  }));
  return {
    async elements() {
      return elements;
    },
    async readText(node) {
      const match = elements.find((entry) => entry.node === node);
      return typeof match?.value === "string" ? match.value : "";
    },
    async click() {},
    async fill() {},
  };
}

const WAVE2_FIXTURE_ELEMENTS: readonly AccessibleElement[] = [
  { role: "heading", name: "Sign in to Todo", value: null },
  { role: "textbox", name: "Passphrase", value: "" },
  { role: "button", name: "Sign in", value: null },
  { role: "button", name: "M69 Wave 2 Anchor Task", value: null },
  { role: "region", name: "Edit task", value: null },
  { role: "button", name: "Add link", value: null },
  { role: "textbox", name: "Attachment URL", value: "" },
  { role: "button", name: "Save link", value: null },
  { role: "button", name: "More actions", value: null },
  { role: "menuitem", name: "Batch attach…", value: null },
  { role: "dialog", name: "Batch attach", value: null },
  { role: "button", name: "Preview", value: null },
  { role: "button", name: "Close Batch attach", value: null },
  { role: "heading", name: "All tasks", value: null },
  { role: "menuitem", name: "Edit Tasks…", value: null },
  { role: "button", name: "Select all", value: null },
  { role: "button", name: "Edit selected", value: null },
  { role: "heading", name: "Edit Tasks", value: null },
  { role: "radio", name: "P1", value: null },
  { role: "button", name: "Apply", value: null },
  { role: "button", name: "Done", value: null },
  { role: "menuitem", name: "Import Tasks…", value: null },
  { role: "dialog", name: "Import Tasks", value: null },
  { role: "textbox", name: "Import JSON items", value: "" },
  { role: "button", name: "Settings", value: null },
  { role: "heading", name: "Snapshots", value: null },
  { role: "button", name: "Create Snapshot", value: null },
  { role: "button", name: "Refresh", value: null },
  { role: "button", name: "Restore…", value: null },
  { role: "dialog", name: "Restore Snapshot?", value: null },
  { role: "button", name: "Cancel", value: null },
  { role: "button", name: "Prune…", value: null },
  { role: "button", name: "Profile: Default", value: null },
  { role: "menuitem", name: "Profiles and Projects", value: null },
  { role: "dialog", name: "Profiles and Projects", value: null },
  { role: "button", name: "Close Profiles and Projects", value: null },
  { role: "menuitem", name: "Find Task across Profiles…", value: null },
  { role: "dialog", name: "Find Task across Profiles", value: null },
  { role: "textbox", name: "Task id prefix", value: "" },
  { role: "button", name: "Find", value: null },
  { role: "button", name: "Close", value: null },
  { role: "button", name: "Task actions", value: null },
  { role: "menuitem", name: "Move to Profile…", value: null },
  { role: "dialog", name: "Move task to Profile", value: null },
  { role: "menuitem", name: "Delete task…", value: null },
  { role: "alertdialog", name: "Delete Task?", value: null },
  { role: "button", name: "Delete Task", value: null },
  { role: "heading", name: "Task deleted", value: null },
  { role: "heading", name: "Access Tokens", value: null },
  { role: "button", name: "Issue token…", value: null },
  { role: "dialog", name: "Issue Access Token", value: null },
  { role: "textbox", name: "Name", value: "" },
  { role: "button", name: "Issue token", value: null },
  { role: "switch", name: "Reveal token" },
  {
    role: "code",
    name: "New Access Token secret",
    value: "••••••••••••••••••••••••••••••••",
  },
  { role: "button", name: "Copy secret", value: null },
  { role: "button", name: "Revoke", value: null },
  { role: "alertdialog", name: "Revoke Access Token?", value: null },
  { role: "button", name: "Revoke token", value: null },
  { role: "button", name: "Reset Passphrase…", value: null },
  { role: "heading", name: "Notifications", value: null },
  { role: "switch", name: "Desktop reminder notifications" },
  { role: "button", name: "Send test reminder", value: null },
  { role: "status", name: "Recent reminder activity" },
  { role: "heading", name: "Diagnostics", value: null },
  { role: "button", name: "Open Diagnostics", value: null },
  { role: "dialog", name: "Diagnostics & Profiler", value: null },
  { role: "tablist", name: "Diagnostics sections", value: null },
  { role: "tab", name: "Recordings", value: null },
  { role: "button", name: "Refresh recordings", value: null },
  { role: "checkbox", name: "Dry run" },
  { role: "button", name: "Close Diagnostics", value: null },
];

async function simulatedDesktopShellCheck(
  check: DesktopShellCheckInput,
): Promise<DesktopShellCheckResult> {
  switch (check.action) {
    case "open-file":
      return {
        kind: "assert-desktop-shell",
        action: "open-file",
        target:
          check.extension.toLowerCase() === ".md" && check.obsidianInstalled
            ? "md.obsidian"
            : "system-default",
        ok: true,
      };
    case "open-link":
      return {
        kind: "assert-desktop-shell",
        action: "open-link",
        target: "external-browser",
        ok: true,
      };
    case "reveal-file":
      return {
        kind: "assert-desktop-shell",
        action: "reveal-file",
        target: "finder",
        ok: true,
      };
    case "refuse-unsafe":
      return {
        kind: "assert-desktop-shell",
        action: "refuse-unsafe",
        target: "none",
        ok: false,
      };
    case "reveal-snapshot":
      return {
        kind: "assert-desktop-shell",
        action: "reveal-snapshot",
        target: "finder",
        ok: true,
      };
  }
}

describe("M6-9 Wave 2 Electron scenarios and driver boundary", () => {
  it("decodes all 7 Wave 2 Scenarios cleanly with unique IDs and full Wave 2 Ledger mapping", () => {
    const scenarios = buildAllM69Scenarios();
    expect(M69_WAVE2_AREAS).toHaveLength(7);
    expect(scenarios.size).toBe(7);

    const seenScenarioIds = new Set<string>();
    const ledgerCovered = new Set<string>();
    for (const area of M69_WAVE2_AREAS) {
      const scenario = scenarios.get(area.id);
      expect(scenario).toBeDefined();
      if (!scenario) continue;
      const decoded = decodeScenario(scenario);
      expect(decoded.boundary).toBe(rewriteElectronBoundary);
      expect(seenScenarioIds.has(decoded.id)).toBe(false);
      seenScenarioIds.add(decoded.id);
      for (const row of area.ledgerRows) ledgerCovered.add(row);
    }

    // 59 Wave 2 parity/planned rows + 1 approved-difference (notification-show) = 60 Ledger rows mapped.
    expect(ledgerCovered.size).toBe(60);
    expect(ledgerCovered.has("electron.native.attachment-open")).toBe(true);
    expect(ledgerCovered.has("electron.batch.edit")).toBe(true);
    expect(ledgerCovered.has("electron.snapshots.restore")).toBe(true);
    expect(ledgerCovered.has("electron.discovery.directory")).toBe(true);
    expect(ledgerCovered.has("electron.diagnostics.window")).toBe(true);
  });

  it("runs all 7 Wave 2 Scenarios against an in-memory accessible ElectronWindow double", async () => {
    const scenarios = buildAllM69Scenarios();
    const capturedLayouts: Array<{
      area: string;
      viewport: "wide" | "compact";
    }> = [];
    const windowDouble = fakeWave2Window(WAVE2_FIXTURE_ELEMENTS);
    const driver = createM69ScenarioDriver({
      waitMs: 500,
      checkDesktopShell: (check) => simulatedDesktopShellCheck(check),
      onCaptureLayout: (area, viewport) => {
        capturedLayouts.push({ area, viewport });
      },
    });

    const results = await runM69ScenarioSuite(scenarios, {
      withSession: (use) => use({ window: windowDouble }),
      driver,
    });

    expect(results).toHaveLength(7);
    for (const entry of results) {
      expect(entry.result.kind, `${entry.areaId} failed`).toBe("passed");
    }
    expect(capturedLayouts).toEqual([
      { area: "batch-import", viewport: "wide" },
      { area: "notifications", viewport: "compact" },
    ]);
  });

  it("fails the auth-tokens scenario when a raw tok_ credential leaks before Reveal token is toggled", async () => {
    const authScenario = buildAllM69Scenarios().get("auth-tokens-reset");
    expect(authScenario).toBeDefined();
    if (!authScenario) return;

    const leakyWindow = fakeWave2Window([
      ...WAVE2_FIXTURE_ELEMENTS.filter(
        (el) => el.name !== "New Access Token secret",
      ),
      {
        role: "code",
        name: "New Access Token secret",
        value: "tok_leaked_abc123",
      },
    ]);

    const driver = createM69ScenarioDriver({
      waitMs: 500,
      checkDesktopShell: (check) => simulatedDesktopShellCheck(check),
    });

    const results = await runM69ScenarioSuite(
      new Map([["auth-tokens-reset", authScenario]]),
      {
        withSession: (use) => use({ window: leakyWindow }),
        driver,
      },
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.result.kind).toBe("failed");
    if (results[0]?.result.kind === "failed") {
      expect(results[0].result.failure.kind).toBe("assertion");
    }
  });

  it("refuses ports 4310 and 14310 and real .todo/.todo-cli folders in validateM69Config", () => {
    expect(FORBIDDEN_M69_PORTS.has(4310)).toBe(true);
    expect(FORBIDDEN_M69_PORTS.has(14310)).toBe(true);

    for (const forbiddenPort of [4310, 14310]) {
      expect(() =>
        validateM69Config({
          serverBin: "/tmp/todo-server",
          electronBin: "/tmp/Electron",
          distDir: "/tmp/dist",
          scratchHome: "/tmp/m69-scratch",
          port: forbiddenPort,
        }),
      ).toThrow(/forbidden live\/lease port/u);
    }

    for (const badHome of [
      "/scratch/.todo",
      "/scratch/.todo-cli",
      "/scratch/.todo-cli-dev",
    ]) {
      expect(() =>
        validateM69Config({
          serverBin: "/tmp/todo-server",
          electronBin: "/tmp/Electron",
          distDir: "/tmp/dist",
          scratchHome: badHome,
          port: 0,
        }),
      ).toThrow(/protected Todo folder/u);
    }

    expect(
      validateM69Config({
        serverBin: "/tmp/todo-server",
        electronBin: "/tmp/Electron",
        distDir: "/tmp/dist",
        scratchHome: "/tmp/m69-scratch",
        port: 0,
      }).port,
    ).toBe(0);
  });
});
