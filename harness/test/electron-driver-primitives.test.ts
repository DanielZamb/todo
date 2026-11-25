import { describe, expect, it } from "@effect/vitest";
import {
  type AccessibleElement,
  type ElectronSession,
  type ElectronWindow,
  electronDriver,
  runScenario,
} from "../src/index.ts";
import { boundary } from "./electron-fixture.ts";

function fakeWindow(
  elements: readonly AccessibleElement[],
  handlers: {
    readText?: (node: number) => Promise<string | undefined>;
    click?: (node: number) => Promise<void>;
    fill?: (node: number, text: string) => Promise<void>;
    select?: (node: number, value: string) => Promise<void>;
    press?: (key: string, node: number | undefined) => Promise<void>;
  } = {},
): ElectronWindow {
  return {
    elements: async () => elements,
    ...(handlers.readText && {
      readText: async (node) => handlers.readText?.(node),
    }),
    click: async (node) => handlers.click?.(node),
    fill: async (node, text) => handlers.fill?.(node, text),
    ...(handlers.select && {
      select: async (node, value) => handlers.select?.(node, value),
    }),
    ...(handlers.press && {
      press: async (key, node) => handlers.press?.(key, node),
    }),
  };
}

const scenario = (steps: readonly unknown[]) => ({
  id: "m7-8-driver-primitives",
  boundary,
  normalize: [],
  steps,
});

describe("Electron Driver Wave 5 primitives (spinbutton, select, press, gridcell)", () => {
  it("fills and reads a spinbutton with readText fallback when AX omits its value", async () => {
    let day = "7";
    const elements = (): AccessibleElement[] => [
      { role: "spinbutton", name: "Day of month", node: 11 },
    ];
    const window: ElectronWindow = {
      elements: async () => elements(),
      readText: async (node) => {
        expect(node).toBe(11);
        return day;
      },
      click: async () => {},
      fill: async (node, text) => {
        expect(node).toBe(11);
        day = text;
      },
    };
    const result = await runScenario<ElectronSession>(
      scenario([
        {
          id: "fill-day",
          surface: "electron",
          input: {
            kind: "fill",
            role: "spinbutton",
            name: "Day of month",
            text: "15",
          },
          expect: [{ path: "/kind", value: "fill" }],
        },
        {
          id: "read-day",
          surface: "electron",
          input: { kind: "read", role: "spinbutton", name: "Day of month" },
          expect: [{ path: "/value", value: "15" }],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(result.kind).toBe("passed");
    expect(day).toBe("15");
  });

  it("selects an option on combobox and listbox and reads the selected value", async () => {
    let position = "First";
    let weekday = "Mon";
    const calls: string[] = [];
    const window = fakeWindow(
      [
        { role: "combobox", name: "Position in month", node: 21 },
        { role: "listbox", name: "Day of week", node: 22 },
      ],
      {
        readText: async (node) => (node === 21 ? position : weekday),
        select: async (node, value) => {
          calls.push(`${node}:${value}`);
          if (node === 21) position = value;
          if (node === 22) weekday = value;
        },
      },
    );
    const result = await runScenario<ElectronSession>(
      scenario([
        {
          id: "select-pos",
          surface: "electron",
          input: {
            kind: "select",
            role: "combobox",
            name: "Position in month",
            value: "2",
          },
          expect: [{ path: "/value", value: "2" }],
        },
        {
          id: "select-weekday",
          surface: "electron",
          input: {
            kind: "select",
            role: "listbox",
            name: "Day of week",
            value: "WE",
          },
          expect: [{ path: "/value", value: "WE" }],
        },
        {
          id: "read-pos",
          surface: "electron",
          input: { kind: "read", role: "combobox", name: "Position in month" },
          expect: [{ path: "/value", value: "2" }],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(result.kind).toBe("passed");
    expect(calls).toEqual(["21:2", "22:WE"]);
  });

  it("rejects select on non-select roles, missing window support, or excess selector properties", async () => {
    const window = fakeWindow([{ role: "button", name: "Save", node: 1 }], {
      select: async () => {},
    });
    const wrongRole = await runScenario<ElectronSession>(
      scenario([
        {
          id: "bad-role",
          surface: "electron",
          input: { kind: "select", role: "button", name: "Save", value: "1" },
          expect: [],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(wrongRole).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        message:
          'Cannot select role "button" and name "Save": expected a combobox or listbox',
      },
    });

    const noSelectWindow = fakeWindow([
      { role: "combobox", name: "Position in month", node: 2 },
    ]);
    const unsupported = await runScenario<ElectronSession>(
      scenario([
        {
          id: "no-select",
          surface: "electron",
          input: {
            kind: "select",
            role: "combobox",
            name: "Position in month",
            value: "2",
          },
          expect: [],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window: noSelectWindow }),
      },
    );
    expect(unsupported).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        message:
          'Cannot select role "combobox" and name "Position in month": window does not support select',
      },
    });

    const excess = await runScenario<ElectronSession>(
      scenario([
        {
          id: "excess",
          surface: "electron",
          input: {
            kind: "select",
            role: "combobox",
            name: "Position in month",
            value: "2",
            selector: "select",
          },
          expect: [],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(excess).toMatchObject({
      kind: "failed",
      failure: { kind: "driver" },
    });
  });

  it("dispatches Escape both untargeted and targeted by exact role and name", async () => {
    const pressed: Array<{ key: string; node: number | undefined }> = [];
    const window = fakeWindow(
      [{ role: "textbox", name: "Search tasks", node: 42 }],
      {
        press: async (key, node) => {
          pressed.push({ key, node });
        },
      },
    );
    const result = await runScenario<ElectronSession>(
      scenario([
        {
          id: "press-targeted",
          surface: "electron",
          input: {
            kind: "press",
            key: "Escape",
            role: "textbox",
            name: "Search tasks",
          },
          expect: [
            { path: "/kind", value: "press" },
            { path: "/key", value: "Escape" },
          ],
        },
        {
          id: "press-focused",
          surface: "electron",
          input: { kind: "press", key: "Escape" },
          expect: [{ path: "/kind", value: "press" }],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(result.kind).toBe("passed");
    expect(pressed).toEqual([
      { key: "Escape", node: 42 },
      { key: "Escape", node: undefined },
    ]);
  });

  it("rejects malformed press inputs and clicks calendar gridcells cleanly", async () => {
    const clicked: number[] = [];
    const window = fakeWindow(
      [{ role: "gridcell", name: "Monday, December 14, 2026", node: 14 }],
      {
        click: async (node) => {
          clicked.push(node);
        },
        press: async () => {},
      },
    );
    const gridResult = await runScenario<ElectronSession>(
      scenario([
        {
          id: "pick-date",
          surface: "electron",
          input: {
            kind: "click",
            role: "gridcell",
            name: "Monday, December 14, 2026",
          },
          expect: [{ path: "/kind", value: "click" }],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(gridResult.kind).toBe("passed");
    expect(clicked).toEqual([14]);

    const partialLocator = await runScenario<ElectronSession>(
      scenario([
        {
          id: "half-locator",
          surface: "electron",
          input: { kind: "press", key: "Escape", role: "textbox" },
          expect: [],
        },
      ]),
      {
        drivers: { electron: electronDriver(0) },
        withSession: (use) => use({ window }),
      },
    );
    expect(partialLocator).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        message: "Press step requires both role and name, or neither",
      },
    });
  });
});
