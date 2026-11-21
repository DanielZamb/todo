import { expect, it } from "@effect/vitest";
import { Task, type TaskDisplayField, taskDisplayFields } from "@todo/contract";
import { Schema } from "effect";

it("publishes the Task Details inventory in display order", () => {
  expect(
    taskDisplayFields.map(({ key, label, group, order, kind, reveal }) => [
      key,
      label,
      group,
      order,
      kind,
      reveal,
    ]),
  ).toEqual([
    ["title", "Title", "Lead", 10, "text", false],
    ["description", "Description", "Lead", 20, "text", false],
    ["due_at", "Due", "When", 30, "time", false],
    ["scheduled_at", "Scheduled", "When", 40, "time", false],
    ["occurrence", "Recurrence", "When", 50, "occurrence", false],
    ["priority", "Priority", "Details", 60, "priority", false],
    ["project_id", "Project", "Details", 70, "project", false],
    ["tags", "Tags", "Details", 80, "tags", false],
    ["external_id", "External id", "Details", 90, "text", true],
    ["energy", "Energy", "Effort", 100, "number", false],
    ["estimate_min", "Estimate", "Effort", 110, "minutes", false],
    ["attachments", "Attachments", "Attachments", 120, "attachments", true],
  ]);
});

it("lets a public consumer read values from a decoded Task by descriptor key", () => {
  const task = Schema.decodeUnknownSync(Task)({
    id: "task-1",
    profile_id: "profile-1",
    version: 1,
    status: "open",
    title: "Prepare notes",
    description: null,
    project_id: null,
    priority: "P3",
    scheduled_at: null,
    due_at: { kind: "date", date: "2026-11-25" },
    energy: 2,
    estimate_min: null,
    source: "manual",
    tags: [],
    occurrence: null,
    created_at: "2026-11-21T00:00:00Z",
    updated_at: "2026-11-21T00:00:00Z",
    completed_at: null,
    deleted_at: null,
  });
  const fields: readonly TaskDisplayField[] = taskDisplayFields;
  expect(fields.map((field) => [field.label, task[field.key]])).toEqual([
    ["Title", "Prepare notes"],
    ["Description", null],
    ["Due", { kind: "date", date: "2026-11-25" }],
    ["Scheduled", null],
    ["Recurrence", null],
    ["Priority", "P3"],
    ["Project", null],
    ["Tags", []],
    ["External id", undefined],
    ["Energy", 2],
    ["Estimate", null],
    ["Attachments", undefined],
  ]);
});

it("assigns value kinds to matching Task fields", () => {
  const right = {
    key: "due_at",
    kind: "time",
    label: "Due",
    group: "When",
    order: 30,
    reveal: false,
  } satisfies TaskDisplayField;
  // @ts-expect-error A TaskTime cannot be rendered as a number.
  const wrong: TaskDisplayField = { ...right, kind: "number" };
  expect(right.kind).toBe("time");
  expect(wrong.key).toBe("due_at");
});
