import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { matchesCatalogStamp } from "../src/oracle-catalog.ts";
import {
  commandFor,
  type RunContext,
  runnerKinds,
  runners,
} from "../src/position-runners.ts";
import { listPositionScenarios } from "../src/position-scenarios.ts";

const repo = fileURLToPath(new URL("../..", import.meta.url)).replace(
  /\/$/u,
  "",
);

const context: RunContext = {
  repo: "/repo",
  candidate: "/builds/c15",
  rewrite: "/builds/rw",
  receipt: "/builds/rw/receipt.json",
  source: "1111111111111111111111111111111111111111",
  contract: "c1905f20",
};

type ScenarioJson = {
  readonly id: string;
  readonly steps: readonly {
    readonly id: string;
    readonly input?: { readonly bearer?: string };
    readonly expect?: readonly {
      readonly path: string;
      readonly value?: unknown;
    }[];
  }[];
};

function readScenarioJson(id: string): ScenarioJson {
  return JSON.parse(
    readFileSync(join(repo, `harness/scenarios/${id}.json`), "utf8"),
  ) as ScenarioJson;
}

it("wires all 24 position Scenarios with no remaining none runners", () => {
  const listed = listPositionScenarios().map(({ scenario }) => scenario);
  expect(listed).toHaveLength(24);
  for (const id of listed) {
    const runner = runners.get(id);
    expect(runner, id).toBeDefined();
    expect(runner?.kind, id).not.toBe("none");
  }
  expect(runners.get("http-m51-catalog-views-ordinary")).toEqual({
    kind: "seeded-oracle",
  });
  expect(runners.get("http-m55-dependencies")).toEqual({
    kind: "seeded-oracle",
  });
  expect(runnerKinds).toContain("seeded-oracle");
});

it("builds exact command lines and result file names for seeded-oracle Scenarios", () => {
  for (const scenario of [
    "http-m51-catalog-views-ordinary",
    "http-m55-dependencies",
  ]) {
    expect(
      commandFor("seeded-oracle", scenario, context, `/batch/${scenario}`),
    ).toEqual({
      unit: scenario,
      scenarios: [scenario],
      kind: "seeded-oracle",
      argv: [
        "bun",
        "/repo/harness/scripts/m51-m55-seeded-oracle.ts",
        "/builds/c15",
        "/builds/rw",
        "/builds/rw/receipt.json",
        `/repo/harness/scenarios/${scenario}.json`,
        `/batch/${scenario}`,
      ],
      evidence: `/batch/${scenario}`,
      resultFiles: [`${scenario}.json`],
    });
  }
  expect(
    existsSync(join(repo, "harness/scripts/m51-m55-seeded-oracle.ts")),
  ).toBe(true);
});

it("aligns http-m51 seed identities, pre-seed timestamps, seq 9 boundary, and v7/v10 catalog stamps", () => {
  const m51 = readScenarioJson("http-m51-catalog-views-ordinary");
  const bearers = new Set(
    m51.steps
      .map((s) => s.input?.bearer)
      .filter((b): b is string => b !== undefined),
  );
  expect([...bearers].sort()).toEqual(["ordinary-read", "ordinary-writer"]);
  const createOverlap = m51.steps.find((s) => s.id === "create-overlap");
  expect(
    createOverlap?.expect?.find(
      (e) => e.path === "/body/operation_position/seq",
    )?.value,
  ).toBe(9);
  const workProfile = {
    id: "work",
    name: "work",
    created_at: "2026-06-01T00:00:00Z",
    updated_at: "2026-06-01T00:00:00Z",
  };
  const tuple = [
    workProfile.id,
    workProfile.name,
    workProfile.created_at,
    workProfile.updated_at,
  ];
  const v7Stamp = createHash("sha256")
    .update(JSON.stringify([7, [tuple]]))
    .digest("hex");
  const v10Stamp = createHash("sha256")
    .update(JSON.stringify([10, [tuple]]))
    .digest("hex");
  const observed = {
    status: 200,
    body: { unchanged: false, profiles: [workProfile] },
  };
  expect(
    matchesCatalogStamp(v7Stamp, {
      session: { storeUserVersion: 7 },
      observed,
    }),
  ).toBe(true);
  expect(
    matchesCatalogStamp(v10Stamp, {
      session: { storeUserVersion: 10 },
      observed,
    }),
  ).toBe(true);
});

it("aligns http-m55 seed task UUIDs, baseline timestamp, bearers, and seq 13 boundary", () => {
  const m55 = readScenarioJson("http-m55-dependencies");
  const bearers = new Set(
    m55.steps
      .map((s) => s.input?.bearer)
      .filter((b): b is string => b !== undefined),
  );
  expect([...bearers].sort()).toEqual([
    "m55-owner",
    "m55-reader",
    "m55-writer",
  ]);
  const added = m55.steps.find((s) => s.id === "added");
  expect(
    added?.expect?.find((e) => e.path === "/body/operation_position/seq")
      ?.value,
  ).toBe(13);
  const jsonText = JSON.stringify(m55);
  for (const id of [
    "10000000-0000-4000-8000-000000000001",
    "20000000-0000-4000-8000-000000000002",
    "30000000-0000-4000-8000-000000000003",
    "40000000-0000-4000-8000-000000000004",
    "50000000-0000-4000-8000-000000000005",
    "2026-11-20T12:00:00.000Z",
  ])
    expect(jsonText).toContain(id);
});

it("preserves ADR-0010, Offer 8 CLI contract, initPassphrase, and prepareStore passthrough in source", () => {
  const oracleSource = readFileSync(
    join(repo, "harness/scripts/m51-m55-seeded-oracle.ts"),
    "utf8",
  );
  const sessionSource = readFileSync(
    join(repo, "harness/src/rewrite/session.ts"),
    "utf8",
  );
  const candidate15Source = readFileSync(
    join(repo, "harness/src/candidate15.ts"),
    "utf8",
  );
  expect(oracleSource).not.toContain("@todo/");
  expect(oracleSource).toContain("PRAGMA user_version = 7;");
  expect(oracleSource).toContain("PRAGMA user_version = 10;");
  expect(oracleSource).toContain("PRAGMA application_id = 1414480975;");
  expect(oracleSource).toContain("0o600");
  expect(oracleSource).toContain("TODO_M55_DEPENDENCIES_SEED");
  expect(oracleSource).toContain("m55-dependencies-seed");
  expect(oracleSource).toContain("60000000-0000-4000-8000-000000000006");
  expect(oracleSource).toContain("--passphrase-stdin");
  expect(oracleSource).toContain("initPassphrase: false");
  expect(sessionSource).toContain("initPassphrase");
  expect(sessionSource).toContain('join(root, "todo-server")');
  expect(candidate15Source).toContain("prepareStore?: Candidate15StorePrep");
});
