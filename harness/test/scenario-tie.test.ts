import { readdirSync, readFileSync } from "node:fs";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { oneSided } from "../src/position-scenarios.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";
import { tieDifferences } from "../src/scenario-runner.ts";
import {
  splitClockTies,
  tieToleranceMs,
  withinTieTolerance,
} from "../src/scenario-tie.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
const PATH = "/body/updated_at";
const FROM = "/body/attachments/1/added_at";
const ADDED = "2026-11-22T12:00:00.500Z";
const at = (ms: number) => new Date(Date.parse(ADDED) + ms).toISOString();

/** The step of a Scenario with one tie, and what a build's reply shows for it. */
const stepOf = (id = "upload-image", path = PATH, from = FROM) =>
  ({
    id,
    surface: "http",
    input: { kind: "request" },
    expect: [],
    equalsCapture: [{ path: pointer(path), from: pointer(from) }],
  }) as unknown as ScenarioStep;
const reply = (updated: unknown, added: unknown = ADDED) => ({
  body: {
    updated_at: updated,
    attachments: [{ added_at: ADDED }, { added_at: added }],
  },
});
type Role = "candidate" | "rewrite" | undefined;
const ties = (
  scenario: string,
  updated: unknown,
  role: Role,
  step = stepOf(),
  observed: unknown = reply(updated),
) => tieDifferences(scenario, step, observed as never, role);
const SCENARIOS = ["cli-m63-transfer", "http-m63-transfer", "cli-rm-force"];

it("names three ties and bounds each build separately: the candidate by 1 ms, the rewrite and an unnamed build by none", () => {
  for (const scenario of SCENARIOS) {
    expect(
      tieToleranceMs(scenario, "upload-image", PATH, FROM, "candidate"),
    ).toBe(1);
    expect(
      tieToleranceMs(scenario, "upload-image", PATH, FROM, "rewrite"),
    ).toBe(0);
    expect(
      tieToleranceMs(scenario, "upload-image", PATH, FROM, undefined),
    ).toBe(0);
  }
  // Nothing else: another Scenario, step, path or source, and the sibling link tie.
  for (const [scenario, step, path, from] of [
    ["cli-m63-bulk", "upload-image", PATH, FROM],
    ["http-m65-lookup", "upload-image", PATH, FROM],
    ["http-m63-transfer", "attach-reference", PATH, FROM],
    ["http-m63-transfer", "upload-image", "/body/created_at", FROM],
    [
      "http-m63-transfer",
      "upload-image",
      "/body/updated_at",
      "/body/attachments/0/added_at",
    ],
    [
      "http-m63-transfer",
      "upload-image",
      "/body/updated_at",
      "/body/created_at",
    ],
    [
      "cli-m63-transfer",
      "attach-reference",
      "/body/updated_at",
      "/body/attachments/0/added_at",
    ],
    ["", "", "", ""],
  ] as const)
    for (const role of ["candidate", "rewrite", undefined] as const)
      expect(tieToleranceMs(scenario, step, path, from, role)).toBe(0);
});

it("accepts, for the candidate, a tied instant 0 or 1 ms after its source and nothing else", () => {
  for (const scenario of SCENARIOS) {
    for (const ms of [0, 1])
      expect(ties(scenario, at(ms), "candidate")).toEqual([]);
    for (const ms of [2, 3, 1000, -1, -2]) {
      const found = ties(scenario, at(ms), "candidate");
      expect(found).toEqual([
        {
          path: PATH,
          expected: ADDED,
          actual: { kind: "value", value: at(ms) },
        },
      ]);
    }
  }
  // 1 ms across the second and the day; 2 ms across it is not accepted.
  const last = "2026-11-22T23:59:59.999Z";
  const across = (updated: string) => ({
    body: { updated_at: updated, attachments: [{}, { added_at: last }] },
  });
  expect(
    ties(
      "http-m63-transfer",
      "",
      "candidate",
      stepOf(),
      across("2026-11-23T00:00:00.000Z"),
    ),
  ).toEqual([]);
  expect(
    ties(
      "http-m63-transfer",
      "",
      "candidate",
      stepOf(),
      across("2026-11-23T00:00:00.001Z"),
    ),
  ).toHaveLength(1);
});

