import { afterEach, describe, expect, it } from "@effect/vitest";
import type { ComponentType } from "react";
import { vi } from "vitest";
import { hookedReact, mountTree } from "../tasks/hook-harness.ts";

vi.mock("react", async (importOriginal) =>
  hookedReact(await importOriginal<typeof import("react")>()),
);

const { DesktopApp } = await import("../App.tsx");
const { TrayComposerApp } = await import("../tasks/tray-composer-app.tsx");
const { SettingsWindowApp } = await import("../shell/settings-window-app.tsx");
const { DiagnosticsWindowApp } = await import(
  "../shell/diagnostics-window-app.tsx"
);

const events = { addEventListener() {}, removeEventListener() {} };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a window with a Session of its own", () => {
  it.each([
    ["Main", DesktopApp],
    ["Quick add", TrayComposerApp],
    ["Settings", SettingsWindowApp],
    ["Diagnostics", DiagnosticsWindowApp],
  ] as const)(
    "starts again when the app uses another host, until it closes: %s",
    (_name, Window) => {
      vi.stubGlobal("window", { ...events });
      vi.stubGlobal("document", {
        ...events,
        title: "",
        documentElement: { dataset: {} },
      });
      vi.stubGlobal(
        "MutationObserver",
        class {
          observe() {}
          disconnect() {}
        },
      );
      vi.stubGlobal("matchMedia", () => ({ ...events, matches: false }));
      const listeners = new Set<() => void>();
      const calls: string[] = [];
      const view = { kind: "signedOut" };
      const session = {
        getView: () => view,
        subscribe: () => () => {},
        takeReceipt: () => undefined,
        restore: async () => void calls.push("restore"),
        switchHost: async () => void calls.push("switchHost"),
        close: () => void calls.push("close"),
        handleExternalSignOut() {},
        readDiagnostics: async () => ({ kind: "stale" }),
      };
      const bridge = {
        remote: {
          status: async () => ({ selected: null, remotes: [] }),
          onStatusChanged: () => () => {},
          onSelectionChanged(listener: () => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      };
      const window = mountTree(
        Window as unknown as ComponentType<Record<string, unknown>>,
        { bridge, session },
        new Set(),
      );
      window.rerender();
      expect(listeners.size).toBe(1);
      expect(calls).toEqual(["restore"]);
      for (const listener of listeners) listener();
      expect(calls).toEqual(["restore", "switchHost"]);
      window.unmount();
      expect(listeners.size).toBe(0);
      expect(calls).toEqual(["restore", "switchHost", "close"]);
    },
  );
});
