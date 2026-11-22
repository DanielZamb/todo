import { existsSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { decodeScenario, loadScenario } from "../src/index.ts";
import {
  boundary,
  controlledScenario,
  lookupScenario,
} from "./electron-fixture.ts";

describe("Electron Scenario Driver over a controlled Chromium pipe", () => {
  it("requires a boundary string in a portable Electron Scenario", () => {
    const { boundary: _boundary, ...document } = lookupScenario(
      "read",
      "textbox",
      "Search tasks",
    );
    expect(() => decodeScenario(document)).toThrow(
      "An Electron Scenario needs a boundary label",
    );
  });

  it("fills by exact role and name, reads the value, and clicks Clear search", async () => {
    const scenario = await loadScenario(
      new URL("../fixtures/m1-7/search.json", import.meta.url),
    );
    const roots: string[] = [];
    const result = await controlledScenario(scenario, {
      afterCleanup(root) {
        roots.push(root);
      },
    });
    expect(result).toEqual({
      kind: "passed",
      scenarioId: "m1-7-search-and-clear",
      boundary,
      normalize: [],
      steps: [
        {
          id: "enter-query",
          surface: "electron",
          observed: { kind: "fill", role: "textbox", name: "Search tasks" },
        },
        {
          id: "observe-query",
          surface: "electron",
          observed: {
            kind: "read",
            role: "textbox",
            name: "Search tasks",
            value: "fixture-no-match-74",
          },
        },
        {
          id: "clear-query",
          surface: "electron",
          observed: { kind: "click", role: "button", name: "Clear search" },
        },
        {
          id: "observe-reset",
          surface: "electron",
          observed: {
            kind: "read",
            role: "textbox",
            name: "Search tasks",
            value: "",
          },
        },
        {
          id: "clear-is-gone",
          surface: "electron",
          observed: { kind: "absent", role: "button", name: "Clear search" },
        },
      ],
    });
    expect(roots.map(existsSync)).toEqual([false]);
  });

  it("observes the literal completion and reopening controls", async () => {
    const scenario = await loadScenario(
      new URL("../fixtures/m1-7/complete.json", import.meta.url),
    );
    const result = await controlledScenario(scenario);
    expect(result.kind).toBe("passed");
    expect(result.steps.map((step) => step.observed)).toEqual([
      {
        kind: "click",
        role: "button",
        name: "Complete Inspect the scratch fixture",
      },
      {
        kind: "read",
        role: "button",
        name: "Reopen Inspect the scratch fixture",
        value: null,
      },
      {
        kind: "click",
        role: "button",
        name: "Reopen Inspect the scratch fixture",
      },
      {
        kind: "read",
        role: "button",
        name: "Complete Inspect the scratch fixture",
        value: null,
      },
    ]);
  });

  it("reads the unique control's nonempty form value when AX omits it", async () => {
    const scenario = await loadScenario(
      new URL("../fixtures/m1-7/search.json", import.meta.url),
    );
    const result = await controlledScenario(
      { ...scenario, steps: scenario.steps.slice(0, 2) },
      { omitTextValue: true },
    );
    expect(result.kind).toBe("passed");
    expect(result.steps[1]?.observed).toEqual({
      kind: "read",
      role: "textbox",
      name: "Search tasks",
      value: "fixture-no-match-74",
    });
  });

  it("keeps unsupported and missing text nodes distinct from empty values", async () => {
    const scenario = lookupScenario("read", "textbox", "Search tasks");
    for (const options of [
      { unsupportedTextNode: true },
      { missingTextNode: true },
    ]) {
      const result = await controlledScenario(scenario, options);
      expect(result.kind).toBe("passed");
      expect(result.steps[0]?.observed).toEqual({
        kind: "read",
        role: "textbox",
        name: "Search tasks",
        value: null,
      });
    }
  });

  it("refuses ambiguous text reads before resolving a form value", async () => {
    const calls: string[] = [];
    const result = await controlledScenario(
      lookupScenario("read", "textbox", "Search tasks"),
      { duplicate: true, onCommand: (method) => calls.push(method) },
    );
    expect(result).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        message: 'Ambiguous role "textbox" and name "Search tasks" (2 matches)',
      },
    });
    expect(calls).not.toContain("DOM.resolveNode");
  });

  it("fills an empty textbox value without pasting", async () => {
    const scenario = await loadScenario(
      new URL("../fixtures/m1-7/search.json", import.meta.url),
    );
    const fill = scenario.steps[0];
    const calls: string[] = [];
    const result = await controlledScenario(
      {
        ...scenario,
        steps: [
          fill,
          {
            ...fill,
            id: "empty-query",
            input: {
              kind: "fill",
              role: "textbox",
              name: "Search tasks",
              text: "",
            },
          },
          {
            id: "read-empty",
            surface: "electron",
            input: {
              kind: "read",
              role: "textbox",
              name: "Search tasks",
            },
            expect: [{ path: "/value", value: "" }],
          },
        ],
      },
      {
        onCommand(method) {
          calls.push(method);
        },
      },
    );
    expect(result.kind).toBe("passed");
    expect(result.steps.at(-1)?.observed).toEqual({
      kind: "read",
      role: "textbox",
      name: "Search tasks",
      value: "",
    });
    expect(calls.filter((method) => method === "Input.insertText")).toEqual([
      "Input.insertText",
    ]);
  });

  it("distinguishes a visible element from an absent one", async () => {
    const result = await controlledScenario(
      lookupScenario("absent", "textbox", "Search tasks"),
    );
    expect(result).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        message: 'Still present: role "textbox" and name "Search tasks"',
      },
    });
  });

  it("distinguishes a wrong accessible name and drains a failed session", async () => {
    const roots: string[] = [];
    const result = await controlledScenario(
      lookupScenario("click", "textbox", "Search task"),
      {
        afterCleanup(root) {
          roots.push(root);
        },
      },
    );
    expect(result).toMatchObject({
      kind: "failed",
      boundary,
      steps: [],
      failure: {
        kind: "driver",
        step: "lookup",
        surface: "electron",
        message: 'Missing role "textbox" and name "Search task"',
      },
    });
    expect(roots.map(existsSync)).toEqual([false]);
  });

  it("refuses two exact matches before dispatching any input", async () => {
    const calls: string[] = [];
    const result = await controlledScenario(
      lookupScenario("click", "textbox", "Search tasks"),
      {
        duplicate: true,
        onCommand(method) {
          calls.push(method);
        },
      },
    );
    expect(result).toMatchObject({
      kind: "failed",
      boundary,
      steps: [],
      failure: {
        kind: "driver",
        step: "lookup",
        surface: "electron",
        message: 'Ambiguous role "textbox" and name "Search tasks" (2 matches)',
      },
    });
    expect(calls).toEqual([
      "Target.getTargets",
      "Target.attachToTarget",
      "Accessibility.getFullAXTree",
    ]);
  });

  it("rejects duplicate targets before opening either session", async () => {
    const calls: string[] = [];
    const result = await controlledScenario(
      lookupScenario("read", "textbox", "Search tasks"),
      {
        duplicateTarget: true,
        onCommand(method) {
          calls.push(method);
        },
      },
    );
    expect(result).toMatchObject({
      kind: "failed",
      boundary,
      steps: [],
      failure: {
        kind: "session",
        message: "Expected one owned Electron renderer, found 2",
      },
    });
    expect(calls).toEqual(["Target.getTargets"]);
  });

  it("drains the window and HOME after aborting an in-flight lookup", async () => {
    const roots: string[] = [];
    const result = await controlledScenario(
      lookupScenario("read", "textbox", "Search tasks"),
      {
        abortAtRead: new AbortController(),
        afterCleanup(root) {
          roots.push(root);
        },
      },
    );
    expect(result).toMatchObject({
      kind: "failed",
      boundary,
      steps: [],
      failure: {
        kind: "aborted",
        step: "lookup",
        message: "controlled cancellation",
      },
    });
    expect(roots.map(existsSync)).toEqual([false]);
  });

  it("rejects selector fields at the Scenario action boundary", async () => {
    const valid = lookupScenario("click", "textbox", "Search tasks");
    const step = valid.steps[0];
    if (!step) throw new Error("Incomplete fixture");
    const calls: string[] = [];
    const result = await controlledScenario(
      {
        ...valid,
        steps: [{ ...step, input: { ...step.input, selector: "#not-used" } }],
      },
      {
        onCommand(method) {
          calls.push(method);
        },
      },
    );
    expect(result).toMatchObject({
      kind: "failed",
      steps: [],
      failure: { kind: "driver", step: "lookup" },
    });
    expect(calls).toEqual(["Target.getTargets", "Target.attachToTarget"]);
  });
});
