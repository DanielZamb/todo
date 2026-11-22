import { expect, it } from "@effect/vitest";
import {
  boundaries,
  completeSteps,
  conflictSegments,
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

const conflictRows = { "Prepare launch notes": "P1 Prepare launch notes" };
const stepsOf = (
  segment: { steps: readonly unknown[] } | { cli: readonly string[] },
) =>
  "steps" in segment
    ? (segment.steps as readonly {
        id: string;
        input: { role: string; name: string; text?: string };
      }[])
    : [];

it("seeds the conflict journey with candidate 16's fixture title at Version 1", () => {
  expect(seeds("conflict")).toEqual([
    { role: "conflict", argv: ["add", "Prepare launch notes"] },
  ]);
});

it("runs the stale write as three segments on both builds: retitle, another client's edit through the CLI, then Save", () => {
  for (const side of ["candidate", "rewrite"] as const) {
    const segments = conflictSegments(side, conflictRows);
    expect(segments).toHaveLength(3);
    expect(
      stepsOf(segments[0] as never).map(({ id, input }) => [
        id,
        input.name,
        input.text,
      ]),
    ).toEqual([
      [
        "open-task",
        side === "rewrite"
          ? "Open Prepare launch notes"
          : "P1 Prepare launch notes",
        undefined,
      ],
      ["retitle", "Title", "Prepare launch notes for the pilot group"],
    ]);
    // The other client edits at Version 1 and retitles the Task, so the person's Save is stale.
    expect(segments[1]).toEqual({
      cli: [
        "edit",
        "{id}",
        "--expected-version",
        "1",
        "--title",
        "Prepare release notes",
      ],
    });
    for (const segment of segments)
      if ("steps" in segment)
        expect(scenario(side, segment.steps).steps.length).toBeGreaterThan(0);
  }
});

it("resolves in candidate 15's dialog and in the rewrite's view, both by keeping Your change", () => {
  const ids = (side: "candidate" | "rewrite") =>
    stepsOf(conflictSegments(side, conflictRows)[2] as never).map(
      ({ id, input }) => `${id}:${input.role}:${input.name}`,
    );
  expect(ids("candidate")).toEqual([
    "save-stale:button:Save changes",
    "conflict-dialog:dialog:Resolve task conflict",
    "choose-mine:radio:Your change",
    "save-resolution:button:Save resolution",
    "conflict-closed:dialog:Resolve task conflict",
  ]);
  expect(ids("rewrite")).toEqual([
    "save-stale:button:Save changes",
    "review-conflict:button:Review conflict",
    "conflict-view:heading:Resolve task conflict",
    "choose-mine:radio:Your change",
    "save-resolution:button:Save resolution",
    "conflict-closed:heading:Resolve task conflict",
  ]);
});

it("serves each CLI request of the client once, in order, and waits for a line that is still being written", async () => {
  const { newRequests, withTask, cliDone } = await import(
    "../scripts/electron/candidate/cli-requests.ts"
  );
  const line = (n: number) =>
    JSON.stringify({
      kind: "cli-request",
      n,
      argv: ["edit", "{id}", String(n)],
    });
  const other = JSON.stringify({ kind: "capture", name: "x" });
  const stdout = `${other}\n${line(1)}\n${line(2)}\n${line(3).slice(0, -1)}`;
  expect(newRequests(stdout, new Set()).map((request) => request.n)).toEqual([
    1, 2,
  ]);
  expect(newRequests(stdout, new Set([1])).map((request) => request.n)).toEqual(
    [2],
  );
  expect(
    newRequests(`${stdout}}\n`, new Set([1, 2])).map((request) => request.n),
  ).toEqual([3]);
  expect(withTask(["edit", "{id}", "--title", "{id}x"], "abc")).toEqual([
    "edit",
    "abc",
    "--title",
    "{id}x",
  ]);
  expect(cliDone(4)).toBe("cli-done 4");
});
