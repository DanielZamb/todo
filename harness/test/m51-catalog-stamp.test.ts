import { expect, it } from "@effect/vitest";
import { readHttpInput } from "../src/http/request.ts";
import { loadScenario, runOracle, runScenario } from "../src/index.ts";
import { registeredCapture } from "../src/oracle-volatility.ts";
import type { ScenarioRunOptions } from "../src/scenario-runner.ts";

const ordinary = await loadScenario(
  new URL("../scenarios/http-m51-catalog-views-ordinary.json", import.meta.url),
);
const upgrade = await loadScenario(
  new URL("../scenarios/http-m54-catalog-stamp-upgrade.json", import.meta.url),
);
const catalog = ordinary.steps.find((step) => step.id === "catalog");
const repeat = ordinary.steps.find((step) => step.id === "unchanged");
if (!catalog || !repeat) throw new Error("Missing conditional Catalog steps");
const source = catalog;
const v7 = "173f94c6b17886fcf7755bf94ba804375d6eeddb7dea97d5eb0d1a8609b0bb2f";
const v8 = "cf9749bd948f0791996bd399aa2714b5b14b194fb3d38eb1ad846b186a0396db";
const stampPath = "/body/stamp";

function catalogBuild(stamp: string, requests: URLSearchParams[]) {
  const drivers: ScenarioRunOptions<object>["drivers"] = {
    http: async ({ input }) => {
      const request = readHttpInput(input);
      if (request.kind !== "request") throw new Error("Expected a Catalog GET");
      const query = new URL(request.path, "http://localhost").searchParams;
      requests.push(query);
      const unchanged = query.get("known_stamp") === stamp;
      const body = {
        position: { generation: "initial", seq: 9 },
        day: "2026-06-01",
        stamp,
        unchanged,
      };
      return {
        status: 200,
        contentType: "application/json",
        body: unchanged ? body : { ...body, tasks: [{}] },
      };
    },
  };
  return {
    identity: { kind: "fixture" as const, source: "conditional Catalog" },
    drivers,
    withSession: <A>(use: (session: object) => Promise<A>) => use({}),
  };
}

const focused = {
  ...ordinary,
  differences: [],
  steps: [
    {
      ...source,
      expect: source.expect.filter(({ path }) =>
        ["/status", "/body/unchanged", "/body/day"].includes(path),
      ),
    },
    repeat,
  ],
};

it("captures the first Catalog stamp and round-trips each build's own tuple", async () => {
  for (const rewritten of [v7, v8]) {
    const left: URLSearchParams[] = [];
    const right: URLSearchParams[] = [];
    const result = await runOracle(focused, {
      candidate: catalogBuild(v7, left),
      rewrite: catalogBuild(rewritten, right),
    });
    expect(result.kind).toBe("matched");
    expect(left[1]?.get("known_stamp")).toBe(v7);
    expect(right[1]?.get("known_stamp")).toBe(rewritten);
    expect(
      result.differences.map(({ step, path, kind }) => [step, path, kind]),
    ).toEqual(
      rewritten === v7
        ? []
        : [
            ["catalog", stampPath, "capture"],
            ["unchanged", stampPath, "binding"],
          ],
    );
  }
});

it("rejects a v8 stamp on candidate 15 and an unobserved digest on the rewrite", async () => {
  for (const [candidate, rewrite] of [
    [v8, v8],
    [v7, "0".repeat(64)],
  ] as const) {
    const result = await runOracle(focused, {
      candidate: catalogBuild(candidate, []),
      rewrite: catalogBuild(rewrite, []),
    });
    expect(result.kind).toBe("incomplete");
  }
});

it("refuses the stamp capture at a different cut, route, branch or response leaf", () => {
  for (const step of [
    { ...source, id: "unchanged" },
    { ...source, input: repeat.input },
    {
      ...source,
      input: { kind: "request", method: "GET", path: "/profiles/work/catalog" },
    },
    {
      ...source,
      expect: source.expect.filter(({ path }) => path !== "/status"),
    },
    {
      ...source,
      expect: source.expect.filter(({ path }) => path !== "/body/unchanged"),
    },
  ])
    expect(registeredCapture(ordinary.id, step, stampPath)).toBeUndefined();
  expect(registeredCapture("other", source, stampPath)).toBeUndefined();
  expect(registeredCapture(ordinary.id, source, "/body/day")).toBeUndefined();
});

it("requires the v7 tuple to miss on v8 and the returned v8 tuple to hit", async () => {
  const requests: URLSearchParams[] = [];
  const result = await runScenario(upgrade, catalogBuild(v8, requests));
  expect(result.kind).toBe("passed");
  expect(requests.map((q) => q.get("known_stamp"))).toEqual([v7, v8]);
  const stale = await runScenario(upgrade, catalogBuild(v7, []));
  expect(stale.kind === "failed" && stale.failure.kind).toBe("assertion");
});
