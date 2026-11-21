import { expect, it } from "@effect/vitest";
import {
  taskVersionSource,
  witnessHasEvidence,
  witnessSpecProblem,
} from "../ledger/witness-specs.ts";
import { readHttpInput } from "../src/http/request.ts";
import { decodeScenario, loadScenario, runScenario } from "../src/index.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import type { ScenarioResult } from "../src/scenario-runner.ts";
import { taskBindings } from "../src/scenario-task-bindings.ts";

const data = await loadScenario(
  new URL("../scenarios/http-m51-catalog-views-ordinary.json", import.meta.url),
);
function step(id: string) {
  const found = data.steps.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
}
const view = step("today-view");
const catalog = step("catalog");
const unchanged = step("unchanged");
const viewRow = "http.task-version.reads-view.200.groups.item.tasks.item";
const witness = data.differences?.find(
  (entry) =>
    entry.row === viewRow && entry.path === "/body/groups/2/tasks/0/version",
);
if (!witness) throw new Error("Missing Scheduled today Task Version witness");
const scheduled = witness;

it("registers six header witnesses and the three Version fields at each of four Task locations", () => {
  expect(data.steps.map(({ id }) => id)).toEqual([
    "create-overlap",
    "projects",
    "tags",
    "today-view",
    "catalog",
    "unchanged",
  ]);
  expect(oracleRules(data).witnesses).toHaveLength(18);
  expect(data.normalize).toEqual([]);
  expect(taskVersionSource(viewRow, view)).toBeUndefined();
});

it("refuses a Today witness borrowed for the empty group, another view or the Catalog", () => {
  const wrong = {
    ...view,
    input: {
      kind: "request",
      method: "GET",
      segments: ["profiles", "work", "views", "scheduled"],
    },
  };
  const emptyGroup = decodeScenario({
    ...data,
    differences: [{ ...scheduled, path: "/body/groups/1/tasks/0/version" }],
  }).differences?.[0];
  expect(emptyGroup && witnessSpecProblem(view, emptyGroup)).toMatch(/outside/);
  expect(witnessSpecProblem(wrong, scheduled) ?? "").toMatch(/outside/);
  expect(witnessSpecProblem(catalog, scheduled) ?? "").toMatch(/outside/);
});

function viewResult(
  rewrite: boolean,
  second: number,
  status = 200,
): ScenarioResult {
  const task = (version: number) =>
    rewrite ? { version } : { entity_version: 1, row_version: version };
  return {
    kind: "passed",
    scenarioId: data.id,
    normalize: [],
    steps: [
      {
        id: view.id,
        surface: "http",
        observed: {
          status,
          body: {
            groups: [
              { tasks: [task(1)] },
              { tasks: [] },
              { tasks: [task(second)] },
            ],
          },
        },
      },
    ],
  };
}
it("checks the Version of the Scheduled today Task at its own pointer and status", () => {
  expect(
    witnessHasEvidence(scheduled, viewResult(false, 1), viewResult(true, 1)),
  ).toBe(true);
  expect(
    witnessHasEvidence(scheduled, viewResult(false, 1), viewResult(true, 2)),
  ).toBe(false);
  expect(
    witnessHasEvidence(
      scheduled,
      viewResult(false, 1),
      viewResult(true, 1, 409),
    ),
  ).toBe(false);
});

async function checkLength(body: unknown) {
  return runScenario(
    {
      id: "exact-array",
      normalize: [],
      steps: [
        {
          id: "members",
          surface: "http",
          input: { body },
          expect: [{ path: "/body", arrayLength: 1 }],
        },
      ],
    },
    {
      withSession: async (use) => use({}),
      drivers: { http: async ({ input }) => input },
    },
  );
}
it("checks exact array cardinality even when both builds return the same duplicate", async () => {
  expect((await checkLength(["task"])).kind).toBe("passed");
  for (const body of [["task", "task"], [], "x", { length: 1 }, null]) {
    const result = await checkLength(body);
    expect(result.kind === "failed" && result.failure).toEqual({
      kind: "assertion",
      step: "members",
      differences: [
        {
          path: "/body",
          expected: { arrayLength: 1 },
          actual: { kind: "value", value: body },
        },
      ],
    });
  }
});

const sequence = unchanged.bindings?.find(
  (binding) => binding.format === "decimal",
);
if (!sequence) throw new Error("Missing conditional Catalog sequence binding");
const item = sequence;
function conversion(
  source: ScenarioStep,
  dest: ScenarioStep,
  path: string,
  inputPath: string,
) {
  return decodeScenario({
    id: "conditional-catalog",
    normalize: [],
    steps: [
      { surface: source.surface, input: source.input, id: "read", expect: [] },
      {
        surface: dest.surface,
        id: "repeat",
        input: {
          ...(typeof dest.input === "object" && dest.input),
          query:
            inputPath === "/query/known_day"
              ? { known_day: null }
              : { known_seq: null },
        },
        expect: [],
        bindings: [{ ...item, step: "read", path, inputPath }],
      },
    ],
  });
}
it.each([
  ["other source", view, catalog, item.path, item.inputPath],
  ["other target", catalog, view, item.path, item.inputPath],
  [
    "wrong source pointer",
    catalog,
    catalog,
    "/body/counts/all",
    item.inputPath,
  ],
  ["wrong target parameter", catalog, catalog, item.path, "/query/known_day"],
] as const)(
  "refuses conditional decimal conversion with %s",
  (_description, from, to, path, dest) => {
    expect(() =>
      taskBindings(conversion(from, to, path, dest), "rewrite"),
    ).toThrow(/Catalog position sequence/);
  },
);
it("puts a safe numeric Catalog position on the wire as decimal text, including zero", async () => {
  const scenario = conversion(catalog, catalog, item.path, item.inputPath);
  for (const seq of [9, 0, 1.5, -1, Number.MAX_SAFE_INTEGER + 1, "9", null]) {
    const requests: string[] = [];
    const result = await runScenario(scenario, {
      withSession: async (use) => use({}),
      drivers: {
        http: async ({ input }) => {
          if (requests.length === 0) {
            requests.push("first");
            return { body: { position: { seq } } };
          }
          // Only the sequence participates in this fixture's conditional query.
          const request = readHttpInput(input);
          if (request.kind !== "request")
            throw new Error("Expected an HTTP request");
          requests.push(request.path);
          return { body: { position: { seq } } };
        },
      },
    });
    if (seq === 0 || seq === 9) {
      expect(result.kind).toBe("passed");
      expect(requests[1]).toBe(`/profiles/work/catalog?known_seq=${seq}`);
    } else {
      expect(result.kind === "failed" && result.failure.kind).toBe("binding");
      expect(requests).toEqual(["first"]);
    }
  }
});
