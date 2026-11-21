import { expect, it } from "@effect/vitest";
import { deriveProfile } from "../src/index.ts";
import {
  catalogFixture,
  clock,
  cut,
  date,
  instant,
  project,
  tag,
  task,
} from "./fixtures.ts";

it("keeps c15's distinct open counts, group order, and zero-count definitions", () => {
  const { catalog } = deriveProfile(catalogFixture);
  expect(catalog.counts).toEqual({
    all: 5,
    today: 2,
    overdue: 1,
    scheduled: 2,
    inbox: 2,
  });
  expect(catalog.views).toEqual({
    all: [
      { name: "P1", task_ids: ["T1", "T5"] },
      { name: "P2", task_ids: ["T6", "T2", "T7"] },
      { name: "P3", task_ids: ["T3"] },
      { name: "P4", task_ids: ["T4"] },
    ],
    today: [
      { name: "Overdue", task_ids: ["T1"] },
      { name: "Due today", task_ids: ["T2"] },
      { name: "Scheduled today", task_ids: [] },
    ],
    overdue: [{ name: "Overdue", task_ids: ["T1"] }],
    scheduled: [{ name: "Scheduled", task_ids: ["T1", "T3"] }],
    inbox: [{ name: "Inbox", task_ids: ["T7", "T4"] }],
  });
  expect(
    catalog.projects.map(({ name, open_task_count }) => [
      name,
      open_task_count,
    ]),
  ).toEqual([
    ["Empty", 0],
    ["Home", 1],
    ["Travel", 1],
  ]);
  expect(
    catalog.tags.map(({ name, open_task_count }) => [name, open_task_count]),
  ).toEqual([
    ["empty", 0],
    ["home", 2],
    ["travel", 1],
  ]);
});

it("rederives Today and Overdue with identical facts at adjacent days and zones", () => {
  const facts = cut({
    tasks: [
      task("both", {
        due_at: date("2026-11-13"),
        scheduled_at: date("2026-11-13"),
      }),
      task("scheduled", { scheduled_at: date("2026-11-13") }),
      task("evening", {
        due_at: instant("2026-11-14T03:00:00Z", "America/Bogota"),
      }),
      task("next", { scheduled_at: date("2026-11-14") }),
      task("snoozed", {
        status: "snoozed",
        due_at: date("2026-11-13"),
        scheduled_at: date("2026-11-13"),
      }),
    ],
  });
  const observe = (view_clock: typeof facts.view_clock) => {
    const { catalog } = deriveProfile({ ...facts, view_clock });
    return [catalog.counts, catalog.views.today];
  };
  const thirteenth = [
    { all: 4, today: 3, overdue: 0, scheduled: 3, inbox: 0 },
    [
      { name: "Overdue", task_ids: [] },
      { name: "Due today", task_ids: ["both", "evening"] },
      { name: "Scheduled today", task_ids: ["scheduled"] },
    ],
  ];
  expect(observe(clock("2026-11-13", "UTC", "2026-11-13T23:59:00Z"))).toEqual(
    thirteenth,
  );
  expect(
    observe(clock("2026-11-13", "America/Bogota", "2026-11-14T00:01:00Z")),
  ).toEqual(thirteenth);
  expect(observe(clock("2026-11-14", "UTC", "2026-11-14T00:01:00Z"))).toEqual([
    { all: 4, today: 3, overdue: 2, scheduled: 3, inbox: 0 },
    [
      { name: "Overdue", task_ids: ["both", "evening"] },
      { name: "Due today", task_ids: [] },
      { name: "Scheduled today", task_ids: ["next"] },
    ],
  ]);
});

it("sorts Catalog Tasks by priority, UTC due key, creation and code-unit id", () => {
  const due = date("2026-11-13");
  const { tasks, catalog } = deriveProfile(
    cut({
      tasks: [
        task("noDue", { priority: "P1" }),
        task("b", { priority: "P1", due_at: due }),
        task("a", { priority: "P1", due_at: due }),
        task("B", { priority: "P1", due_at: due }),
        task("older", {
          priority: "P1",
          due_at: due,
          created_at: "2026-11-12T15:00:00Z",
        }),
        task("00instant", {
          priority: "P1",
          due_at: instant("2026-11-13T00:00:00Z", "America/Bogota"),
        }),
        task("p2", { due_at: date("2026-11-09") }),
      ],
    }),
  );
  expect(tasks.map(({ id }) => id)).toEqual([
    "older",
    "B",
    "a",
    "b",
    "00instant",
    "noDue",
    "p2",
  ]);
  expect(catalog.views.today).toEqual([
    { name: "Overdue", task_ids: ["00instant", "p2"] },
    { name: "Due today", task_ids: ["older", "B", "a", "b"] },
    { name: "Scheduled today", task_ids: [] },
  ]);
});

it("collates Project and Tag names by the root locale, then by raw name and id", () => {
  const definitions = [
    ["d", "project 9"],
    ["c", "Project 9"],
    ["e", "Project 10"],
    ["b", "é"],
    ["a", "e"],
    ["z", "É"],
    ["a0", "É"],
  ] as const;
  const { catalog } = deriveProfile(
    cut({
      projects: definitions.map(([id, name]) => project(id, name)),
      tags: definitions.map(([id, name]) => tag(id, name)),
    }),
  );
  expect(catalog.projects.map(({ id }) => id)).toEqual([
    "a",
    "a0",
    "z",
    "b",
    "c",
    "d",
    "e",
  ]);
  expect(catalog.tags.map(({ id }) => id)).toEqual([
    "a",
    "a0",
    "z",
    "b",
    "c",
    "d",
    "e",
  ]);
});

it("keeps all group slots and zero counts for an empty Profile", () => {
  const { catalog } = deriveProfile(cut());
  expect(catalog.counts).toEqual({
    all: 0,
    today: 0,
    overdue: 0,
    scheduled: 0,
    inbox: 0,
  });
  expect(catalog.views).toEqual({
    all: [
      { name: "P1", task_ids: [] },
      { name: "P2", task_ids: [] },
      { name: "P3", task_ids: [] },
      { name: "P4", task_ids: [] },
    ],
    today: [
      { name: "Overdue", task_ids: [] },
      { name: "Due today", task_ids: [] },
      { name: "Scheduled today", task_ids: [] },
    ],
    overdue: [{ name: "Overdue", task_ids: [] }],
    scheduled: [{ name: "Scheduled", task_ids: [] }],
    inbox: [{ name: "Inbox", task_ids: [] }],
  });
  expect(catalog.dependency_order).toEqual([]);
  expect(catalog.lightest_first).toEqual([]);
});
