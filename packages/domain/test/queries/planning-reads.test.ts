import { expect, it } from "@effect/vitest";
import { Instant, reviewTaskGroups, selectExportTasks } from "@todo/domain";
import { Schema } from "effect";
import { task } from "../graph/fixtures.ts";
import { dates, day, project, time } from "../task-query/filter-fixtures.ts";

const instant = Schema.decodeUnknownSync(Instant);
const date = (date: string) => time({ kind: "date", date });
const clock = { day: day("2030-11-01"), now: instant("2030-11-01T12:00:00Z") };
const launch = project("Launch", "launch");
const rows = [
  task("fresh", {
    project_id: launch.id,
    created_at: instant("2030-10-25T12:00:00Z"),
  }),
  task("week-end", { project_id: launch.id, due_at: date("2030-11-07") }),
  task("closed", { status: "done", due_at: dates.today }),
  task("late", {
    project_id: launch.id,
    due_at: dates.past,
    scheduled_at: dates.today,
  }),
  task("after-week", { project_id: launch.id, due_at: date("2030-11-08") }),
  task("due-today", { due_at: dates.bogota }),
  task("scheduled", { project_id: launch.id, scheduled_at: dates.today }),
  task("stale", { created_at: instant("2030-10-25T11:59:59.999Z") }),
  task("snoozed", { status: "snoozed", scheduled_at: dates.today }),
];

it("groups open Tasks by Planning day and gives Overdue precedence over today's schedule", () => {
  const result = reviewTaskGroups(rows, "daily", clock, [launch]);
  expect(
    result.map(({ name, tasks }) => [name, tasks.map(({ id }) => id)]),
  ).toEqual([
    ["Overdue", ["late"]],
    ["Scheduled", ["due-today", "scheduled"]],
    ["Inbox", ["fresh", "stale"]],
  ]);
});

it("ends the weekly due window after six days and treats exactly seven days old as fresh", () => {
  const result = reviewTaskGroups(rows, "weekly", clock, [launch]);
  expect(
    result.map(({ name, tasks }) => [name, tasks.map(({ id }) => id)]),
  ).toEqual([
    ["Overdue", ["late"]],
    ["Scheduled", ["due-today", "week-end"]],
    ["Stale Inbox", ["stale"]],
    ["Missing Metadata", ["due-today", "fresh", "stale"]],
  ]);
});

it("exports each scope in the supplied planning order, including closed Tasks", () => {
  const ids = (scope: Parameters<typeof selectExportTasks>[1]) =>
    selectExportTasks(rows, scope, clock, [launch]).map(({ id }) => id);
  expect(ids({ kind: "all" })).toEqual([
    "fresh",
    "week-end",
    "closed",
    "late",
    "after-week",
    "due-today",
    "scheduled",
    "stale",
    "snoozed",
  ]);
  expect(ids({ kind: "today" })).toEqual([
    "closed",
    "late",
    "due-today",
    "scheduled",
    "snoozed",
  ]);
  expect(ids({ kind: "weekly" })).toEqual([
    "week-end",
    "closed",
    "late",
    "due-today",
  ]);
  expect(ids({ kind: "project", name: "Launch" })).toEqual([
    "fresh",
    "week-end",
    "late",
    "after-week",
    "scheduled",
  ]);
  expect(ids({ kind: "project", name: "launch" })).toEqual([]);
  expect(ids({ kind: "project", name: "" })).toEqual(ids({ kind: "all" }));
  expect(ids({ kind: "id", id: "due-today" })).toEqual(["due-today"]);
  expect(ids({ kind: "id", id: "due" })).toEqual([]);
});