it("states the tolerance itself: 0 and 1 ms for the candidate, no more and none before, and none for the rewrite", () => {
  for (const scenario of SCENARIOS) {
    const accepts = (role: Role, ms: number) =>
      withinTieTolerance(
        scenario,
        "upload-image",
        PATH,
        FROM,
        role,
        at(ms),
        ADDED,
      );
    expect([-1, 0, 1, 2].map((ms) => accepts("candidate", ms))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    for (const role of ["rewrite", undefined] as const)
      expect([-1, 0, 1, 2].map((ms) => accepts(role, ms))).toEqual([
        false,
        false,
        false,
        false,
      ]);
  }
});

it("keeps the rewrite, and a run that names no build, exact", () => {
  for (const scenario of SCENARIOS)
    for (const role of ["rewrite", undefined] as const) {
      expect(ties(scenario, at(0), role)).toEqual([]);
      for (const ms of [1, 2, -1])
        expect(ties(scenario, at(ms), role)).toEqual([
          {
            path: PATH,
            expected: ADDED,
            actual: { kind: "value", value: at(ms) },
          },
        ]);
    }
});

it("accepts only two instants with milliseconds in UTC that exist", () => {
  const bad: [string, unknown, unknown][] = [
    ["no milliseconds", "2026-11-22T12:00:01Z", "2026-11-22T12:00:00Z"],
    [
      "an offset",
      "2026-11-22T12:00:00.501+00:00",
      "2026-11-22T12:00:00.500+00:00",
    ],
    ["lower case", "2026-11-22t12:00:00.501z", "2026-11-22t12:00:00.500z"],
    [
      "a date that does not exist",
      "2026-02-30T00:00:00.001Z",
      "2026-02-30T00:00:00.000Z",
    ],
    [
      "an expanded year",
      "+020000-01-01T00:00:00.001Z",
      "+020000-01-01T00:00:00.000Z",
    ],
    [
      "an hour that rolls the day",
      "2026-11-22T24:00:00.001Z",
      "2026-11-22T24:00:00.000Z",
    ],
    ["a number", 1, 0],
    ["null", null, null],
    ["a boolean", true, true],
    ["microseconds", "2026-11-22T12:00:00.5011Z", "2026-11-22T12:00:00.5001Z"],
  ];
  for (const [name, updated, added] of bad) {
    expect(
      withinTieTolerance(
        "http-m63-transfer",
        "upload-image",
        PATH,
        FROM,
        "candidate",
        updated,
        added,
      ),
      name,
    ).toBe(false);
  }
});

it("returns a binding failure when the source is missing or not a scalar, and compares the other ties exactly", () => {
  expect(
    ties("http-m63-transfer", at(1), "candidate", stepOf(), {
      body: { updated_at: at(1), attachments: [{ added_at: ADDED }] },
    }),
  ).toEqual({
    kind: "binding",
    step: "upload-image",
    fromStep: "upload-image",
    path: FROM,
  });
  expect(
    ties("http-m63-transfer", at(1), "candidate", stepOf(), {
      body: { updated_at: at(1), attachments: [{}, { added_at: { x: 1 } }] },
    }),
  ).toEqual({
    kind: "binding",
    step: "upload-image",
    fromStep: "upload-image",
    path: FROM,
  });
  // A tie no bound names: 1 ms is a difference for either build.
  for (const [scenario, step, path, from] of [
    ["http-m63-transfer", "attach-reference", PATH, FROM],
    ["http-m63-transfer", "upload-image", PATH, "/body/attachments/0/added_at"],
    ["http-m63-transfer", "upload-image", "/body/created_at", FROM],
    ["http-m65-lookup", "upload-image", PATH, FROM],
  ] as const)
    for (const role of ["candidate", "rewrite"] as const) {
      const observed = {
        body: {
          updated_at: at(1),
          created_at: at(1),
          attachments: [{ added_at: ADDED }, { added_at: ADDED }],
        },
      };
      expect(
        ties(scenario, at(1), role, stepOf(step, path, from), observed),
      ).toHaveLength(1);
    }
});

it("names exactly the tie that each of the three Scenarios states, once", async () => {
  for (const name of SCENARIOS) {
    const scenario = await loadScenario(
      new URL(`../scenarios/${name}.json`, import.meta.url),
    );
    const bounded: string[] = [];
    for (const step of scenario.steps)
      for (const { path, from } of step.equalsCapture ?? [])
        if (tieToleranceMs(scenario.id, step.id, path, from, "candidate") > 0)
          bounded.push(`${step.id} ${path} ${from}`);
    expect(bounded).toEqual([`upload-image ${PATH} ${FROM}`]);
    // That step captures its source, and no rewrite tie is bounded.
    const upload = scenario.steps.find(({ id }) => id === "upload-image");
    expect(upload?.capture).toContain(FROM);
    for (const step of scenario.steps)
      for (const { path, from } of step.equalsCapture ?? [])
        expect(
          tieToleranceMs(scenario.id, step.id, path, from, "rewrite"),
        ).toBe(0);
  }
});

/** Every tie of every Scenario file, with the request of its step: the guard that the registry names each image-upload tie. */
const scenarioDirectory = new URL("../scenarios/", import.meta.url);
type RawStep = {
  id: string;
  input?: { segments?: string[]; method?: string };
  equalsCapture?: { path: string; from: string }[];
};
const rawTies = readdirSync(scenarioDirectory)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .flatMap((name) => {
    const id = name.slice(0, -".json".length);
    const document = JSON.parse(
      readFileSync(new URL(name, scenarioDirectory), "utf8"),
    ) as { steps: RawStep[] };
    return document.steps.flatMap((step) =>
      (step.equalsCapture ?? []).map(({ path, from }) => ({
        scenario: id,
        step: step.id,
        path,
        from,
        // An image upload posts to `.../attachments/upload`; a reference attach posts to `.../attachments`.
        upload:
          step.input?.method === "POST" &&
          step.input.segments?.at(-2) === "attachments" &&
          step.input.segments.at(-1) === "upload",
      })),
    );
  });
const uploadTie = (tie: (typeof rawTies)[number]) =>
  tie.upload &&
  tie.path === "/body/updated_at" &&
  /^\/body\/attachments\/\d+\/added_at$/u.test(tie.from);
const key = (tie: {
  scenario: string;
  step: string;
  path: string;
  from: string;
}) => `${tie.scenario} ${tie.step} ${tie.path} ${tie.from}`;

it("names the image-upload tie of every two-sided Scenario that states it, and no other", () => {
  const found = rawTies
    .filter((tie) => uploadTie(tie) && !oneSided.has(tie.scenario))
    .map(key)
    .sort();
  const registered = splitClockTies.map(key).sort();
  expect(found).toEqual([
    `cli-m63-transfer upload-image ${PATH} ${FROM}`,
    `cli-rm-force upload-image ${PATH} ${FROM}`,
    `http-m63-transfer upload-image ${PATH} ${FROM}`,
  ]);
  // The registry holds exactly those, so a Scenario that states the tie and is not named fails here, and so does a key no Scenario states.
  expect(registered).toEqual(found);
});

it("exempts one Scenario with the image-upload tie, the rewrite-only Purge contract, and no two-sided one", () => {
  const exempt = rawTies
    .filter((tie) => uploadTie(tie) && oneSided.has(tie.scenario))
    .map(key);
  expect(exempt).toEqual([
    `http-m63-purge-contract image-upload ${PATH} ${FROM}`,
  ]);
  expect(oneSided.get("http-m63-purge-contract")).toContain("rewrite alone");
  // Its bound is none for either build, because it is not named.
  for (const role of ["candidate", "rewrite", undefined] as const)
    expect(
      tieToleranceMs(
        "http-m63-purge-contract",
        "image-upload",
        PATH,
        FROM,
        role,
      ),
    ).toBe(0);
});

it("keeps every reference attach and every other tie exact by rule, not by name", () => {
  const references = rawTies.filter(
    (tie) =>
      tie.path === "/body/updated_at" &&
      tie.from.endsWith("/added_at") &&
      !tie.upload,
  );
  // The reference attaches of the four Scenarios that state them: one clock read stamps both instants.
  expect(references.map(key).sort()).toEqual([
    `cli-m63-transfer attach-att ${PATH} /body/attachments/0/added_at`,
    `cli-m63-transfer attach-reference ${PATH} /body/attachments/0/added_at`,
    `cli-rm-force attach-reference ${PATH} /body/attachments/0/added_at`,
    `http-m61-attachments attach-link ${PATH} /body/attachments/0/added_at`,
    `http-m61-attachments attach-second-uri ${PATH} /body/attachments/1/added_at`,
    `http-m63-purge-contract reference-attach ${PATH} /body/attachments/0/added_at`,
    `http-m63-transfer attach-reference ${PATH} /body/attachments/0/added_at`,
  ]);
  for (const tie of rawTies.filter((each) => !uploadTie(each)))
    for (const role of ["candidate", "rewrite", undefined] as const)
      expect(
        tieToleranceMs(tie.scenario, tie.step, tie.path, tie.from, role),
      ).toBe(0);
});
