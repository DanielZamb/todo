import { realpathSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { derivePlanning } from "../src/m56-planning.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";
import { withScratch } from "../src/scratch.ts";

const scenario = await loadScenario(
  new URL("../scenarios/cli-m56-review-export-obsidian.json", import.meta.url),
);
const id = scenario.id;
function step(name: string) {
  const found = scenario.steps.find((entry) => entry.id === name);
  if (!found) throw new Error(name);
  return found;
}
type Context = NonNullable<Parameters<typeof registeredCapture>[4]>;
const clock = "/output/value/generated_at";
const task = "/output/value/task";
const stamp = (role: string) => `/m56/files/${role}/after/parts/lastSynced`;
const normal = (name: string, path: string, other: ScenarioStep = step(name)) =>
  registeredNormalization(other, path, id);
const capture = (
  name: string,
  path: string,
  other: ScenarioStep = step(name),
) => registeredCapture(id, other, path);
const jsonSteps = scenario.steps.filter(
  (entry) => (entry.input as { output: string }).output === "json",
);

it("normalizes the receipt clock only at JSON steps, and as an RFC 3339 instant", () => {
  expect(jsonSteps).toHaveLength(37);
  for (const entry of scenario.steps) {
    const accepted = normal(entry.id, clock);
    if (jsonSteps.includes(entry)) {
      expect(accepted?.accepts("2024-02-29T01:02:03.456Z")).toBe(true);
      expect(accepted?.accepts("2025-02-29T01:02:03Z")).toBe(false);
      expect(accepted?.accepts("yesterday")).toBe(false);
    } else expect(accepted).toBeUndefined();
  }
  for (const path of [
    `${task}/updated_at`,
    `${task}/id`,
    "/output/value/filters/review",
  ])
    expect(normal("add-late", path)).toBeUndefined();
});

it("normalizes the two reused-nowhere note stamps and the confirming write's update time, each at its own step", () => {
  expect(
    normal("obsidian-dependent", stamp("defaultNote"))?.accepts(
      "2026-01-01T00:00:00.000Z",
    ),
  ).toBe(true);
  expect(
    normal("obsidian-existing-again", stamp("existingNote"))?.accepts(
      "2026-01-01T00:00:00Z",
    ),
  ).toBe(true);
  expect(
    normal("version-two-confirm", `${task}/updated_at`)?.accepts(
      "2026-01-01T00:00:00Z",
    ),
  ).toBe(true);
  expect(normal("obsidian-dependent", stamp("existingNote"))).toBeUndefined();
  expect(
    normal("obsidian-existing-again", stamp("defaultNote")),
  ).toBeUndefined();
  // These stamps and times are captured, not normalized, because a later step shows them.
  expect(normal("obsidian-empty", stamp("defaultNote"))).toBeUndefined();
  expect(
    normal("obsidian-existing-first", stamp("existingNote")),
  ).toBeUndefined();
  expect(normal("version-two-edit", `${task}/updated_at`)).toBeUndefined();
});

it("refuses a step that is not exactly its plan", () => {
  const base = step("add-late");
  const input = base.input as { argv: (string | null)[]; output: string };
  const changes: ScenarioStep[] = [
    { ...base, input: { ...input, argv: [...input.argv, "--energy", "3"] } },
    { ...base, input: { ...input, output: "bytes" } },
    {
      ...base,
      input: {
        ...input,
        argv: input.argv.map((word) => (word === "P2" ? "P1" : word)),
      },
    },
    { ...base, bindings: [] },
    {
      ...base,
      bindings: [
        ...(base.bindings ?? []),
        {
          inputPath: "/argv/1" as never,
          step: "empty-export",
          path: "/x" as never,
        },
      ],
    },
    {
      ...base,
      expect: base.expect.map((e) =>
        e.path === "/exitCode" ? { ...e, value: 2 } : e,
      ),
    },
    { ...base, surface: "http" },
  ];
  for (const other of changes) {
    expect(normal("add-late", clock, other)).toBeUndefined();
    expect(capture("add-late", `${task}/id`, other)).toBeUndefined();
    expect(
      isCaptureEquality(id, other, `${task}/updated_at`, `${task}/created_at`),
    ).toBe(false);
  }
  expect(normal("add-late", clock)).toBeDefined();
  expect(
    normal("add-late", clock, { ...base, id: "add-other" }),
  ).toBeUndefined();
});

it("captures the Task id and creation time of each Add, and a write's own update time, at only those paths", () => {
  expect(
    capture("add-late", `${task}/id`)?.("6f1d0b1e-4c29-4b6e-8a53-0d5f2c9c7e11"),
  ).toBe(true);
  expect(capture("add-late", `${task}/id`)?.("not-a-uuid")).toBe(false);
  expect(
    capture("add-late", `${task}/created_at`)?.("2026-11-21T01:02:03.456Z"),
  ).toBe(true);
  expect(
    capture("add-late", `${task}/created_at`)?.("2026-02-30T00:00:00Z"),
  ).toBe(false);
  expect(capture("add-late", `${task}/updated_at`)).toBeUndefined();
  expect(capture("add-late", `${task}/title`)).toBeUndefined();
  for (const name of ["complete-closed", "delete-task", "version-two-edit"])
    expect(capture(name, `${task}/updated_at`)?.("2026-11-21T01:02:03Z")).toBe(
      true,
    );
  expect(capture("version-two-confirm", `${task}/updated_at`)).toBeUndefined();
  expect(capture("complete-closed", `${task}/created_at`)).toBeUndefined();
  expect(
    capture(
      "pre-history",
      "/output/value/entries/0/actor",
    )?.("0123456789abcdef0123456789abcdef"),
  ).toBe(true);
  expect(
    capture(
      "pre-history",
      "/output/value/entries/0/actor",
    )?.("0123456789ABCDEF0123456789ABCDEF"),
  ).toBe(false);
  expect(
    capture("pre-history", "/output/value/entries/0/actor")?.("short"),
  ).toBe(false);
  for (const hex of ["0123456789abcdef", "0123456789abcdef0123456789abcdef0"])
    expect(capture("pre-history", "/output/value/entries/0/actor")?.(hex)).toBe(
      false,
    );
  expect(
    capture("post-history", "/output/value/entries/0/actor"),
  ).toBeUndefined();
  expect(
    capture("obsidian-empty", stamp("defaultNote"))?.("2026-11-21T01:02:03Z"),
  ).toBe(true);
  expect(
    capture(
      "obsidian-existing-first",
      stamp("existingNote"),
    )?.("2026-11-21T01:02:03Z"),
  ).toBe(true);
  expect(capture("obsidian-dependent", stamp("defaultNote"))).toBeUndefined();
});

it("accepts the derived Planning days, the fixture root and the refusal path only when the session owns them", () =>
  withScratch("m56-classifier", async (root) => {
    const planning = derivePlanning(
      new Date("2026-11-21T18:00:00Z"),
      "America/Bogota",
    );
    const session = { m56: { planning, root } };
    const first = step("empty-review-weekly");
    const accepts = (
      path: string,
      value: unknown,
      context: Context = { session, observed: {}, input: {} },
    ) => registeredCapture(id, first, path, undefined, context)?.(value);
    for (const key of [
      "before",
      "today",
      "weekEnd",
      "afterWeek",
      "honoluluInput",
      "honoluluStored",
      "honoluluStoredMs",
    ] as const) {
      expect(accepts(`/planning/${key}`, planning[key])).toBe(true);
      expect(accepts(`/planning/${key}`, `${planning[key]}x`)).toBe(false);
    }
    expect(accepts("/planning/today", planning.before)).toBe(false);
    expect(accepts("/planning/zone", "America/Bogota")).toBeUndefined();
    expect(accepts("/fixture/root", realpathSync(root))).toBe(true);
    expect(accepts("/fixture/root", `${realpathSync(root)}/other`)).toBe(false);
    expect(
      accepts(
        "/fixture/refusedDestination",
        join(realpathSync(root), "private-note.md"),
      ),
    ).toBe(true);
    expect(
      accepts(
        "/fixture/refusedDestination",
        join(realpathSync(root), "vault", "private-note.md"),
      ),
    ).toBe(false);
    expect(
      accepts("/planning/today", planning.today, {
        session: {},
        observed: {},
        input: {},
      }),
    ).toBe(false);
    expect(
      registeredCapture(id, first, "/planning/today")?.(planning.today),
    ).toBe(false);
  }));

it("accepts the exact-id export scope only for the Task of its own Add receipt", () => {
  const add = step("add-due");
  const context = (value: string) => ({
    session: {},
    observed: { output: { value: { task: { id: value } } } },
    input: {},
  });
  const scope = registeredCapture(
    id,
    add,
    "/m56/exportScope",
    undefined,
    context("abc"),
  );
  expect(scope?.("id:abc")).toBe(true);
  expect(scope?.("id:abd")).toBe(false);
  expect(scope?.("abc")).toBe(false);
  expect(
    registeredCapture(id, step("add-late"), "/m56/exportScope"),
  ).toBeUndefined();
});

it("ties only an Add's update time to its creation, a Done's completion to its update, a Remove's deletion to its update and the first step's day to its planning day", () => {
  const tie = (name: string, path: string, from: string) =>
    isCaptureEquality(
      id,
      { ...step(name), capture: [from as never] },
      path,
      from,
    );
  expect(tie("add-late", `${task}/updated_at`, `${task}/created_at`)).toBe(
    true,
  );
  expect(
    tie("complete-closed", `${task}/completed_at`, `${task}/updated_at`),
  ).toBe(true);
  expect(tie("delete-task", `${task}/deleted_at`, `${task}/updated_at`)).toBe(
    true,
  );
  expect(tie("empty-review-weekly", "/m56/day", "/planning/today")).toBe(true);
  expect(
    tie("complete-closed", `${task}/updated_at`, `${task}/created_at`),
  ).toBe(false);
  expect(tie("add-late", `${task}/completed_at`, `${task}/updated_at`)).toBe(
    false,
  );
  expect(tie("delete-task", `${task}/completed_at`, `${task}/updated_at`)).toBe(
    false,
  );
  expect(
    tie("version-two-edit", `${task}/completed_at`, `${task}/updated_at`),
  ).toBe(false);
  expect(tie("empty-review-weekly", "/m56/day", "/planning/before")).toBe(
    false,
  );
  expect(
    isCaptureEquality(
      id,
      { ...step("add-late"), capture: [] },
      `${task}/updated_at`,
      `${task}/created_at`,
    ),
  ).toBe(false);
});
