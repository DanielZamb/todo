import { expect, it } from "@effect/vitest";
import {
  boundaries,
  completeSteps,
  journeys,
  rowName,
  seeds,
  seriesSteps,
  signIn,
} from "../scripts/electron/candidate/journeys.ts";
import { decodeScenario } from "../src/index.ts";

const rows = { "Parity save": "P3 Parity save Dec 7" };
const scenario = (side: "candidate" | "rewrite", steps: readonly unknown[]) =>
  decodeScenario({
    id: "j",
    boundary: boundaries[side],
    normalize: [],
    steps,
  } as never);

it("decodes every Series journey for both builds as Driver steps", () => {
  for (const side of ["candidate", "rewrite"] as const)
    for (const journey of [
      "series-create",
      "series-save",
      "series-skip",
    ] as const)
      expect(
        scenario(side, seriesSteps(side, journey, rows)).steps.length,
      ).toBeGreaterThanOrEqual(4);
  expect(scenario("rewrite", signIn).steps).toHaveLength(3);
  expect(
    scenario("rewrite", completeSteps({}, "rewrite") ?? []).steps,
  ).toHaveLength(11);
});

it("names a row by its own label on the rewrite and by its resolved content on candidate 15", () => {
  expect(rowName("rewrite", "Parity save", rows)).toBe("Open Parity save");
  expect(rowName("candidate", "Parity save", rows)).toBe(
    "P3 Parity save Dec 7",
  );
});

it("toggles a weekday as a checkbox on candidate 15 and as a button on the rewrite: one step list each", () => {
  const toggle = (side: "candidate" | "rewrite") => {
    const found = seriesSteps(side, "series-save", rows).find(
      (step) => step.id === "toggle-tuesday",
    );
    expect(found).toBeDefined();
    const input = found?.input as { role: string } | undefined;
    return input?.role;
  };
  expect(toggle("candidate")).toBe("checkbox");
  expect(toggle("rewrite")).toBe("button");
});

it("seeds Series Tasks through the public CLI: add, then attach the rule on the ordinary edit", () => {
  expect(seeds("series-create").map((seed) => seed.argv[0])).toEqual(["add"]);
  const save = seeds("series-save");
  expect(save.map((seed) => seed.argv[0])).toEqual(["add", "edit"]);
  expect(save[1]?.argv).toContain("{id}");
  expect(save[1]?.argv.join(" ")).toContain("FREQ=WEEKLY;BYDAY=MO,WE,FR");
});

it("lists every journey and seeds each", () => {
  for (const journey of journeys)
    expect(seeds(journey).length).toBeGreaterThan(0);
});
