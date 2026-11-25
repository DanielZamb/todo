import { createHash } from "node:crypto";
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
const upgradeV9 = await loadScenario(
  new URL("../scenarios/http-m63-catalog-stamp-upgrade.json", import.meta.url),
);
const upgradeV10 = await loadScenario(
  new URL("../scenarios/http-m66-catalog-stamp-upgrade.json", import.meta.url),
);
const catalog = ordinary.steps.find((step) => step.id === "catalog");
const repeat = ordinary.steps.find((step) => step.id === "unchanged");
if (!catalog || !repeat) throw new Error("Missing conditional Catalog steps");
const source = catalog;
const v7 = "173f94c6b17886fcf7755bf94ba804375d6eeddb7dea97d5eb0d1a8609b0bb2f";
const v8 = "cf9749bd948f0791996bd399aa2714b5b14b194fb3d38eb1ad846b186a0396db";
const v9 = "326cb13bf61bc7e97f5e678f4353a41d3398c21b7803cf507392a058c1c99704";
const v10 = "fd86dd03c0ab562d339df5adedcca2b8f97d69d1339355984d588b427b705517";
const stampPath = "/body/stamp";
const work = {
  id: "work",
  name: "work",
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
};

function stampFor(version: number, profiles = [work]) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        version,
        profiles.map((p) => [p.id, p.name, p.created_at, p.updated_at]),
      ]),
    )
    .digest("hex");
}

function catalogBuild(
  schemaVersion: number,
  requests: URLSearchParams[],
  stamp = stampFor(schemaVersion),
) {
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
        body: unchanged ? body : { ...body, tasks: [{}], profiles: [work] },
      };
    },
  };
  return {
    identity: { kind: "fixture" as const, source: "conditional Catalog" },
    drivers,
    withSession: <A>(use: (session: object) => Promise<A>) =>
      use({ storeUserVersion: schemaVersion }),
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
  for (const version of [7, 8, 9, 10, 23]) {
    const left: URLSearchParams[] = [];
    const right: URLSearchParams[] = [];
    const result = await runOracle(focused, {
      candidate: catalogBuild(7, left),
      rewrite: catalogBuild(version, right),
    });
    expect(result.kind).toBe("matched");
    expect(left[1]?.get("known_stamp")).toBe(v7);
    expect(right[1]?.get("known_stamp")).toBe(stampFor(version));
    expect(
      result.differences.map(({ step, path, kind }) => [step, path, kind]),
    ).toEqual(
      version === 7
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
      candidate: catalogBuild(7, [], candidate),
      rewrite: catalogBuild(8, [], rewrite),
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
  expect(registeredCapture(ordinary.id, source, "/body/day")).toBeUndefined();
});

it("checks future Catalog captures against the serving Store and Profile tuples in response order", () => {
  const profiles = [work, { ...work, id: "home", name: "Home" }];
  const record = { status: 200, body: { unchanged: false, profiles } };
  const future = { ...source, id: "first-full" };
  const check = (session: unknown, observed = record) =>
    registeredCapture("future-catalog", future, stampPath, "rewrite", {
      input: future.input,
      session,
      observed,
    });
  const stamp = stampFor(10, profiles);
  expect(check({ storeUserVersion: 10 })?.(stamp)).toBe(true);
  for (const invalid of [
    {},
    { storeUserVersion: "10" },
    { storeUserVersion: 10.5 },
    { storeUserVersion: 9 },
  ])
    expect(check(invalid)?.(stamp)).toBe(false);
  expect(
    check({ storeUserVersion: 10 })?.(stampFor(10, [...profiles].reverse())),
  ).toBe(false);
  expect(
    check({ storeUserVersion: 10 }, { ...record, status: 403 })?.(stamp),
  ).toBe(false);
  expect(
    check(
      { storeUserVersion: 10 },
      { ...record, body: { ...record.body, unchanged: true } },
    )?.(stamp),
  ).toBe(false);
  const other = {
    ...future,
    input: {
      kind: "request",
      method: "GET",
      segments: ["profiles", "work", "tasks"],
    },
  };
  expect(registeredCapture("future-catalog", other, stampPath)).toBeUndefined();
});

it("requires the v7 tuple to miss on v8 and the returned v8 tuple to hit", async () => {
  const requests: URLSearchParams[] = [];
  const result = await runScenario(upgrade, catalogBuild(8, requests));
  expect(result.kind).toBe("passed");
  expect(requests.map((q) => q.get("known_stamp"))).toEqual([v7, v8]);
  const stale = await runScenario(upgrade, catalogBuild(7, []));
  expect(stale.kind === "failed" && stale.failure.kind).toBe("assertion");
});

it("derives each witness literal from the formula", () => {
  expect([stampFor(7), stampFor(8), stampFor(9), stampFor(10)]).toEqual([
    v7,
    v8,
    v9,
    v10,
  ]);
});

it("requires the v8 tuple to miss on v9 and the returned v9 tuple to hit", async () => {
  const requests: URLSearchParams[] = [];
  const result = await runScenario(upgradeV9, catalogBuild(9, requests));
  expect(result.kind).toBe("passed");
  expect(requests.map((q) => q.get("known_stamp"))).toEqual([v8, v9]);
  for (const version of [7, 8]) {
    const stale = await runScenario(upgradeV9, catalogBuild(version, []));
    expect(stale.kind === "failed" && stale.failure.kind).toBe("assertion");
  }
});

it("requires the v9 tuple to miss on v10 and the returned v10 tuple to hit", async () => {
  const requests: URLSearchParams[] = [];
  const result = await runScenario(upgradeV10, catalogBuild(10, requests));
  expect(result.kind).toBe("passed");
  expect(requests.map((q) => q.get("known_stamp"))).toEqual([v9, v10]);
  for (const version of [7, 8, 9]) {
    const stale = await runScenario(upgradeV10, catalogBuild(version, []));
    expect(stale.kind === "failed" && stale.failure.kind).toBe("assertion");
  }
});
