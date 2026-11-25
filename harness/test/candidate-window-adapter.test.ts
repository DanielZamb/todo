import { expect, it } from "@effect/vitest";
import {
  collectArmProjection,
  seedJourneyTasks,
} from "../scripts/electron/candidate/arm-store.ts";
import { resolveSeedArgv } from "../scripts/electron/candidate/cli-requests.ts";
import { boundaries, step } from "../scripts/electron/candidate/journeys.ts";
import {
  matchTaskGroups,
  runSegments,
} from "../scripts/electron/candidate/run-segments.ts";
import {
  adaptElectronWindow,
  type PageCommand,
  readTaskGroups,
  selectControlOption,
} from "../scripts/electron/candidate/window-adapter.ts";
import type { AccessibleElement } from "../src/index.ts";

it("adapts CDP select, press, readText, and releases object references even on selection failure", async () => {
  const calls: Array<{ method: string; args: unknown }> = [];
  const command: PageCommand = async (method, args) => {
    calls.push({ method, args });
    switch (method) {
      case "DOM.resolveNode":
        return { object: { objectId: "obj-1" } };
      case "Runtime.callFunctionOn": {
        const fn =
          (args as { functionDeclaration?: string }).functionDeclaration ?? "";
        if (fn.includes("HTMLSelectElement.prototype")) {
          const target = (args as { arguments?: Array<{ value: string }> })
            .arguments?.[0]?.value;
          if (target === "missing")
            return {
              result: {
                value: {
                  ok: false,
                  error: 'No enabled option matched "missing"',
                },
              },
            };
          return { result: { value: { ok: true, value: target } } };
        }
        return { result: { value: "15" } };
      }
      case "Runtime.evaluate":
        return {
          result: {
            value: [
              {
                name: "P1",
                rows: [{ title: "T", closed: false, blocked: true }],
              },
            ],
          },
        };
      default:
        return {};
    }
  };
  const basePage = {
    command,
    elements: async (): Promise<AccessibleElement[]> => [],
    click: async () => {},
    fill: async () => {},
  };
  const adapted = adaptElectronWindow(basePage);
  await adapted.select(9, "2", new AbortController().signal);
  await adapted.press("Escape", 7, new AbortController().signal);
  await adapted.press("Enter", undefined, new AbortController().signal);
  expect(await adapted.readText(9, new AbortController().signal)).toBe("15");
  expect(await readTaskGroups(command, new AbortController().signal)).toEqual([
    { name: "P1", rows: [{ title: "T", closed: false, blocked: true }] },
  ]);
  await expect(
    selectControlOption(command, 9, "missing", new AbortController().signal),
  ).rejects.toThrow('No enabled option matched "missing"');
  expect(
    calls.filter((call) => call.method === "Runtime.releaseObject"),
  ).toHaveLength(3);
  expect(calls.filter((call) => call.method === "DOM.focus")).toHaveLength(1);
  expect(
    calls
      .filter((call) => call.method === "Input.dispatchKeyEvent")
      .map(
        (call) =>
          call.args as {
            key: string;
            windowsVirtualKeyCode: number;
            type: string;
          },
      ),
  ).toEqual([
    {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    },
    { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
    { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
    { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  ]);
});

it("matches Task groups by closed/blocked state while allowing candidate builds without headings", () => {
  expect(
    matchTaskGroups(
      [
        {
          name: "P1",
          rows: [{ title: "Blocker", closed: false, blocked: false }],
        },
        { name: "P2", rows: [{ title: "Dep", closed: false, blocked: true }] },
      ],
      [
        { name: "P1", title: "Blocker", closed: false },
        { name: "P2", title: "Dep", closed: false, blocked: true },
      ],
    ),
  ).toEqual({ matched: true });

  expect(
    matchTaskGroups(
      [
        {
          name: "",
          rows: [{ title: "Blocker", closed: false, blocked: false }],
        },
      ],
      [{ name: "P1", title: "Blocker", closed: false }],
    ),
  ).toEqual({ matched: true });

  expect(
    matchTaskGroups(
      [{ name: "P2", rows: [{ title: "Dep", closed: false, blocked: true }] }],
      [{ name: "P1", title: "Dep", closed: false, blocked: true }],
    ),
  ).toMatchObject({ matched: false });

  expect(
    matchTaskGroups(
      [
        {
          name: "P1",
          rows: [{ title: "Blocker", closed: false, blocked: false }],
        },
      ],
      [{ name: "P1", title: "Blocker", closed: true }],
    ),
  ).toMatchObject({ matched: false });

  expect(
    matchTaskGroups(
      [{ name: "P2", rows: [{ title: "Dep", closed: false, blocked: false }] }],
      [{ name: "P2", title: "Dep", closed: false, blocked: true }],
    ),
  ).toMatchObject({ matched: false });
});

it("executes searchFence, alertCheck, groupCheck, and key segments cleanly", async () => {
  const fills: string[] = [];
  const presses: string[] = [];
  const events: Array<Record<string, unknown>> = [];
  const adapted = adaptElectronWindow({
    command: async (method) => {
      if (method === "Runtime.evaluate") {
        return {
          result: {
            value: [
              {
                name: "P1",
                rows: [
                  {
                    title: "Finish prerequisite blocker",
                    closed: true,
                    blocked: false,
                  },
                ],
              },
            ],
          },
        };
      }
      return {};
    },
    elements: async (): Promise<AccessibleElement[]> => [
      { role: "textbox", name: "Search tasks", node: 1 },
      { role: "alert", name: "Finish or cancel these Dependencies first." },
    ],
    click: async () => {},
    fill: async (_node, text) => {
      fills.push(text);
    },
  });
  adapted.press = async (key) => {
    presses.push(key);
  };

  const ok = await runSegments(
    [
      { searchFence: { staleQuery: "Alpha", nextQuery: "", settleMs: 1 } },
      { alertCheck: { contains: "Finish or cancel" } },
      {
        groupCheck: [
          { name: "P1", title: "Finish prerequisite blocker", closed: true },
        ],
      },
      { key: "Escape" },
      { steps: [step("noop-read", "read", "textbox", "Search tasks")] },
    ],
    {
      journey: "search-fence",
      side: "rewrite",
      boundary: boundaries.rewrite,
      signal: new AbortController().signal,
      page: adapted,
      report: (event) => events.push(event as Record<string, unknown>),
      capture: async () => {},
      checked: async () => true,
      external: async () => {},
    },
  );
  expect(ok).toBe(true);
  expect(fills).toEqual(["Alpha", ""]);
  expect(presses).toEqual(["Escape"]);
  expect(events.map((e) => e.kind)).toEqual([
    "search-fence",
    "alert-check",
    "group-check",
    "key",
  ]);
});

it("seeds blocked-complete with `{blocker}` reference and projects blocker/dependent with depends_on", async () => {
  const cliCalls: string[][] = [];
  const mockTasks: Record<string, Record<string, unknown>> = {};
  const call = async (args: readonly string[]) => {
    cliCalls.push([...args]);
    if (args[0] === "add") {
      const id = cliCalls.length === 1 ? "id-blocker" : "id-dep";
      const depIndex = args.indexOf("--depends-on");
      const task = {
        id,
        title: args[1],
        status: "done",
        version: 2,
        occurrence: null,
        depends_on: depIndex >= 0 ? [args[depIndex + 1]] : [],
      };
      mockTasks[id] = task;
      return { task };
    }
    if (args[0] === "show") return { task: mockTasks[args[1] as string] };
    if (args[0] === "history") {
      const id = args[1] as string;
      return {
        entries: [
          {
            outcome: "committed",
            from_version: null,
            to_version: 1,
            event: { kind: "TaskCreated", task: { id } },
          },
          {
            outcome: "committed",
            from_version: 1,
            to_version: 2,
            event: { kind: "TaskCompleted", after: { id } },
          },
          ...(id === "id-dep"
            ? [
                {
                  outcome: "rejected",
                  from_version: 1,
                  to_version: null,
                  event: { kind: "TaskAttemptRejected", task_id: id },
                },
              ]
            : []),
        ],
      };
    }
    throw new Error(`Unexpected CLI call ${args.join(" ")}`);
  };

  expect(
    resolveSeedArgv(["add", "X", "--depends-on", "{blocker}"], {
      blocker: "id-blocker",
    }),
  ).toEqual(["add", "X", "--depends-on", "id-blocker"]);
  expect(() =>
    resolveSeedArgv(["add", "X", "--depends-on", "{missing}"], {}),
  ).toThrow(/Unresolved CLI seed placeholder/);

  const { seedId } = await seedJourneyTasks(call, "blocked-complete");
  expect(seedId).toBe("id-dep");
  expect(cliCalls[1]).toContain("id-blocker");

  const projection = await collectArmProjection({
    call,
    journey: "blocked-complete",
    versionKey: "version",
    beforeCount: 2,
    after: Object.values(mockTasks),
    seedId,
  });
  expect(projection.tasks.dependent?.depends_on).toEqual([
    "Finish prerequisite blocker",
  ]);
  expect(projection.history.dependent).toEqual([
    "TaskCreated none>1 committed",
    "TaskCompleted 1>2 committed",
    "TaskAttemptRejected 1>none rejected",
  ]);
});
